'use server';

import { revalidatePath } from 'next/cache';
import {
  BUILT_IN_TEMPLATES,
  templateProblems,
  type TemplateKind,
} from '@fwos/ingest/src/alert-template';
import { loadContext } from '@/lib/data';
import type { FormResult } from '../actions';

const UUID = /^[0-9a-f-]{36}$/;
const PATH = '/settings/alert-formats';

const clean = (v: FormDataEntryValue | null, max: number) =>
  String(v ?? '')
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, max);

/**
 * Saves a bank alert format: your changed copy of a built-in (it takes the built-in's place; "Put back" removes it), a format you
 * added, or a change to one of yours. Checked first: the parts each kind must read, and enough of the bank's own words.
 */
export async function saveAlertFormat(_p: FormResult | null, f: FormData): Promise<FormResult> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const id = clean(f.get('id'), 40);
  const replaces = clean(f.get('replaces'), 60) || null;
  const kind = (clean(f.get('kind'), 10) === 'payout' ? 'payout' : 'balance') as TemplateKind;
  const bank = clean(f.get('bank'), 60);
  const name = clean(f.get('name'), 120);
  const template = clean(f.get('template'), 2000).replace(/\s*\n\s*/g, ' ');
  const sample = clean(f.get('sample'), 8000);
  const enabled = f.get('enabled') === 'on';

  if (bank.length < 2) return { ok: false, message: 'Say which bank this format is for.' };
  if (name.length < 2) return { ok: false, message: 'Give the format a name.' };
  if (replaces && !BUILT_IN_TEMPLATES.some((b) => b.id === replaces))
    return { ok: false, message: 'That built-in format could not be found.' };
  const problems = templateProblems({ kind, template });
  if (problems.length > 0) return { ok: false, message: `Not saved: ${problems.join('; ')}.` };

  const row = {
    bank,
    kind,
    name,
    template,
    sample: sample || null,
    enabled,
    updated_at: new Date().toISOString(),
  };
  const res = UUID.test(id)
    ? await supabase.from('bank_alert_templates').update(row).eq('id', id)
    : replaces
      ? await supabase
          .from('bank_alert_templates')
          .upsert(
            { ...row, household_id: householdId, replaces },
            { onConflict: 'household_id,replaces' },
          )
      : await supabase
          .from('bank_alert_templates')
          .insert({ ...row, household_id: householdId, replaces: null });
  if (res.error)
    return {
      ok: false,
      message: /bank_alert_templates/.test(res.error.message)
        ? 'The database update for alert formats has not run yet; it runs by itself after this version is deployed.'
        : `Not saved: ${res.error.message}`,
    };
  revalidatePath(PATH);
  return {
    ok: true,
    message: enabled
      ? 'Saved. The next mailbox run reads with it; “Read again” in the Inbox uses it at once.'
      : 'Saved and switched off: e-mails in this format are no longer read with it.',
  };
}

/** Puts a built-in back (removes your changed copy), or removes a format you added. */
export async function removeAlertFormat(_p: FormResult | null, f: FormData): Promise<FormResult> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const id = clean(f.get('id'), 40);
  if (!UUID.test(id)) return { ok: false, message: 'That format could not be found.' };
  const { data, error } = await supabase
    .from('bank_alert_templates')
    .delete()
    .eq('id', id)
    .eq('household_id', householdId)
    .select('replaces');
  if (error) return { ok: false, message: `Not removed: ${error.message}` };
  if (!data?.length) return { ok: false, message: 'That format could not be found.' };
  revalidatePath(PATH);
  return {
    ok: true,
    message: (data[0] as { replaces: string | null }).replaces
      ? 'The built-in format is back in force.'
      : 'Removed.',
  };
}
