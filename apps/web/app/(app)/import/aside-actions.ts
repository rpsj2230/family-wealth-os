'use server';

import { revalidatePath } from 'next/cache';
import { loadContext } from '@/lib/data';

const uuid = /^[0-9a-f-]{36}$/;

/**
 * Sets a fund statement that is waiting for a decision aside (it leaves the "waiting for you" counts and stays listed), or brings it
 * back. Only a statement that is still waiting can be set aside.
 */
export async function setStatementAside(f: FormData): Promise<void> {
  const id = String(f.get('id') ?? '');
  const aside = String(f.get('aside') ?? '') === '1';
  if (!uuid.test(id)) return;
  const { supabase, householdId } = await loadContext();
  if (!householdId) return;
  await supabase
    .from('cas_imports')
    .update({ set_aside_at: aside ? new Date().toISOString() : null })
    .eq('id', id)
    .eq('household_id', householdId)
    .neq('outcome', 'imported');
  revalidatePath('/import');
  revalidatePath('/');
}
