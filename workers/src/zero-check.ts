/* eslint-disable no-console */
/**
 * Read-only: bank accounts whose latest balance is ₹0 while the one before was not, and what the statements on file say about the
 * days in between. For each: the bank, the last four digits, where the ₹0 came from (sheet, typed, e-mail, statement), the statements
 * and lines on file for the account, lines of another account with the same bank and last four digits (a duplicate entry), and
 * deposits opened from the account in that window. Prints dates, sources, counts and yes/no only: no amount, no name. Writes nothing.
 * Run by hand (Actions > Zero balance check).
 */
import { createClient } from '@supabase/supabase-js';

const need = (n: string) => {
  const v = process.env[n];
  if (!v) throw new Error(`missing ${n}`);
  return v;
};
const db = createClient(need('SUPABASE_URL'), need('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { persistSession: false },
});
const must = <T>(r: { data: T | null; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data as T;
};

type Asset = {
  id: string;
  institution_id: string | null;
  identifier_last4: string | null;
  linked_last4: string | null;
  type: string;
  status: string;
  created_at: string;
};
type Obs = {
  asset_id: string;
  amount: number;
  as_of: string;
  source: string;
  source_ref: string | null;
};
type Line = {
  asset_id: string;
  txn_on: string;
  amount: number;
  balance: number | null;
  narration: string;
};
type Stmt = { asset_id: string; from_on: string; to_on: string; closing: number | null };

async function main() {
  const assets = must(
    await db
      .from('assets')
      .select('id, institution_id, identifier_last4, linked_last4, type, status, created_at')
      .in('type', ['bank_account', 'fixed_deposit']),
    'assets',
  ) as Asset[];
  const insts = must(await db.from('institutions').select('id, name'), 'banks') as {
    id: string;
    name: string;
  }[];
  const bank = new Map(insts.map((i) => [i.id, i.name]));
  const banks = assets.filter((a) => a.type === 'bank_account');
  const ids = banks.map((a) => a.id);
  const obs: Obs[] = [];
  for (let from = 0; ; from += 1000) {
    const page = must(
      await db
        .from('observations')
        .select('asset_id, amount, as_of, source, source_ref')
        .in('asset_id', ids)
        .is('superseded_by', null)
        .order('as_of', { ascending: true })
        .range(from, from + 999),
      'observations',
    ) as Obs[];
    obs.push(...page);
    if (page.length < 1000) break;
  }
  const byAsset = new Map<string, Obs[]>();
  for (const o of obs) byAsset.set(o.asset_id, [...(byAsset.get(o.asset_id) ?? []), o]);

  const found = banks
    .map((a) => {
      const list = (byAsset.get(a.id) ?? []).sort((x, y) => x.as_of.localeCompare(y.as_of));
      const last = list[list.length - 1];
      if (!last || Number(last.amount) !== 0) return null;
      const prev = [...list].reverse().find((o) => Number(o.amount) !== 0);
      if (!prev) return null;
      return { a, last, prev };
    })
    .filter((x): x is NonNullable<typeof x> => !!x);
  console.log(`Bank accounts whose latest balance is 0 after a non-zero one: ${found.length}`);

  for (const { a, last, prev } of found) {
    const label = `${bank.get(a.institution_id ?? '') ?? '?'} …${a.identifier_last4 ?? '????'}`;
    const stmts = must(
      await db
        .from('bank_statements')
        .select('asset_id, from_on, to_on, closing')
        .eq('asset_id', a.id),
      'statements',
    ) as Stmt[];
    const lines = must(
      await db
        .from('statement_lines')
        .select('asset_id, txn_on, amount, balance, narration')
        .eq('asset_id', a.id)
        .order('txn_on', { ascending: true }),
      'lines',
    ) as Line[];
    const lastLine = lines[lines.length - 1];
    const inWindow = lines.filter((l) => l.txn_on > prev.as_of && l.txn_on <= last.as_of);
    const afterPrev = lines.filter((l) => l.txn_on > prev.as_of);
    const twins = banks.filter(
      (b) =>
        b.id !== a.id &&
        b.institution_id === a.institution_id &&
        !!a.identifier_last4 &&
        b.identifier_last4 === a.identifier_last4,
    );
    let twinLines = 0;
    for (const t of twins) {
      const r = must(
        await db
          .from('statement_lines')
          .select('txn_on')
          .eq('asset_id', t.id)
          .gt('txn_on', prev.as_of),
        'twin lines',
      ) as { txn_on: string }[];
      twinLines += r.length;
    }
    const deposits = assets.filter(
      (d) =>
        d.type === 'fixed_deposit' &&
        d.institution_id === a.institution_id &&
        !!a.identifier_last4 &&
        d.linked_last4 === a.identifier_last4 &&
        d.created_at.slice(0, 10) > prev.as_of,
    );
    const ever = stmts.reduce<{ from: string | null; to: string | null }>(
      (s, x) => ({
        from: !s.from || x.from_on < s.from ? x.from_on : s.from,
        to: !s.to || x.to_on > s.to ? x.to_on : s.to,
      }),
      { from: null, to: null },
    );
    const lastStmt = [...stmts].sort((x, y) => y.to_on.localeCompare(x.to_on))[0];
    console.log(`\n${label} (status ${a.status})`);
    console.log(
      `  balance 0 on ${last.as_of}, from ${last.source}${last.source_ref ? ` (${last.source_ref.replace(/\d{5,}/g, '…').slice(0, 40)})` : ''}; the non-zero one before on ${prev.as_of}, from ${prev.source}`,
    );
    console.log(
      `  statements on file: ${stmts.length}${ever.from ? `, covering ${ever.from} to ${ever.to}` : ''}; the latest ends ${lastStmt?.to_on ?? '-'} with closing balance zero: ${lastStmt ? (Number(lastStmt.closing) === 0 ? 'yes' : 'no') : '-'}`,
    );
    console.log(
      `  lines on file: ${lines.length}; the last on ${lastLine?.txn_on ?? '-'}, balance after it zero: ${lastLine ? (lastLine.balance === null ? 'not printed' : Number(lastLine.balance) === 0 ? 'yes' : 'no') : '-'}, its words mention closing: ${lastLine ? (/clos/i.test(lastLine.narration) ? 'yes' : 'no') : '-'}`,
    );
    console.log(
      `  lines after ${prev.as_of}: ${afterPrev.length}; between ${prev.as_of} and ${last.as_of}: ${inWindow.length}`,
    );
    console.log(
      `  other accounts with the same bank and last four digits: ${twins.length} (status ${twins.map((t) => t.status).join(', ') || '-'}), their lines after ${prev.as_of}: ${twinLines}`,
    );
    console.log(`  deposits linked to it, recorded after ${prev.as_of}: ${deposits.length}`);
  }
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
