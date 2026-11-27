/**
 * Whether an e-mail really comes from the address in its From line, by Gmail's own check (the Authentication-Results header Gmail's
 * servers add to every message they receive), and whether Gmail put it in Spam or Trash. Pure: no I/O.
 *
 * Banks sign their mail (DKIM) and publish who may send for them (SPF, DMARC). A message that pretends to come from a bank fails these
 * checks, whatever its From line says; one Gmail cannot check at all is not trusted either. The bank-email reader uses the verdict so:
 *   - pass:    read as before;
 *   - fail:    blocked: not read, never shown to the AI, nothing recorded from it but a line saying it was blocked;
 *   - unknown: held for you (Inbox, "needs review"); "Read again" reads it if you know it is genuine.
 * A message in Spam or Trash is not read at all.
 */

export interface AuthResults {
  /** dmarc=pass / fail / none ... (null when the header has no dmarc part) */
  dmarc: string | null;
  /** every DKIM signature checked, with the domain that signed it */
  dkim: { result: string; domain: string | null }[];
  spf: { result: string; domain: string | null } | null;
  /**
   * The forwarding chain (ARC): a message forwarded from another mailbox loses its own checks on the way, so Gmail records what the
   * first mailbox found. `dmarcPassFrom` is the domain the first mailbox found genuine, if it did.
   */
  arc: { result: string; dmarcPassFrom: string | null } | null;
}

/** The server whose verdict counts: Gmail's own receiving servers. A header from anywhere else could be written by the sender. */
const GMAIL = 'mx.google.com';

const domainOf = (s: string | undefined | null): string | null => {
  if (!s) return null;
  const at = s.lastIndexOf('@');
  const d = (at >= 0 ? s.slice(at + 1) : s)
    .trim()
    .toLowerCase()
    .replace(/[>;,)\s].*$/, '');
  return d || null;
};

/**
 * Gmail's verdict from the message's Authentication-Results header lines (as they appear, "Authentication-Results: mx.google.com; ..."
 * or without the name). Only the topmost line from Gmail's own servers counts; null when there is none.
 */
export function readAuthResults(lines: readonly string[]): AuthResults | null {
  for (const raw of lines) {
    const line = raw
      .replace(/^\s*authentication-results\s*:/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    const [serv, ...parts] = line.split(';');
    if ((serv ?? '').trim().toLowerCase() !== GMAIL) continue;
    const out: AuthResults = { dmarc: null, dkim: [], spf: null, arc: null };
    for (const p0 of parts) {
      const p = p0.trim();
      const arc = /^arc=([a-z]+)/i.exec(p);
      if (arc && out.arc === null) {
        out.arc = {
          result: arc[1]!.toLowerCase(),
          dmarcPassFrom: domainOf(/dmarc=pass\b[^)]*?fromdomain=([^\s)]+)/i.exec(p)?.[1]),
        };
        continue;
      }
      const m = /^(dkim|spf|dmarc)=([a-z]+)/i.exec(p);
      if (!m) continue;
      const kind = m[1]!.toLowerCase();
      const result = m[2]!.toLowerCase();
      if (kind === 'dmarc' && out.dmarc === null) out.dmarc = result;
      else if (kind === 'dkim')
        out.dkim.push({
          result,
          domain: domainOf(
            /header\.d=([^\s;]+)/i.exec(p)?.[1] ?? /header\.i=@?([^\s;]+)/i.exec(p)?.[1],
          ),
        });
      else if (kind === 'spf' && out.spf === null)
        out.spf = { result, domain: domainOf(/smtp\.mailfrom=([^\s;]+)/i.exec(p)?.[1]) };
    }
    return out;
  }
  return null;
}

/** Two domains belong together when one is the other or sits under it (alerts.hdfcbank.net and hdfcbank.net). */
export function aligned(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`);
}

export type Trust = 'pass' | 'fail' | 'unknown';

/** Whether the message really comes from `fromDomain` (the domain of its From address), by Gmail's check, and why in a few words. */
export function senderTrust(
  auth: AuthResults | null,
  fromDomain: string,
): { trust: Trust; why: string } {
  if (!auth) return { trust: 'unknown', why: 'Gmail’s sender check is missing' };
  if (auth.dmarc === 'pass') return { trust: 'pass', why: 'dmarc=pass' };
  // forwarded from another mailbox: what the first mailbox found counts when the chain itself is intact
  if (auth.arc?.result === 'pass' && aligned(auth.arc.dmarcPassFrom, fromDomain))
    return { trust: 'pass', why: `forwarded; genuine where it first arrived (arc=pass)` };
  if (auth.dmarc === 'fail')
    return auth.arc?.result === 'pass'
      ? {
          trust: 'unknown',
          why: `Forwarded, and Gmail could not confirm it came from ${fromDomain}`,
        }
      : { trust: 'fail', why: `Gmail’s check failed (dmarc=fail for ${fromDomain})` };
  const dkim = auth.dkim.find((d) => d.result === 'pass' && aligned(d.domain, fromDomain));
  if (dkim) return { trust: 'pass', why: `signed by ${dkim.domain} (dkim=pass)` };
  if (auth.spf?.result === 'pass' && aligned(auth.spf.domain, fromDomain))
    return { trust: 'pass', why: `sent by ${auth.spf.domain}’s own servers (spf=pass)` };
  if (auth.spf?.result === 'fail' || auth.dkim.some((d) => d.result === 'fail'))
    return {
      trust: 'fail',
      why: `Gmail’s check failed (${auth.spf?.result === 'fail' ? 'spf=fail' : 'dkim=fail'} for ${fromDomain})`,
    };
  return { trust: 'unknown', why: `Gmail could not confirm it came from ${fromDomain}` };
}

/** Gmail put the message in Spam or Trash (its X-GM-LABELS, as the mail server reports them). */
export function inSpamOrTrash(labels: Iterable<string> | null | undefined): boolean {
  for (const l of labels ?? []) {
    const k = l
      .toLowerCase()
      .replace(/^\\+/, '')
      .replace(/^\[gmail\]\//, '');
    if (k === 'spam' || k === 'junk' || k === 'trash' || k === 'bin') return true;
  }
  return false;
}
