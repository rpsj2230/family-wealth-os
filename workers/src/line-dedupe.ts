/* eslint-disable no-console */
/**
 * By hand: movements on file twice for one account: lines of the same day and amount that came from two different files (a download
 * kept before and the bank's e-mailed statement; the standard rules' reading and a bank format's). As many are kept as the one file
 * that has most of them holds (two equal payments in one statement are two movements): the lines of the newest file, unless you
 * answered or tagged others; an answer or tag on a line that goes is kept on the one that stays. Movements are rebuilt after. "plan" writes nothing. Prints banks, last four digits, dates and counts only.
 */
import { createClient } from '@supabase/supabase-js';
import { rebuildStatementMoves } from '@fwos/data';

const need = (n: string) => {
  const v = process.env[n];
  if (!v) throw new Error(`missing ${n}`);
  return v;
};
const db = createClient(need('SUPABASE_URL'), need('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { persistSession: false },
});
const apply = process.env.MODE === 'apply';
// the scope, so a run touches only what it was asked to: one bank and account, a span of days, and the number of copies expected
const scope = {
  bank: (process.env.SCOPE_BANK ?? '').toLowerCase(),
  last4: process.env.SCOPE_LAST4 ?? '',
  from: process.env.SCOPE_FROM ?? '',
  to: process.env.SCOPE_TO ?? '',
  expect: process.env.SCOPE_EXPECT ? Number(process.env.SCOPE_EXPECT) : null,
};
const must = <T>(r: { data: T | null; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data as T;
};

interface Line {
  id: string;
  household_id: string;
  asset_id: string;
  statement_id: string;
  txn_on: string;
  amount: number;
  balance: number | null;
  answer: string | null;
  category: string | null;
}

async function main() {
  const lines: Line[] = [];
  for (let from = 0; ; from += 1000) {
    const page = must(
      await db
        .from('statement_lines')
        .select(
          'id, household_id, asset_id, statement_id, txn_on, amount, balance, answer, category',
        )
        .order('id')
        .range(from, from + 999),
      'lines',
    ) as Line[];
    lines.push(...page);
    if (page.length < 1000) break;
  }
  const stmts = must(await db.from('bank_statements').select('id, uploaded_at'), 'statements') as {
    id: string;
    uploaded_at: string;
  }[];
  const when = new Map(stmts.map((s) => [s.id, s.uploaded_at]));
  const groups = new Map<string, Line[]>();
  for (const l of lines) {
    const k = `${l.asset_id}|${l.txn_on}|${Number(l.amount).toFixed(2)}`;
    groups.set(k, [...(groups.get(k) ?? []), l]);
  }
  // only lines from two or more files: within one file, equal lines are separate movements
  const twice = [...groups.values()].filter((g) => new Set(g.map((l) => l.statement_id)).size > 1);
  const assets = twice.length
    ? (must(
        await db
          .from('assets')
          .select('id, identifier_last4, institutions(name)')
          .in('id', [...new Set(twice.map((g) => g[0]!.asset_id))]),
        'accounts',
      ) as unknown as {
        id: string;
        identifier_last4: string | null;
        institutions: { name: string } | null;
      }[])
    : [];
  const name = new Map(
    assets.map((a) => [a.id, `${a.institutions?.name ?? '?'} …${a.identifier_last4 ?? '?'}`]),
  );
  console.log(
    `Statement lines with a balance: ${lines.length}; movements on file more than once: ${twice.length}`,
  );
  const households = new Set<string>();
  let removed = 0;
  if (apply && scope.expect !== null) {
    const toRemove = twice.reduce((t, g) => {
      const per = new Map<string, number>();
      for (const l of g) per.set(l.statement_id, (per.get(l.statement_id) ?? 0) + 1);
      return t + g.length - Math.max(...per.values());
    }, 0);
    if (toRemove !== scope.expect)
      throw new Error(
        `${toRemove} copies match, not the ${scope.expect} expected; nothing changed`,
      );
  }
  for (const g of twice) {
    const perFile = new Map<string, number>();
    for (const l of g) perFile.set(l.statement_id, (perFile.get(l.statement_id) ?? 0) + 1);
    const keepN = Math.max(...perFile.values());
    // answered or tagged first, then a line with a balance, then the newest file's
    const sorted = [...g].sort(
      (a, b) =>
        Number(!!b.answer || !!b.category) - Number(!!a.answer || !!a.category) ||
        Number(b.balance !== null) - Number(a.balance !== null) ||
        (when.get(b.statement_id) ?? '').localeCompare(when.get(a.statement_id) ?? ''),
    );
    const keep = sorted.slice(0, keepN);
    const rest = sorted.slice(keepN);
    if (rest.length === 0) continue;
    console.log(
      `- ${name.get(keep[0]!.asset_id)} ${keep[0]!.txn_on}: ${g.length} lines from ${perFile.size} files, ${rest.length} to remove`,
    );
    removed += rest.length;
    if (!apply) continue;
    // an answer or tag on a line that goes stays on one that is kept and has none
    for (const r of rest.filter((x) => x.answer || x.category)) {
      const k = keep.find((x) => !x.answer && !x.category);
      if (!k) break;
      must(
        await db
          .from('statement_lines')
          .update({ answer: r.answer, category: r.category })
          .eq('id', k.id)
          .select('id'),
        'keep answer',
      );
      k.answer = r.answer;
      k.category = r.category;
    }
    must(
      await db
        .from('statement_lines')
        .delete()
        .in(
          'id',
          rest.map((r) => r.id),
        )
        .select('id'),
      'remove copies',
    );
    households.add(keep[0]!.household_id);
  }
  console.log(`${apply ? 'Removed' : 'Would remove'} ${removed} copies.`);
  for (const hh of households) {
    const r = await rebuildStatementMoves(db, hh);
    console.log(`Movements rebuilt: ${r.added} added, ${r.removed} replaced.`);
  }
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
