/**
 * The statement formats in force (Settings > Statement passwords > Statement formats): yours, then the built-in one of each bank or
 * your changed copy of it, as the statement reader uses them. Read by the mailbox
 * job and by an upload; the built-in ones alone when the table cannot be read.
 */
import {
  BUILT_IN_STATEMENT_FORMATS,
  effectiveStatementFormats,
  type StatementFormat,
} from '@fwos/ingest';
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
  replaces?: string | null;
  account_start?: string | null;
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
    wrap: r.wrap === 'before' || r.wrap === 'around' ? r.wrap : 'after',
    enabled: r.enabled,
    sample: r.sample ?? '',
    replaces: r.replaces ?? null,
    accountStart: r.account_start ?? null,
  };
}

export async function loadStatementFormatRows(
  db: SupabaseClient,
  householdId?: string,
): Promise<StatementFormatRow[]> {
  const cols =
    'id, bank, name, identify, table_start, table_end, skip, date_order, wrap, sample, enabled, updated_at';
  const run = async (withReplaces: boolean) => {
    let q = db
      .from('statement_formats')
      .select(withReplaces ? `${cols}, replaces, account_start` : cols)
      .order('created_at');
    if (householdId) q = q.eq('household_id', householdId);
    return q;
  };
  // before the column for a changed built-in format is there, the rows are read without it
  let { data, error } = await run(true);
  if (error) ({ data, error } = await run(false));
  if (error) return [];
  return (data ?? []) as unknown as StatementFormatRow[];
}

export async function loadStatementFormats(
  db: SupabaseClient,
  householdId?: string,
): Promise<StatementFormat[]> {
  const yours = (await loadStatementFormatRows(db, householdId)).map(formatOfRow);
  return effectiveStatementFormats(BUILT_IN_STATEMENT_FORMATS, yours);
}
