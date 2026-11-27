'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { loadContext } from '@/lib/data';
import { siteUrl } from '@/lib/site-url';

export async function createHousehold(formData: FormData) {
  const name = String(formData.get('name') ?? '').trim() || 'Our household';
  const { supabase } = await loadContext();
  const { data: id, error } = await supabase.rpc('create_household', { p_name: name });
  if (error) redirect(`/?problem=${encodeURIComponent(error.message.slice(0, 160))}`);
  // The scheduler's address (Settings → Connections → This app's web address) is the one the household was made on, so the bank
  // e-mail and morning jobs of a new copy of the app work without a step in Settings. A failure here only leaves it to be set there.
  const here = await siteUrl();
  if (typeof id === 'string' && here.startsWith('https://'))
    await supabase.rpc('set_site_url', { p_household: id, p_url: here });
  revalidatePath('/');
  redirect('/');
}

export async function addMember(formData: FormData) {
  const email = String(formData.get('email') ?? '').trim();
  const { supabase, householdId } = await loadContext();
  if (!householdId || !email) return;
  const { error } = await supabase.rpc('add_household_member', {
    p_household: householdId,
    p_email: email,
    p_role: 'member',
  });
  if (error)
    throw new Error('Could not add that person. Check the email matches an existing login.');
  revalidatePath('/');
}
