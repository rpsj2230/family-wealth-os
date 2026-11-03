'use server';

import { revalidatePath } from 'next/cache';
import { loadContext } from '@/lib/data';
import type { FormResult } from '../actions';

const UUID = /^[0-9a-f-]{36}$/;
const PATH = '/settings/statement-passwords';
/** the form's choice for a fund statement (CAS) rather than a bank */
const FUND = 'fund';

/**
 * Saves the password one bank uses for one person's e-mailed statements; saving again replaces it. Write-only: it is never shown or
 * returned, and the box is cleared after saving. The mailbox scan tries it first on mail from that bank.
 */
export async function saveBankPassword(_p: FormResult | null, f: FormData): Promise<FormResult> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const owner = String(f.get('owner') ?? '');
  const bank = String(f.get('bank') ?? '');
  const password = String(f.get('password') ?? '');
  if (!UUID.test(owner)) return { ok: false, message: 'Choose whose statement this is.' };
  if (bank !== FUND && !UUID.test(bank)) return { ok: false, message: 'Choose the bank.' };
  if (password.length < 1 || password.length > 64)
    return { ok: false, message: 'The password must be 1 to 64 characters.' };
  if (bank === FUND) {
    // a fund statement (CAS) whose password is not the PAN: not tied to a bank, up to five per person
    const { error } = await supabase.rpc('add_statement_password', {
      p_household: householdId,
      p_owner: owner,
      p_password: password,
    });
    if (error) return { ok: false, message: 'That could not be saved.' };
    revalidatePath(PATH);
    return {
      ok: true,
      message:
        'Saved for fund statements. It is never shown again; the next statement scan uses it.',
    };
  }
  const { error } = await supabase.rpc('set_bank_statement_password', {
    p_household: householdId,
    p_owner: owner,
    p_institution: bank,
    p_password: password,
  });
  if (error) return { ok: false, message: 'That could not be saved.' };
  revalidatePath(PATH);
  return {
    ok: true,
    message:
      'Saved. It is never shown again. The next mailbox scan uses it; press Scan now on Import > Fund statement to try at once.',
  };
}

/** Removes the password one bank uses for one person. */
export async function removeBankPassword(f: FormData): Promise<void> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return;
  const owner = String(f.get('owner') ?? '');
  const bank = String(f.get('bank') ?? '');
  if (!UUID.test(owner) || !UUID.test(bank)) return;
  await supabase.rpc('remove_bank_statement_password', {
    p_household: householdId,
    p_owner: owner,
    p_institution: bank,
  });
  revalidatePath(PATH);
}

/** Removes a person's fund-statement passwords (all of them: none can be shown to pick one). */
export async function clearFundPasswords(f: FormData): Promise<void> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return;
  const owner = String(f.get('owner') ?? '');
  if (!UUID.test(owner)) return;
  await supabase.rpc('clear_statement_passwords', { p_household: householdId, p_owner: owner });
  revalidatePath(PATH);
}
