/**
 * The bank alert formats in force for a household: the built-ins (ingest alert-template.ts) with your changed copies in their place
 * and your own added (table bank_alert_templates). Before the table exists, or if it cannot be read, the built-ins alone are used, so
 * the inbox never stops reading because of this.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  BUILT_IN_TEMPLATES,
  effectiveTemplates,
  type AlertTemplate,
  type TemplateKind,
} from '@fwos/ingest';

export interface AlertTemplateRow {
  id: string;
  replaces: string | null;
  bank: string;
  kind: string;
  name: string;
  template: string;
  sample: string | null;
  enabled: boolean;
  updated_at?: string | null;
}

/** One stored row as a template. */
export function templateOfRow(r: AlertTemplateRow): AlertTemplate {
  return {
    id: r.id,
    bank: r.bank,
    kind: (r.kind === 'payout' ? 'payout' : 'balance') as TemplateKind,
    name: r.name,
    template: r.template,
    sample: r.sample ?? '',
    enabled: r.enabled,
    builtIn: false,
    replaces: r.replaces,
    // a changed HDFC balance alert keeps being read from any sender, as the built-in is
    anySender: !!BUILT_IN_TEMPLATES.find((b) => b.id === r.replaces)?.anySender,
  };
}

/** Your stored rows; [] when the table is not there yet or cannot be read. */
export async function loadTemplateRows(
  db: SupabaseClient,
  householdId?: string,
): Promise<AlertTemplateRow[]> {
  let q = db
    .from('bank_alert_templates')
    .select('id, replaces, bank, kind, name, template, sample, enabled, updated_at')
    .order('created_at');
  if (householdId) q = q.eq('household_id', householdId);
  const { data, error } = await q;
  if (error) return [];
  return (data ?? []) as AlertTemplateRow[];
}

/** The formats in force: built-ins, your changes in their place, your own after them. */
export async function loadAlertTemplates(
  db: SupabaseClient,
  householdId?: string,
): Promise<AlertTemplate[]> {
  const rows = await loadTemplateRows(db, householdId);
  return effectiveTemplates(BUILT_IN_TEMPLATES, rows.map(templateOfRow));
}
