/* eslint-disable no-console */
/**
 * Read-only: the bank statements e-mailed in the last days (in the app's Gmail label), each opened with the saved passwords and read
 * twice: by the standard rules and by the statement formats in force (the built-in one of its bank, or your copy). Prints, per
 * statement, which format fitted, the lines and breaks each found, the period, and whether the two readings move the same money on the
 * same days; with "layout" on, the statement's whole layout with every digit and every uncommon word masked (to write a format from).
 * No amount, name, narration or account number is printed. Writes nothing.
 */
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import {
  bankForDomain,
  casPdfText,
  maskLayout,
  openBankStatement,
  orderForSender,
  readStatementText,
  readStatementParts,
  senderDomain,
  unwrapForward,
  type BankStatement,
} from '@fwos/ingest';
import { importBankStatementMail, loadStatementCandidates, loadStatementFormats } from '@fwos/data';
import { connectDb, householdId, need } from './shared';
import { safeLine } from './safe-line';

const db = connectDb();
const days = Number(process.env.FORMAT_DAYS || 10);
const showLayout = process.env.SHOW_LAYOUT === 'yes';

const key = (s: BankStatement) =>
  s.lines
    .map((l) => `${l.date}|${l.debit.toFixed(2)}|${l.credit.toFixed(2)}|${l.balance ?? ''}`)
    .sort()
    .join('\n');

async function main() {
  const hh = await householdId(db);
  const { data: settings } = await db
    .from('integration_settings')
    .select('inbox_label')
    .eq('household_id', hh)
    .maybeSingle();
  const label = (settings as { inbox_label?: string } | null)?.inbox_label ?? 'FWOS/Inbox';
  const [passwords, formats] = await Promise.all([
    loadStatementCandidates(db, hh),
    loadStatementFormats(db, hh),
  ]);
  console.log(
    `Formats in force: ${formats.filter((f) => f.enabled).length} (${formats.filter((f) => f.builtIn).length} built in). Looking back ${days} days.`,
  );
  const client = new ImapFlow({
    host: 'imap.gmail.com',
    port: 993,
    secure: true,
    auth: { user: need('SMTP_USER'), pass: need('SMTP_APP_PASSWORD') },
    logger: false,
  });
  await client.connect();
  let n = 0;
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
        // fund statements (CAS) and tax files are not bank statements
        if (/cams|kfintech|karvy|cdsl|nsdl|mfcentral|incometax|traces/i.test(domain)) continue;
        const bank = bankForDomain(domain) ?? domain;
        const candidates = orderForSender(passwords, from);
        // where each statement would go, by the importer itself on a dry run (nothing saved)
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
        for (const pl of dry.placements)
          console.log(
            `\n>> ${bank}: ${pl.format ?? 'standard rules'}; ${pl.lines} lines, ${pl.period ?? 'no period'}; would go to ${pl.to ?? `nowhere (${safeLine(String(pl.reason).replace(/\d/g, '9'))})`}`,
          );
        for (const a of pdfs) {
          n++;
          let text = '';
          const opened = await openBankStatement(
            new Uint8Array(a.content),
            candidates,
            async (b, pw) => {
              text = await casPdfText(b, pw);
              return readStatementText(text.split('\n'));
            },
          );
          console.log(
            `\n===== ${bank}, received ${(p.date ?? new Date()).toISOString().slice(0, 10)} =====`,
          );
          if (!opened.ok) {
            console.log(`Not opened: ${opened.reason}`);
            continue;
          }
          const lines = text.split('\n');
          const std = readStatementText(lines);
          const parts = readStatementParts(lines, formats);
          const fmt = parts[0]!;
          if (parts.length > 1) {
            console.log(`Format: ${fmt.formatName}. ${parts.length} accounts in one PDF:`);
            for (const pt of parts)
              console.log(
                `  account …${pt.last4 ?? '?'}: ${pt.lines.length} lines, ${pt.breaks} breaks, ${pt.from} to ${pt.to}, opening ${pt.opening === null ? 'no' : 'yes'}, warnings ${pt.warnings.length}${pt.warnings.map((w) => ` [${safeLine(w.replace(/\d/g, '9'))}]`).join('')}`,
              );
          }
          const same = key(std) === key(fmt);
          const narr = fmt.lines.filter((l, i) => std.lines[i]?.narration !== l.narration).length;
          console.log(
            `Format: ${fmt.formatName ?? '(none fits: standard rules)'}. Text lines ${lines.length}.`,
          );
          console.log(
            `Standard rules: ${std.lines.length} lines, ${std.breaks} breaks, ${std.from} to ${std.to}, last4 ${std.last4 ?? '-'}, opening ${std.opening === null ? 'no' : 'yes'}`,
          );
          console.log(
            `With format:    ${fmt.lines.length} lines, ${fmt.breaks} breaks, ${fmt.from} to ${fmt.to}, last4 ${fmt.last4 ?? '-'}, opening ${fmt.opening === null ? 'no' : 'yes'}`,
          );
          console.log(
            `Same money on the same days as the standard rules: ${same ? 'yes' : 'NO'}; narrations that differ: ${narr}; warnings: ${fmt.warnings.length}`,
          );
          for (const w of fmt.warnings)
            console.log(`  warning: ${safeLine(w.replace(/\d/g, '9'))}`);
          for (const [i, l] of fmt.lines.slice(0, 4).entries())
            console.log(
              `  line ${i + 1}: ${l.date} | standard "${safeLine(std.lines[i]?.narration.replace(/\d/g, '9') ?? '')}" | format "${safeLine(l.narration.replace(/\d/g, '9'))}"`,
            );
          if (showLayout)
            for (const l of maskLayout(text, 400, 60_000).split('\n')) console.log(safeLine(l));
        }
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout();
  }
  console.log(`\nStatements looked at: ${n}`);
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
