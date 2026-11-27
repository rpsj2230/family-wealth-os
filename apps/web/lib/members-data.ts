import { createClient as createAdmin, type SupabaseClient } from '@supabase/supabase-js';
import { isRole, type MemberRow, type Role, roleLabel } from './members';
import { resetMailer, sendSiteMail } from './reset-mail';
import { supabaseEnv } from './supabase/env';

/**
 * Server only. The household's users with their sign-in addresses. Membership rows are read with the signed-in person's own
 * session (row security lets members see co-members); the addresses live in Supabase's login table, which only the service key
 * reads, so without that key the list still shows, with the addresses unknown.
 */

/** The service-role client, or null when the site lacks the key. Never sent to a browser. */
export function serviceClient(): SupabaseClient | null {
  const env = supabaseEnv();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return env && key ? createAdmin(env.url, key, { auth: { persistSession: false } }) : null;
}

export async function loadMembers(
  db: SupabaseClient,
  householdId: string,
): Promise<{ rows: MemberRow[]; emailsKnown: boolean }> {
  const m = await db
    .from('household_members')
    .select('user_id, role, created_at')
    .eq('household_id', householdId);
  if (m.error) throw new Error(`members: ${m.error.message}`);
  const base = (m.data ?? []).filter((r) => isRole(r.role)) as {
    user_id: string;
    role: Role;
    created_at: string;
  }[];
  const admin = serviceClient();
  const users = await Promise.all(
    base.map(async (r) => {
      if (!admin) return null;
      const u = await admin.auth.admin.getUserById(r.user_id).catch(() => null);
      return u?.data.user ?? null;
    }),
  );
  const rows = base.map((r, i): MemberRow => {
    const u = users[i];
    return {
      userId: r.user_id,
      role: r.role,
      addedAt: r.created_at,
      email: u?.email?.toLowerCase() ?? null,
      lastSignIn: u?.last_sign_in_at ?? null,
      invited: !!u && !u.last_sign_in_at,
    };
  });
  return { rows, emailsKnown: !!admin };
}

/** The link that lets someone choose a password (Supabase's recovery link, opened on this site). */
export async function setPasswordLink(
  admin: SupabaseClient,
  email: string,
  origin: string,
): Promise<string | null> {
  const { data, error } = await admin.auth.admin.generateLink({ type: 'recovery', email });
  const hash = data?.properties?.hashed_token;
  if (error || !hash) return null;
  return `${origin}/login/reset/confirm?token_hash=${encodeURIComponent(hash)}&type=recovery`;
}

/** The welcome e-mail with the set-password link, from the household's Gmail. Returns false when the site has no mailer. */
export async function sendWelcome(
  to: string,
  link: string,
  role: Role,
  origin: string,
  householdName: string,
): Promise<boolean> {
  if (!resetMailer()) return false;
  const what =
    role === 'emergency_viewer'
      ? 'the family emergency guide'
      : `the household’s money pages (as ${roleLabel(role).toLowerCase()})`;
  await sendSiteMail(to, {
    subject: `You have access to ${householdName} on Family Wealth OS`,
    text:
      `You can now sign in to ${householdName} on Family Wealth OS and open ${what}.\n\n` +
      `First choose your password with this link. It works once and expires within an hour:\n${link}\n\n` +
      `If it has expired, open ${origin}/login/forgot and enter this address for a fresh one.\n` +
      `After that, sign in at ${origin}/login`,
    html:
      `<p>You can now sign in to <strong>${escapeHtml(householdName)}</strong> on Family Wealth OS and open ${what}.</p>` +
      `<p><a href="${link}">Choose your password</a>. The link works once and expires within an hour.</p>` +
      `<p>If it has expired, open <a href="${origin}/login/forgot">${origin}/login/forgot</a> and enter this address for a fresh one. ` +
      `After that, sign in at <a href="${origin}/login">${origin}/login</a>.</p>`,
  });
  return true;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
