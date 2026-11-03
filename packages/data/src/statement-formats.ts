/**
 * Your statement formats (Settings > Statement passwords > Statement formats), as the statement reader uses them. Read by the mailbox
 * job and by an upload; [] when the table is not there yet or cannot be read, so the standard rules still read every statement.
 */
import type { StatementFormat } from '@fwos/ingest';
import type { SupabaseClient } from '@supabase/supabase-js';

export interface StatementFormatRow {
  id: string;
  bank: string;
  name: string;
  identify: string[] | null;
  table_start: string | null;
  table_end: string | null;
  skip: string[] | null;
  date_order: string;
  wrap: string;
  sample: string | null;
  enabled: boolean;
  updated_at: string;
}

export function formatOfRow(r: StatementFormatRow): StatementFormat {
  return {
    id: r.id,
    bank: r.bank,
    name: r.name,
    identify: r.identify ?? [],
    tableStart: r.table_start,
    tableEnd: r.table_end,
    skip: r.skip ?? [],
    dateOrder: r.date_order === 'mdy' ? 'mdy' : 'dmy',
    wrap: r.wrap === 'before' ? 'before' : 'after',
    enabled: r.enabled,
    sample: r.sample ?? '',
  };
}

export async function loadStatementFormatRows(
  db: SupabaseClient,
  householdId?: string,
): Promise<StatementFormatRow[]> {
  let q = db
    .from('statement_formats')
    .select(
      'id, bank, name, identify, table_start, table_end, skip, date_order, wrap, sample, enabled, updated_at',
    )
    .order('created_at');
  if (householdId) q = q.eq('household_id', householdId);
  const { data, error } = await q;
  if (error) return [];
  return (data ?? []) as StatementFormatRow[];
}

export async function loadStatementFormats(
  db: SupabaseClient,
  householdId?: string,
): Promise<StatementFormat[]> {
  return (await loadStatementFormatRows(db, householdId)).map(formatOfRow);
}
