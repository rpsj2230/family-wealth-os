import { describe, expect, it } from 'vitest';
import { aligned, inSpamOrTrash, readAuthResults, senderTrust } from '../src/mail-trust';
import { runInbox, type InboxIo, type InboxMessage, type InboxRow } from '../src/inbox-run';
import type { BalanceReading } from '../src/bank-email';

// the header Gmail adds to a genuine bank alert (folded over lines as it arrives)
const GENUINE = `Authentication-Results: mx.google.com;
       dkim=pass header.i=@hdfcbank.bank.in header.s=sel1 header.b=AbCd;
       spf=pass (google.com: domain of alerts@hdfcbank.bank.in designates 1.2.3.4 as permitted sender) smtp.mailfrom=alerts@hdfcbank.bank.in;
       dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=hdfcbank.bank.in`;
const SPOOF = `Authentication-Results: mx.google.com;
       spf=softfail (google.com: domain of transitioning x@evil.example does not designate 5.6.7.8 as permitted sender) smtp.mailfrom=x@evil.example;
       dmarc=fail (p=REJECT sp=REJECT dis=QUARANTINE) header.from=hdfcbank.bank.in`;

describe('Gmail’s sender check', () => {
  it('reads the verdict of Gmail’s own servers only', () => {
    expect(readAuthResults([GENUINE])).toEqual({
      dmarc: 'pass',
      dkim: [{ result: 'pass', domain: 'hdfcbank.bank.in' }],
      spf: { result: 'pass', domain: 'hdfcbank.bank.in' },
      arc: null,
    });
    // a header the sender wrote, naming some other checker, does not count
    expect(readAuthResults(['Authentication-Results: evil.example; dmarc=pass'])).toBeNull();
    expect(readAuthResults([])).toBeNull();
  });
  it('passes a genuine bank mail and blocks a spoof of the same bank', () => {
    expect(senderTrust(readAuthResults([GENUINE]), 'hdfcbank.bank.in').trust).toBe('pass');
    const s = senderTrust(readAuthResults([SPOOF]), 'hdfcbank.bank.in');
    expect(s.trust).toBe('fail');
    expect(s.why).toMatch(/dmarc=fail/);
  });
  it('without a DMARC answer, a signature or the sending servers of the same domain still prove it', () => {
    const dkim = readAuthResults([
      'mx.google.com; dkim=pass header.d=alerts.examplebank.bank.in; dmarc=none',
    ]);
    expect(senderTrust(dkim, 'examplebank.bank.in').trust).toBe('pass');
    // signed, but by someone else: proves nothing about the bank
    const other = readAuthResults(['mx.google.com; dkim=pass header.d=mailer.example; dmarc=none']);
    expect(senderTrust(other, 'examplebank.bank.in').trust).toBe('unknown');
    const spfFail = readAuthResults([
      'mx.google.com; spf=fail smtp.mailfrom=x@examplebank.bank.in',
    ]);
    expect(senderTrust(spfFail, 'examplebank.bank.in').trust).toBe('fail');
    expect(senderTrust(null, 'examplebank.bank.in').trust).toBe('unknown');
  });
  it('a genuine mail forwarded from another mailbox passes by the forwarding chain; a broken chain is held, not blocked', () => {
    const fwd = readAuthResults([
      `mx.google.com; arc=pass (i=1 spf=pass spfdomain=hdfcbank.bank.in dkim=pass dkdomain=hdfcbank.bank.in dmarc=pass fromdomain=hdfcbank.bank.in); spf=pass smtp.mailfrom=me@work.example; dmarc=fail (p=REJECT) header.from=hdfcbank.bank.in`,
    ]);
    expect(senderTrust(fwd, 'hdfcbank.bank.in').trust).toBe('pass');
    const unsure = readAuthResults([
      'mx.google.com; arc=pass (i=1 spf=fail dkim=none dmarc=fail fromdomain=hdfcbank.bank.in); dmarc=fail header.from=hdfcbank.bank.in',
    ]);
    expect(senderTrust(unsure, 'hdfcbank.bank.in').trust).toBe('unknown');
  });
  it('lines up a bank’s sub-domains, not look-alikes', () => {
    expect(aligned('alerts.hdfcbank.net', 'hdfcbank.net')).toBe(true);
    expect(aligned('hdfcbank.net.evil.example', 'hdfcbank.net')).toBe(false);
    expect(aligned('evilhdfcbank.net', 'hdfcbank.net')).toBe(false);
  });
  it('knows Spam and Trash however the mail server writes them', () => {
    expect(inSpamOrTrash(['\\Inbox', 'FWOS/Inbox'])).toBe(false);
    expect(inSpamOrTrash(['\\Spam'])).toBe(true);
    expect(inSpamOrTrash(['[Gmail]/Trash'])).toBe(true);
    expect(inSpamOrTrash(['\\Bin'])).toBe(true);
    expect(inSpamOrTrash(undefined)).toBe(false);
  });
});

const ALERT = `Available balance in your account ending XX7240 is Rs. INR 10,711.96 as on 25-OCT-26.`;
const msg = (o: Partial<InboxMessage> = {}): InboxMessage => ({
  messageId: 'm1',
  from: 'HDFC Bank <alerts@hdfcbank.bank.in>',
  subject: 'View: Account update for your HDFC Bank A/c',
  text: ALERT,
  receivedOn: '2026-10-26',
  attachments: [],
  ...o,
});
function fakeIo() {
  const rows: InboxRow[] = [];
  const applied: { assetId: string; reading: BalanceReading }[] = [];
  const io: InboxIo = {
    accounts: async () => [
      {
        assetId: 'hdfc1',
        institution: 'HDFC Bank',
        last4: '7240',
        currency: 'INR',
        type: 'bank_account',
      },
    ],
    latestObservation: async () => ({ amount: 9000, asOf: '2026-09-30' }),
    alreadySeen: async () => false,
    record: async (r) => void rows.push(r),
    apply: async (a) => void applied.push(a),
    pdfText: async () => '',
  };
  return { io, rows, applied };
}
const cfg = { today: '2026-10-26', ai: null };

describe('the bank-mail reader trusts only mail Gmail confirms', () => {
  it('reads a genuine alert', async () => {
    const { io, applied } = fakeIo();
    const r = await runInbox([msg({ authResults: [GENUINE] })], io, cfg);
    expect(applied).toHaveLength(1);
    expect(r.blocked + r.held).toBe(0);
  });
  it('blocks a fake one: nothing applied, a line saying it was blocked', async () => {
    const { io, rows, applied } = fakeIo();
    const r = await runInbox([msg({ authResults: [SPOOF] })], io, cfg);
    expect(applied).toHaveLength(0);
    expect(r.blocked).toBe(1);
    expect(rows[0]).toMatchObject({ outcome: 'ignored' });
    expect(rows[0]!.reason).toMatch(/^Blocked: not really from hdfcbank\.bank\.in/);
  });
  it('holds one Gmail could not check until you ask for it to be read', async () => {
    const { io, rows, applied } = fakeIo();
    const r = await runInbox([msg({ authResults: [] })], io, cfg);
    expect(applied).toHaveLength(0);
    expect(r.held).toBe(1);
    expect(rows[0]).toMatchObject({ outcome: 'needs_review' });
    expect(rows[0]!.reason).toMatch(/Read again/);
    // "Read again": read as the bank's
    const again = fakeIo();
    await runInbox([msg({ authResults: [], reread: true })], again.io, cfg);
    expect(again.applied).toHaveLength(1);
  });
  it('never reads mail in Spam or Trash, not even when asked again, and keeps no record of it', async () => {
    const { io, rows, applied } = fakeIo();
    const r = await runInbox(
      [msg({ authResults: [GENUINE], gmailLabels: ['\\Spam'], reread: true })],
      io,
      cfg,
    );
    expect(r.spam).toBe(1);
    expect(applied).toHaveLength(0);
    expect(rows).toHaveLength(0);
  });
});
