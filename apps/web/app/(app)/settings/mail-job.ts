'use server';

import { revalidatePath } from 'next/cache';
import { loadContext } from '@/lib/data';
import { startWords } from '@/lib/mail-job';
import type { FormResult } from './actions';

const TOKEN = /^(github_pat_[A-Za-z0-9_]{22,255}|ghp_[A-Za-z0-9]{36,255})$/;

/**
 * Saves (or, with "remove" ticked, removes) the GitHub token the database uses to start the bank-mail job every 4 hours. Write-only: it
 * is never shown or returned; any member of the household can change it (as with the AI keys).
 */
export async function saveMailJobToken(_p: FormResult | null, f: FormData): Promise<FormResult> {
  const { supabase, householdId, role } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  if (role !== 'admin' && role !== 'member')
    return { ok: false, message: 'Only a member of the household can change the token.' };
  const remove = f.get('remove') === 'on';
  const token = String(f.get('token') ?? '').trim();
  if (!remove && !TOKEN.test(token))
    return {
      ok: false,
      message:
        'That is not a GitHub token. Paste the whole token GitHub showed you; it starts with github_pat_.',
    };
  const { error } = await supabase.rpc('set_mail_job_token', {
    p_household: householdId,
    p_token: remove ? null : token,
  });
  if (error) return { ok: false, message: 'That could not be saved.' };
  revalidatePath('/settings');
  return {
    ok: true,
    message: remove
      ? 'Removed. GitHub’s own schedule still runs the job.'
      : 'Saved. It is never shown again. Press Check bank mail now to try it.',
  };
}

/** Starts the bank-mail job at once (at most once every two minutes). */
export async function checkBankMailNow(_p: FormResult | null, _f: FormData): Promise<FormResult> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const { data, error } = await supabase.rpc('start_mail_job_now', { p_household: householdId });
  if (error) return { ok: false, message: 'That did not work. Try again.' };
  revalidatePath('/settings');
  revalidatePath('/inbox');
  return startWords(String(data ?? ''));
}
