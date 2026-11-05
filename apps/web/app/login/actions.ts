'use server';

import { createClient as createAdmin } from '@supabase/supabase-js';
import { redirect } from 'next/navigation';
import { siteUrl } from '@/lib/site-url';
import { MIN_PASSWORD, resetMailer, sendResetMail } from '@/lib/reset-mail';
import { createClient } from '@/lib/supabase/server';
import { supabaseEnv } from '@/lib/supabase/env';

/** The site's own address, as the browser reached it. */
const origin = siteUrl;

/**
 * Sends a link to set a new password. With the household's Gmail set on the site, the link is made here and sent from it (it reaches
 * any member and needs no Supabase settings); otherwise Supabase sends its own e-mail. Either way the page says the same thing,
 * so it never tells whether an address has a login.
 */
export async function requestReset(formData: FormData) {
  const env = supabaseEnv();
  if (!env) redirect('/login?error=setup');
  const email = String(formData.get('email') ?? '')
    .trim()
    .toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) redirect('/login/forgot?error=email');
  const confirm = `${await origin()}/login/reset/confirm`;
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  try {
    if (resetMailer() && service) {
      const admin = createAdmin(env.url, service, { auth: { persistSession: false } });
      const { data, error } = await admin.auth.admin.generateLink({ type: 'recovery', email });
      const hash = data?.properties?.hashed_token;
      if (!error && hash)
        await sendResetMail(
          email,
          `${confirm}?token_hash=${encodeURIComponent(hash)}&type=recovery`,
        );
      // no login for that address, or the link could not be made: the page still says the same thing; the log says which (never the address)
      else console.warn(`reset: no link made (${error?.message ?? 'no login for that address'})`);
    } else {
      // without the household's Gmail on the site, Supabase sends its own e-mail: its built-in sender reaches only the Supabase
      // project's team members and a few e-mails an hour, so a family login can get nothing
      console.warn(
        'reset: SMTP_USER / SMTP_APP_PASSWORD not set on the site; Supabase sends the e-mail',
      );
      const supabase = await createClient();
      const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: confirm });
      if (error) console.error(`reset: Supabase refused (${error.message})`);
    }
  } catch (e) {
    // the same answer whatever happened; the reason goes to the log (Gmail refusing the app password, a network failure)
    console.error(`reset: the e-mail was not sent (${(e as Error).message})`);
  }
  redirect('/login/forgot?sent=1');
}

/** Sets the new password for the person the reset link (or their own sign-in) identifies. */
export async function setNewPassword(formData: FormData) {
  if (!supabaseEnv()) redirect('/login?error=setup');
  const password = String(formData.get('password') ?? '');
  const again = String(formData.get('again') ?? '');
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/login/forgot?error=expired');
  if (password.length < MIN_PASSWORD) redirect('/login/reset/new?error=short');
  if (password !== again) redirect('/login/reset/new?error=match');
  const { error } = await supabase.auth.updateUser({ password });
  if (error) redirect('/login/reset/new?error=failed');
  redirect('/login/reset/new?done=1');
}

export async function signIn(formData: FormData) {
  if (!supabaseEnv()) redirect('/login?error=setup');
  const email = String(formData.get('email') ?? '').trim();
  const password = String(formData.get('password') ?? '');
  if (!email || !password) redirect('/login?error=invalid');
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  // Never reveal whether the email exists.
  if (error) redirect('/login?error=invalid');
  redirect('/');
}

export async function signOut() {
  if (supabaseEnv()) {
    const supabase = await createClient();
    await supabase.auth.signOut();
  }
  redirect('/login');
}
