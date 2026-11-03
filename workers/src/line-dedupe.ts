/* eslint-disable no-console */
/**
 * By hand: statement lines on file twice for one account: the same day, the same amount and the same balance after it (the same
 * movement), saved once with the narration as the standard rules read it and again as a bank's format reads it. One is kept: the one
 * answered or tagged by you, else the one from the earlier statement; its answer or tag is filled from the other when it has none. The
 * other goes. Movements are rebuilt after. "plan" writes nothing. Prints banks, last four digits, dates and counts only.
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
  balance: number;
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
        .not('balance', 'is', null)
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
    const k = `${l.asset_id}|${l.txn_on}|${Number(l.amount).toFixed(2)}|${Number(l.balance).toFixed(2)}`;
    groups.set(k, [...(groups.get(k) ?? []), l]);
  }
  const twice = [...groups.values()].filter((g) => g.length > 1);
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
  for (const g of twice) {
    const sorted = [...g].sort(
      (a, b) =>
        Number(!!b.answer || !!b.category) - Number(!!a.answer || !!a.category) ||
        (when.get(a.statement_id) ?? '').localeCompare(when.get(b.statement_id) ?? ''),
    );
    const [keep, ...rest] = sorted;
    console.log(
      `- ${name.get(keep!.asset_id)} ${keep!.txn_on}: ${g.length} copies, ${rest.length} to remove`,
    );
    removed += rest.length;
    if (!apply) continue;
    const answer = keep!.answer ?? rest.find((r) => r.answer)?.answer ?? null;
    const category = keep!.category ?? rest.find((r) => r.category)?.category ?? null;
    if (answer !== keep!.answer || category !== keep!.category)
      must(
        await db
          .from('statement_lines')
          .update({ answer, category })
          .eq('id', keep!.id)
          .select('id'),
        'keep answer',
      );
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
    households.add(keep!.household_id);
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
