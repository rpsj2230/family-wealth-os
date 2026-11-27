/**
 * Bank statements the banks e-mail, imported by the Gmail scan (workers/src/statements.ts) with no one at the keyboard: each PDF is
 * opened with the saved statement passwords, placed on the one account it belongs to (ingest bank-statement-mail.ts) and saved
 * exactly as an upload is (saveBankStatement: new lines only, balances, the alert lines of those days replaced). The caller sorts
 * the lines again once the scan is done. The reason is one line, with no password, PAN or amount in it.
 */
import {
  last4FromFileName,
  openBankStatement,
  orderForSender,
  readBankStatementWithFormats,
  pickStatementAccount,
  type StatementAccount,
} from '@fwos/ingest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadStatementCandidates } from './cas';
import { saveBankStatement } from './statement-save';
import { loadStatementFormats } from './statement-formats';

export interface BankMailResult {
  outcome: 'imported' | 'partial' | 'failed';
  reason: string;
  ownerIds: string[];
  /** accounts a statement was saved to */
  accounts: number;
  /** lines that were not on file before */
  lines: number;
  /** a statement that opened but no line could be read from: its layout with every digit masked, to make a format from */
  layout?: string;
  /** where each statement (each account's part of a PDF of several) went, or would go on a dry run: bank and last four digits only */
  placements: {
    file: string;
    format: string | null;
    lines: number;
    period: string | null;
    to: string | null;
    reason?: string;
    /** the account it went to */
    assetId?: string;
    /** what the statement says, to check against what is on file (a check reads these; nothing prints an amount) */
    stmt?: {
      from: string | null;
      to: string | null;
      opening: number | null;
      closing: number | null;
      breaks: number;
      header: string;
      lines: { date: string; amount: number; balance: number | null }[];
    };
  }[];
}

/** The household's rupee bank accounts, with the bank's name, for placing a statement. */
async function statementAccounts(db: SupabaseClient, hh: string): Promise<StatementAccount[]> {
  const [{ data: assets, error: e1 }, { data: insts, error: e2 }, { data: people }] =
    await Promise.all([
      db
        .from('assets')
        .select('id, owner_id, institution_id, identifier_last4, currency, status')
        .eq('household_id', hh)
        .eq('type', 'bank_account'),
      db.from('institutions').select('id, name').eq('household_id', hh),
      db.from('owners').select('id, display_name').eq('household_id', hh),
    ]);
  if (e1 || e2) throw new Error(`accounts: ${(e1 ?? e2)!.message}`);
  const ownerName = new Map((people ?? []).map((o) => [o.id as string, String(o.display_name)]));
  const bank = new Map((insts ?? []).map((i) => [i.id as string, String(i.name)]));
  return (assets ?? [])
    .filter((a) => a.status !== 'merged')
    .map((a) => ({
      id: a.id as string,
      ownerId: a.owner_id as string,
      last4: (a.identifier_last4 as string | null) ?? null,
      bank: bank.get(a.institution_id as string) ?? '',
      currency: String(a.currency ?? 'INR'),
      owner: ownerName.get(a.owner_id as string) ?? '',
      closed: a.status === 'closed' || a.status === 'stopped',
    }));
}

export async function importBankStatementMail(
  db: SupabaseClient,
  hh: string,
  m: {
    messageId: string;
    receivedOn: string;
    from?: string;
    /** the mail's recipients, to tell whose mailbox it came to */
    to?: string;
    attachments: { filename: string; content: Uint8Array }[];
  },
  /** dryRun: read and place every statement, save nothing (a check) */
  opts: { dryRun?: boolean } = {},
): Promise<BankMailResult> {
  const [allPasswords, accounts, formats] = await Promise.all([
    loadStatementCandidates(db, hh),
    statementAccounts(db, hh),
    loadStatementFormats(db, hh),
  ]);
  // each PDF is read by the first of your formats that fits it, else by the standard rules
  const read = (b: Uint8Array, password?: string) =>
    readBankStatementWithFormats(b, password, formats);
  let layout: string | undefined;
  // the password saved for the sending bank is tried first; every other one still follows
  const candidates = orderForSender(allPasswords, m.from ?? '');
  const problems: string[] = [];
  // a file's name may carry the whole account number: only its last four digits go into a reason
  const label = (f: string) => f.replace(/\d{5,}/g, (d) => `…${d.slice(-4)}`);
  const owners = new Set<string>();
  const saved = new Set<string>();
  const placements: BankMailResult['placements'] = [];
  let lines = 0;
  for (const a of m.attachments) {
    const opened = await openBankStatement(a.content, candidates, read);
    if (!opened.ok) {
      problems.push(`${label(a.filename)}: ${opened.reason}`);
      continue;
    }
    type Read = typeof opened.stmt & {
      maskedLayout?: string;
      accountTail?: string | null;
      parts?: (typeof opened.stmt)[];
    };
    const whole = opened.stmt as Read;
    // its layout (amounts masked) is kept with the e-mail, read or not: the shape of each bank's statement, to write its format from
    layout ??= whole.maskedLayout;
    // a PDF of several accounts (one customer's every account, as Equitas sends): each part goes on its own account
    const parts = whole.parts && whole.parts.length > 1 ? whole.parts : [whole];
    for (const stmt of parts) {
      const name =
        parts.length > 1
          ? `${label(a.filename)} (account ${stmt.last4 ? `…${stmt.last4}` : '?'})`
          : label(a.filename);
      // a statement with no line still counts when it prints its period: nothing moved in it
      const place = (to: string | null, reason?: string, assetId?: string) =>
        placements.push({
          file: name,
          format: (stmt as { formatName?: string | null }).formatName ?? null,
          lines: stmt.lines.length,
          period: stmt.from ? `${stmt.from} to ${stmt.to}` : null,
          to,
          ...(reason ? { reason } : {}),
          ...(assetId ? { assetId } : {}),
          ...(opts.dryRun
            ? {
                stmt: {
                  from: stmt.from,
                  to: stmt.to,
                  opening: stmt.opening,
                  closing: stmt.closing,
                  breaks: stmt.breaks,
                  header: stmt.header ?? '',
                  lines: stmt.lines.map((l) => ({
                    date: l.date,
                    amount: Math.round((l.credit - l.debit) * 100) / 100,
                    balance: l.balance,
                  })),
                },
              }
            : {}),
        });
      if (stmt.lines.length === 0 && !stmt.from) {
        problems.push(`${name}: no transaction lines were found in it.`);
        place(null, 'no transaction lines were found in it');
        continue;
      }
      // the PDF's own account number first; then one it prints masked ("15XXXXXXX258"); last, the digits in the file's name, which
      // may be a customer ID rather than the account's (a part of a PDF of several accounts goes by its own number only)
      const tail = parts.length > 1 ? null : (whole.accountTail ?? null);
      const fromFile = parts.length > 1 ? null : last4FromFileName(a.filename);
      const pick = pickStatementAccount(
        stmt.last4
          ? { ...stmt, last4From: 'label' as const }
          : tail
            ? { ...stmt, last4: tail, last4From: 'masked' as const }
            : { ...stmt, last4: fromFile, last4From: 'file' as const },
        opened.ownerId,
        m.from ?? '',
        accounts,
        m.to ?? '',
      );
      if (!pick.ok) {
        problems.push(`${name}: ${pick.reason}`);
        place(null, pick.reason);
        continue;
      }
      place(
        `${pick.account.bank} …${pick.account.last4 ?? pick.learnLast4 ?? '?'}${pick.account.closed ? ' (closed)' : ''}`,
        undefined,
        pick.account.id,
      );
      if (opts.dryRun) {
        saved.add(pick.account.id);
        continue;
      }
      const r = await saveBankStatement(
        db,
        hh,
        pick.account.id,
        stmt,
        `E-mailed ${m.receivedOn} ${a.filename}`.slice(0, 200),
      );
      lines += r.lines;
      saved.add(pick.account.id);
      // the account had no number on record: keep the last four digits the statement gave, so the next one matches at once (never
      // over a number already there)
      if (pick.learnLast4)
        await db
          .from('assets')
          .update({ identifier_last4: pick.learnLast4 })
          .eq('id', pick.account.id)
          .is('identifier_last4', null);
      owners.add(pick.account.ownerId);
    }
  }
  const reason = problems.join(' ').slice(0, 300);
  return {
    outcome: saved.size === 0 ? 'failed' : problems.length ? 'partial' : 'imported',
    reason,
    ownerIds: [...owners],
    accounts: saved.size,
    lines,
    ...(layout ? { layout } : {}),
    placements,
  };
}
