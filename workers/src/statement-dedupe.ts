/* eslint-disable no-console */
/**
 * By hand: statements saved more than once (the same account and the same days, from an e-mail read again before a re-read reused the
 * record on file). The oldest record is kept; the lines saved under a later copy move to it; the copy then goes. Lines are never added
 * or removed, and balances are untouched. "plan" writes nothing. Prints counts and bank names only.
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
const apply = process.env.MODE === 'apply';
const must = <T>(r: { data: T | null; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data as T;
};

interface Row {
  id: string;
  asset_id: string;
  from_on: string | null;
  to_on: string | null;
  uploaded_at: string;
}

async function main() {
  const rows: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const page = must(
      await db
        .from('bank_statements')
        .select('id, asset_id, from_on, to_on, uploaded_at')
        .order('uploaded_at')
        .order('id')
        .range(from, from + 999),
      'statements',
    ) as Row[];
    rows.push(...page);
    if (page.length < 1000) break;
  }
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    if (!r.from_on || !r.to_on) continue;
    const k = `${r.asset_id}|${r.from_on}|${r.to_on}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const twice = [...groups.values()].filter((g) => g.length > 1);
  const assets = must(
    await db
      .from('assets')
      .select('id, institutions(name)')
      .in('id', [...new Set(twice.map((g) => g[0]!.asset_id))]),
    'accounts',
  ) as unknown as { id: string; institutions: { name: string } | null }[];
  const bank = new Map(assets.map((a) => [a.id, a.institutions?.name ?? '?']));
  console.log(`Statements on file: ${rows.length}; saved more than once: ${twice.length}`);
  let copies = 0;
  let moved = 0;
  for (const g of twice) {
    const [keep, ...rest] = g;
    let lines = 0;
    for (const c of rest) {
      const { count } = await db
        .from('statement_lines')
        .select('id', { count: 'exact', head: true })
        .eq('statement_id', c.id);
      lines += count ?? 0;
    }
    copies += rest.length;
    moved += lines;
    console.log(
      `${bank.get(keep!.asset_id)}: ${keep!.from_on} to ${keep!.to_on}, ${g.length} records; ${lines} lines to move onto the first`,
    );
    if (!apply) continue;
    for (const c of rest) {
      must(
        await db
          .from('statement_lines')
          .update({ statement_id: keep!.id })
          .eq('statement_id', c.id)
          .select('id'),
        'move lines',
      );
      must(await db.from('bank_statements').delete().eq('id', c.id).select('id'), 'remove copy');
    }
  }
  console.log(
    `${apply ? 'Removed' : 'Would remove'} ${copies} copies; ${moved} lines ${apply ? 'moved' : 'to move'}.`,
  );
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
