/* eslint-disable no-console */
/**
 * Read-only: what the statements e-mailed on a day wrote (STATEMENT_DAY, default 2026-11-03): per statement record, the bank and the
 * account's last four digits, its period, the lines filed under it (and how many you answered), the balances it recorded and the
 * recorded balances it replaced (dates and sources only, never an amount). Writes nothing.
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
const day = process.env.STATEMENT_DAY || '2026-11-03';
const must = <T>(r: { data: T | null; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data as T;
};
const span = (ds: string[]) =>
  ds.length ? `${[...ds].sort()[0]} to ${[...ds].sort()[ds.length - 1]}` : '-';

async function main() {
  const stmts = must(
    await db
      .from('bank_statements')
      .select(
        'id, asset_id, from_on, to_on, line_count, uploaded_at, assets(identifier_last4, status, institutions(name))',
      )
      .like('file_label', `E-mailed ${day}%`)
      .order('uploaded_at'),
    'statements',
  ) as unknown as {
    id: string;
    asset_id: string;
    from_on: string;
    to_on: string;
    line_count: number;
    uploaded_at: string;
    assets: {
      identifier_last4: string | null;
      status: string;
      institutions: { name: string } | null;
    };
  }[];
  console.log(`Statement records from e-mails of ${day}: ${stmts.length}`);
  for (const s of stmts) {
    const lines = must(
      await db.from('statement_lines').select('txn_on, answer, line_key').eq('statement_id', s.id),
      'lines',
    ) as { txn_on: string; answer: string | null; line_key: string }[];
    const obs = must(
      await db
        .from('observations')
        .select('id, as_of, superseded_by')
        .like('source_ref', `stmt:${s.id}:%`),
      'balances',
    ) as { id: string; as_of: string; superseded_by: string | null }[];
    const replaced = obs.length
      ? (must(
          await db
            .from('observations')
            .select('as_of, source')
            .in(
              'superseded_by',
              obs.map((o) => o.id),
            ),
          'replaced',
        ) as { as_of: string; source: string }[])
      : [];
    const bySource = new Map<string, number>();
    for (const r of replaced) bySource.set(r.source, (bySource.get(r.source) ?? 0) + 1);
    console.log(
      `- ${s.assets.institutions?.name} …${s.assets.identifier_last4 ?? '?'} (${s.assets.status}): ${s.from_on} to ${s.to_on}, saved ${s.uploaded_at.slice(11, 16)}; lines filed ${lines.length} (${span(lines.map((l) => l.txn_on))}), answered ${lines.filter((l) => l.answer).length}; balances recorded ${obs.length} (${span(obs.map((o) => o.as_of))}), still current ${obs.filter((o) => !o.superseded_by).length}; replaced ${replaced.length} (${span(replaced.map((r) => r.as_of))}; ${[...bySource].map(([k, v]) => `${k} ${v}`).join(', ') || '-'})`,
    );
  }
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
