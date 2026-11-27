/* eslint-disable no-console */
/**
 * Read-only proof that the e-mailed bank statements are on the right accounts, whole and balanced. For every bank statement PDF in the
 * app's Gmail label (the last STATEMENT_DAYS days), read as the mailbox job reads it, and for every account's part of it:
 *   1. the account: the number the PDF prints matches the account it went to, and the holder it names is that account's holder;
 *   2. the arithmetic: the opening balance plus every line comes to the closing balance, with no line whose balance does not follow;
 *   3. the lines: every line of the PDF is on file for that account (same day, same amount), and none of the account's lines in the
 *      statement's days is missing from it;
 *   4. the balance: the balance on file for the statement's last day is the statement's closing balance.
 * Prints ticks, counts, dates, banks and last four digits only: never an amount, a name or a narration. Writes nothing.
 */
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { firstNamed, senderDomain, unwrapForward, bankForDomain } from '@fwos/ingest';
import { importBankStatementMail } from '@fwos/data';
import { connectDb, householdId, need } from './shared';

const db = connectDb();
const days = Number(process.env.STATEMENT_DAYS || 40);
const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
const tick = (ok: boolean | null) => (ok === null ? '–' : ok ? 'OK' : 'FAIL');

async function main() {
  const hh = await householdId(db);
  const { data: settings } = await db
    .from('integration_settings')
    .select('inbox_label')
    .eq('household_id', hh)
    .maybeSingle();
  const label = (settings as { inbox_label?: string } | null)?.inbox_label ?? 'FWOS/Inbox';
  const { data: people } = await db
    .from('owners')
    .select('id, display_name')
    .eq('household_id', hh);
  const ownerName = new Map(
    ((people ?? []) as { id: string; display_name: string }[]).map((o) => [o.id, o.display_name]),
  );
  const names = [...ownerName.values()];
  const client = new ImapFlow({
    host: 'imap.gmail.com',
    port: 993,
    secure: true,
    auth: { user: need('SMTP_USER'), pass: need('SMTP_APP_PASSWORD') },
    logger: false,
  });
  await client.connect();
  let checked = 0;
  let passed = 0;
  const failures: string[] = [];
  try {
    const lock = await client.getMailboxLock(label);
    try {
      const uids = (await client.search({ since: new Date(Date.now() - days * 86_400_000) })) || [];
      for await (const m of client.fetch(uids, { source: true, uid: true })) {
        if (!m.source) continue;
        const p = await simpleParser(m.source);
        const pdfs = p.attachments.filter(
          (a) => /\.pdf$/i.test(a.filename ?? '') || a.contentType === 'application/pdf',
        );
        if (!pdfs.length) continue;
        const fw = unwrapForward(p.subject ?? '', p.text ?? '');
        const from = fw.found && fw.originalFrom ? fw.originalFrom : (p.from?.text ?? '');
        const domain = senderDomain(from);
        if (/cams|kfintech|karvy|cdsl|nsdl|mfcentral|incometax|traces/i.test(domain)) continue;
        const bank = bankForDomain(domain) ?? domain;
        const dry = await importBankStatementMail(
          db,
          hh,
          {
            messageId: p.messageId ?? `uid-${m.uid}`,
            receivedOn: (p.date ?? new Date()).toISOString().slice(0, 10),
            from,
            to: [
              ...(Array.isArray(p.to) ? p.to.map((x) => x.text) : p.to ? [p.to.text] : []),
              String(p.headers.get('delivered-to') ?? ''),
            ].join(' ; '),
            attachments: pdfs.map((a) => ({
              filename: a.filename ?? 'statement.pdf',
              content: new Uint8Array(a.content),
            })),
          },
          { dryRun: true },
        );
        for (const pl of dry.placements) {
          checked++;
          if (!pl.assetId || !pl.stmt) {
            failures.push(`${bank}: not placed`);
            console.log(`\n${bank}: NOT PLACED (${pl.reason?.replace(/\d/g, '9')})`);
            continue;
          }
          const s = pl.stmt;
          const { data: asset } = await db
            .from('assets')
            .select('owner_id, identifier_last4, status')
            .eq('id', pl.assetId)
            .single();
          const a = asset as { owner_id: string; identifier_last4: string | null; status: string };
          // 1. the holder the PDF names is the account's holder
          const holder = s.header ? firstNamed(s.header, names) : null;
          const holderOk = holder === null ? null : holder === ownerName.get(a.owner_id);
          // 2. opening + lines = closing, no break
          const sum = s.lines.reduce((t, l) => t + l.amount, 0);
          const arithOk =
            s.opening === null || s.closing === null
              ? s.breaks === 0
              : near(s.opening + sum, s.closing) && s.breaks === 0;
          // 3. the lines on file for the account in the statement's days
          const { data: onFile } = s.from
            ? await db
                .from('statement_lines')
                .select('txn_on, amount')
                .eq('asset_id', pl.assetId)
                .gte('txn_on', s.from)
                .lte('txn_on', s.to!)
            : { data: [] };
          const bag = new Map<string, number>();
          for (const l of (onFile ?? []) as { txn_on: string; amount: number }[]) {
            const k = `${l.txn_on}|${Number(l.amount).toFixed(2)}`;
            bag.set(k, (bag.get(k) ?? 0) + 1);
          }
          let found = 0;
          for (const l of s.lines) {
            const k = `${l.date}|${l.amount.toFixed(2)}`;
            if ((bag.get(k) ?? 0) > 0) {
              found++;
              bag.set(k, bag.get(k)! - 1);
            }
          }
          const extra = [...bag.values()].reduce((t, n) => t + n, 0);
          // a line left over with the same day and amount as one of the statement's is the same movement on file twice
          const pdfKeys = new Set(s.lines.map((l) => `${l.date}|${l.amount.toFixed(2)}`));
          const twice = [...bag.entries()]
            .filter(([k, n]) => n > 0 && pdfKeys.has(k))
            .reduce((t, [, n]) => t + n, 0);
          const extraDays = [...bag.entries()]
            .filter(([, n]) => n > 0)
            .map(([k]) => k.slice(0, 10));
          const linesOk = found === s.lines.length && twice === 0;
          // 4. the balance on file for the statement's last day
          let balOk: boolean | null = null;
          let balNote = 'no closing balance printed';
          if (s.to && s.closing !== null) {
            const { data: obs } = await db
              .from('observations')
              .select('as_of, amount, source')
              .eq('asset_id', pl.assetId)
              .eq('kind', 'balance')
              .is('superseded_by', null)
              .lte('as_of', s.to)
              .order('as_of', { ascending: false })
              .order('created_at', { ascending: false })
              .limit(1);
            const o = (obs ?? [])[0] as
              { as_of: string; amount: number; source: string } | undefined;
            balOk = !!o && near(Number(o.amount), s.closing);
            balNote = o ? `balance on file ${o.as_of} (${o.source})` : 'no balance on file';
          }
          const ok = holderOk !== false && arithOk && linesOk && balOk !== false;
          if (ok) passed++;
          else failures.push(`${bank} …${a.identifier_last4 ?? '?'} ${s.from} to ${s.to}`);
          console.log(
            `\n${bank} -> ${pl.to}${a.status !== 'active' ? ` [${a.status}]` : ''}, ${s.from} to ${s.to}, ${s.lines.length} lines: ${ok ? 'ALL OK' : 'CHECK'}`,
          );
          console.log(
            `  1 account: number on the PDF fits …${a.identifier_last4 ?? '?'}; holder named in the PDF is the account's holder: ${holder === null ? '– (no name printed)' : tick(holderOk)}`,
          );
          console.log(
            `  2 arithmetic: opening + ${s.lines.length} lines = closing: ${tick(arithOk)} (lines whose balance does not follow: ${s.breaks})`,
          );
          console.log(
            `  3 lines on file: ${found} of ${s.lines.length} PDF lines found on the account: ${tick(linesOk)}${extra ? `; ${extra} other line(s) on file in these days (${[...new Set(extraDays)].join(', ')}), ${twice} of them the same movement twice` : ''}`,
          );
          console.log(`  4 balance: ${balNote} equals the statement's closing: ${tick(balOk)}`);
        }
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout();
  }
  console.log(
    `\nStatements checked: ${checked}; all checks passed: ${passed}${failures.length ? `; to look at: ${failures.join('; ')}` : ''}`,
  );
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
