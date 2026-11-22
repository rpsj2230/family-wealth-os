'use server';

import { revalidatePath } from 'next/cache';
import { loadContext } from '@/lib/data';
import { answersAsThisApp, normaliseSiteUrl } from '@/lib/site-address';
import type { FormResult } from './actions';

/**
 * Saves the site's web address (Settings → Connections). It is checked first: the app must answer at it, so a typing mistake or a
 * domain not yet set up in Vercel can never stop the 4-hourly bank-mail job or the morning job. Any member of the household can
 * change it.
 */
export async function saveSiteAddress(_p: FormResult | null, f: FormData): Promise<FormResult> {
  const { supabase, householdId, role } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  if (role !== 'admin' && role !== 'member')
    return { ok: false, message: 'Only a member of the household can change the address.' };
  const url = normaliseSiteUrl(String(f.get('url') ?? ''));
  if (!url)
    return {
      ok: false,
      message:
        'Type the address the way it opens in a browser, for example https://wealth.example.com.',
    };
  if (!(await answersAsThisApp(url)))
    return {
      ok: false,
      message: `This app does not answer at ${url} yet. Add the domain in Vercel (Project → Settings → Domains), wait until it shows Valid Configuration and the address opens this app, then save again.`,
    };
  const { error } = await supabase.rpc('set_site_url', { p_household: householdId, p_url: url });
  if (error) return { ok: false, message: 'That could not be saved. Try again.' };
  revalidatePath('/settings');
  return {
    ok: true,
    message: `Saved. The bank-mail job, the morning job and the e-mail links now use ${url}.`,
  };
}
