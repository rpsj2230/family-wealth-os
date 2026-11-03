/* eslint-disable no-console */
/**
 * Read-only: one account's statement lines in a span (LINES_BANK word, LINES_LAST4, LINES_FROM, LINES_TO): each line's day, whether it
 * carries a balance, which statement file it came from (digits masked), whether you answered or tagged it, and whether another line has
 * the same day and amount. No amount, narration or name is printed. Writes nothing.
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

async function main() {
  const word = need('LINES_BANK').toLowerCase();
  const { data: insts } = await db.from('institutions').select('id, name');
  const ids = ((insts ?? []) as { id: string; name: string }[])
    .filter((i) => i.name.toLowerCase().includes(word))
    .map((i) => i.id);
  const { data: assets } = await db
    .from('assets')
    .select('id')
    .in('institution_id', ids)
    .eq('identifier_last4', need('LINES_LAST4'));
  for (const a of (assets ?? []) as { id: string }[]) {
    const { data: lines } = await db
      .from('statement_lines')
      .select('txn_on, amount, balance, answer, category, statement_id, line_key')
      .eq('asset_id', a.id)
      .gte('txn_on', need('LINES_FROM'))
      .lte('txn_on', need('LINES_TO'))
      .order('txn_on');
    const { data: st } = await db
      .from('bank_statements')
      .select('id, file_label, uploaded_at')
      .eq('asset_id', a.id);
    const file = new Map(
      ((st ?? []) as { id: string; file_label: string; uploaded_at: string }[]).map((s) => [
        s.id,
        `${s.file_label.replace(/\d/g, '9').slice(0, 60)} (saved ${s.uploaded_at.slice(0, 10)})`,
      ]),
    );
    const L = (lines ?? []) as {
      txn_on: string;
      amount: number;
      balance: number | null;
      answer: string | null;
      category: string | null;
      statement_id: string;
      line_key: string;
    }[];
    console.log(`Account: ${L.length} lines`);
    for (const [i, l] of L.entries()) {
      const twins = L.filter(
        (o, j) => j !== i && o.txn_on === l.txn_on && Number(o.amount) === Number(l.amount),
      );
      const sameBal = twins.filter(
        (o) => o.balance !== null && l.balance !== null && Number(o.balance) === Number(l.balance),
      ).length;
      console.log(
        `${l.txn_on} balance ${l.balance === null ? 'none' : 'yes'}; answered ${l.answer ? 'yes' : 'no'}; tagged ${l.category ? 'yes' : 'no'}; same day+amount: ${twins.length} (same balance too: ${sameBal}); key ${l.line_key.slice(0, 6)}…; file ${file.get(l.statement_id) ?? '?'}`,
      );
    }
  }
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
