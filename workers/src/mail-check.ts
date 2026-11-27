/* eslint-disable no-console */
/**
 * Read-only check: why bank mail in Gmail was not picked up by the inbox job. The inbox job reads one label (Settings, default
 * FWOS/Inbox); this lists, for the last few days, the messages in All Mail and Spam that look like bank mail (a bank's domain in From,
 * or a forward from one of your own addresses) and says for each whether it carries that label, whether it has a PDF and whether the
 * app has a record of it. Printed: the date, the sender's domain (never a person's address), the labels, a subject with every digit
 * hidden. The mailbox is opened read only (EXAMINE) and only search and fetch (headers and structure) are called.
 */
import { ImapFlow, type MessageStructureObject } from 'imapflow';
import { connectDb, householdId, must, need, ownAddresses } from './shared';

const db = connectDb();
const DAYS = Number(process.env.MAIL_CHECK_DAYS || 14);
const BANK =
  /(hdfcbank|icicibank|idfcfirst|idfcbank|aubank|rblbank|yesbank|sbi\.co|onlinesbi|axisbank|kotak|indusind|esafbank|esaf|dbs\.com|uob|federalbank|bandhan|equitas|ujjivan|suryoday|unitybank|utkarsh|janabank|bankofbaroda|canarabank|pnb|idbi|csb\.co|dcbbank|cityunionbank|karurvysya|southindianbank|tmb\.in|kvb|wise\.com|transferwise)/i;

function hasPdf(node: MessageStructureObject | undefined): boolean {
  if (!node) return false;
  const name = String(node.dispositionParameters?.filename ?? node.parameters?.name ?? '');
  if (node.type === 'application/pdf' || /\.pdf$/i.test(name)) return true;
  return (node.childNodes ?? []).some(hasPdf);
}

const domainOf = (a: string) => (a.split('@')[1] ?? '').toLowerCase();

async function main() {
  const hh = await householdId(db);
  const settings = must(
    await db
      .from('integration_settings')
      .select('inbox_label')
      .eq('household_id', hh)
      .maybeSingle(),
    'settings',
  ) as { inbox_label: string } | null;
  const label = settings?.inbox_label ?? 'FWOS/Inbox';
  const own = new Set(await ownAddresses(db, hh, []));
  const handled = new Map<string, string>();
  const rows = must(
    await db
      .from('inbox_messages')
      .select('message_id, outcome')
      .eq('household_id', hh)
      .gte('created_at', new Date(Date.now() - (DAYS + 5) * 86_400_000).toISOString()),
    'inbox log',
  );
  for (const r of rows) handled.set(String(r.message_id), String(r.outcome ?? ''));

  const client = new ImapFlow({
    host: 'imap.gmail.com',
    port: 993,
    secure: true,
    auth: { user: need('SMTP_USER'), pass: need('SMTP_APP_PASSWORD') },
    logger: false,
  });
  await client.connect();
  try {
    const boxes = await client.list();
    const labelBox = boxes.find((b) => b.path.toLowerCase() === label.toLowerCase());
    console.log(
      `Label "${label}": ${labelBox ? 'exists' : 'NOT FOUND'} (labels in the mailbox: ${boxes.length})`,
    );
    const targets = [
      {
        name: 'All Mail',
        path: boxes.find((b) => b.specialUse === '\\All')?.path ?? '[Gmail]/All Mail',
      },
      { name: 'Spam', path: boxes.find((b) => b.specialUse === '\\Junk')?.path ?? '[Gmail]/Spam' },
    ];
    const since = new Date(Date.now() - DAYS * 86_400_000);
    for (const t of targets) {
      const lock = await client.getMailboxLock(t.path, { readOnly: true });
      try {
        const uids = (await client.search({ since }, { uid: true })) || [];
        let other = 0;
        const lines: string[] = [];
        for await (const m of client.fetch(
          uids,
          { envelope: true, labels: true, bodyStructure: true, uid: true },
          { uid: true },
        )) {
          const from = (m.envelope?.from?.[0]?.address ?? '').toLowerCase();
          const subj = m.envelope?.subject ?? '';
          const d = domainOf(from);
          const bank =
            BANK.test(d) ||
            /bank|\.bank\.in$|sfb/i.test(d) ||
            /statement|a\/c|account|e-?stat|credited|debited|balance/i.test(subj) ||
            hasPdf(m.bodyStructure);
          const fwd = own.has(from);
          if (!bank && !fwd) {
            other++;
            continue;
          }
          const labels = [...(m.labels ?? [])];
          const inLabel = labels.some((l) => l.toLowerCase() === label.toLowerCase());
          const sys = labels.filter((l) => l.startsWith('\\')).join(' ');
          const mid = m.envelope?.messageId ?? '';
          const rec = handled.get(mid);
          const subject = (m.envelope?.subject ?? '').replace(/\d/g, '#').slice(0, 70);
          lines.push(
            `  ${m.envelope?.date ? new Date(m.envelope.date).toISOString().slice(0, 16) : '?'} · ${fwd ? 'forward from one of your addresses' : /^(gmail|googlemail|yahoo|outlook|hotmail|live|icloud|rediffmail)\./.test(d) ? 'a personal mail address' : d} · app label ${inLabel ? 'YES' : 'no'} · pdf ${hasPdf(m.bodyStructure) ? 'yes' : 'no'} · ${sys || '-'} · in app log: ${rec ?? 'no'} · "${subject}"`,
          );
        }
        console.log(
          `\n${t.name}, last ${DAYS} days: ${uids.length} messages, ${lines.length} bank-like, ${other} others (not listed)`,
        );
        for (const l of lines) console.log(l);
      } finally {
        lock.release();
      }
    }
  } finally {
    await client.logout();
  }
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
