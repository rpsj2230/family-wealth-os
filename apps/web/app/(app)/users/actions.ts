'use server';

import { randomBytes } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ActionResult } from '@/components/ActionForm';
import { loadContext } from '@/lib/data';
import { sameMailbox } from '@/lib/mailbox';
import {
  addProblem,
  cleanEmail,
  isRole,
  removeProblem,
  roleChangeProblem,
  roleLabel,
  type MemberRow,
  type Role,
} from '@/lib/members';
import { loadMembers, sendWelcome, serviceClient, setPasswordLink } from '@/lib/members-data';
import { siteUrl } from '@/lib/site-url';

/**
 * Adding, changing and removing the household's users. Only an admin may; the check uses the signed-in person's own session, and
 * the change itself goes through the service key on the server (signed-in users cannot write the membership table directly).
 * Every change is written to the audit log.
 */

type Ok = {
  admin: SupabaseClient;
  householdId: string;
  me: string;
  rows: MemberRow[];
};

async function asAdmin(): Promise<Ok | ActionResult> {
  const { supabase, householdId, role, userId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  if (role !== 'admin') return { ok: false, message: 'Only an admin can change who has access.' };
  const admin = serviceClient();
  if (!admin)
    return {
      ok: false,
      message:
        'The site is missing its Supabase service key (SUPABASE_SERVICE_ROLE_KEY on Vercel).',
    };
  const { rows } = await loadMembers(supabase as unknown as SupabaseClient, householdId);
  return { admin, householdId, me: userId, rows };
}

const failed = (x: Ok | ActionResult): x is ActionResult => 'ok' in x;

async function audit(
  c: Ok,
  userId: string,
  action: 'insert' | 'update' | 'delete',
  before: object | null,
  after: object | null,
) {
  // the change stands even if the log line cannot be written
  await c.admin
    .from('audit_events')
    .insert({
      household_id: c.householdId,
      actor: c.me,
      table_name: 'household_members',
      row_id: userId,
      action,
      before,
      after,
    })
    .then(
      () => undefined,
      () => undefined,
    );
}

/** The login for an address, if Supabase has one (a household has a handful of logins, so a few pages at most). */
async function findLogin(admin: SupabaseClient, email: string): Promise<string | null> {
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(error.message);
    const hit = data.users.find((u) => u.email && sameMailbox(u.email, email));
    if (hit) return hit.id;
    if (data.users.length < 200) return null;
  }
  return null;
}

async function householdName(admin: SupabaseClient, id: string): Promise<string> {
  const r = await admin.from('households').select('name').eq('id', id).maybeSingle();
  return (r.data?.name as string | undefined) ?? 'your household';
}

export async function addUser(_p: ActionResult | null, f: FormData): Promise<ActionResult> {
  const c = await asAdmin();
  if (failed(c)) return c;
  const email = cleanEmail(f.get('email'));
  if (!email) return { ok: false, message: 'Type a full e-mail address.' };
  const role = f.get('role');
  if (!isRole(role)) return { ok: false, message: 'Choose what they can do.' };
  const taken = addProblem(c.rows, email);
  if (taken) return { ok: false, message: taken };
  try {
    let userId = await findLogin(c.admin, email);
    const isNew = !userId;
    if (!userId) {
      // a new login, confirmed, with a long random password nobody knows: they choose their own from the e-mailed link
      const made = await c.admin.auth.admin.createUser({
        email,
        email_confirm: true,
        password: randomBytes(24).toString('base64url'),
      });
      if (made.error || !made.data.user)
        return {
          ok: false,
          message: `Supabase did not create the login (${made.error?.message ?? 'no reason given'}).`,
        };
      userId = made.data.user.id;
    }
    const ins = await c.admin
      .from('household_members')
      .insert({ household_id: c.householdId, user_id: userId, role });
    if (ins.error) return { ok: false, message: 'They could not be added. Try again.' };
    await audit(c, userId, 'insert', null, { email, role });
    revalidatePath('/users');
    revalidatePath('/settings');

    const tell = isNew || f.get('send') === 'on';
    if (!tell)
      return {
        ok: true,
        message: `Added ${email} as ${roleLabel(role).toLowerCase()}. They sign in with the password they already have.`,
      };
    const origin = await siteUrl();
    const link = await setPasswordLink(c.admin, email, origin);
    const sent =
      link &&
      (await sendWelcome(
        email,
        link,
        role,
        origin,
        await householdName(c.admin, c.householdId),
      ).catch(() => false));
    return {
      ok: true,
      message: sent
        ? `Added ${email} as ${roleLabel(role).toLowerCase()}. They have an e-mail with a link to choose their password.`
        : `Added ${email} as ${roleLabel(role).toLowerCase()}, but the e-mail could not be sent. Ask them to use “Forgot password” on the sign-in page.`,
    };
  } catch {
    return { ok: false, message: 'They could not be added. Try again in a minute.' };
  }
}

export async function changeRole(_p: ActionResult | null, f: FormData): Promise<ActionResult> {
  const c = await asAdmin();
  if (failed(c)) return c;
  const userId = String(f.get('user_id') ?? '');
  const role = f.get('role');
  if (!isRole(role)) return { ok: false, message: 'Choose what they can do.' };
  const problem = roleChangeProblem(c.rows, userId, role);
  if (problem) return { ok: false, message: problem };
  const before = c.rows.find((r) => r.userId === userId)!;
  const up = await c.admin
    .from('household_members')
    .update({ role })
    .eq('household_id', c.householdId)
    .eq('user_id', userId);
  if (up.error) return { ok: false, message: 'That could not be saved. Try again.' };
  await audit(c, userId, 'update', { role: before.role }, { role });
  revalidatePath('/users');
  revalidatePath('/settings');
  return {
    ok: true,
    message: `${before.email ?? 'They'} ${before.email ? 'is' : 'are'} now ${roleLabel(role).toLowerCase()}.`,
  };
}

export async function removeUser(_p: ActionResult | null, f: FormData): Promise<ActionResult> {
  const c = await asAdmin();
  if (failed(c)) return c;
  const userId = String(f.get('user_id') ?? '');
  if (f.get('confirm') !== 'on') return { ok: false, message: 'Tick the box to confirm.' };
  const problem = removeProblem(c.rows, userId, c.me);
  if (problem) return { ok: false, message: problem };
  const before = c.rows.find((r) => r.userId === userId)!;
  const del = await c.admin
    .from('household_members')
    .delete()
    .eq('household_id', c.householdId)
    .eq('user_id', userId);
  if (del.error) return { ok: false, message: 'They could not be removed. Try again.' };
  await audit(c, userId, 'delete', { email: before.email, role: before.role }, null);
  revalidatePath('/users');
  revalidatePath('/settings');
  return {
    ok: true,
    message: `${before.email ?? 'They'} can no longer open this household, and no longer get the daily summary.`,
  };
}

/** A fresh link to choose a password, e-mailed to someone already in the list (they never set one, or forgot it). */
export async function resendLink(_p: ActionResult | null, f: FormData): Promise<ActionResult> {
  const c = await asAdmin();
  if (failed(c)) return c;
  const t = c.rows.find((r) => r.userId === String(f.get('user_id') ?? ''));
  if (!t?.email) return { ok: false, message: 'That person is no longer in this household.' };
  const origin = await siteUrl();
  const link = await setPasswordLink(c.admin, t.email, origin);
  const sent =
    link &&
    (await sendWelcome(
      t.email,
      link,
      t.role as Role,
      origin,
      await householdName(c.admin, c.householdId),
    ).catch(() => false));
  return sent
    ? { ok: true, message: `Sent ${t.email} a link to choose a password.` }
    : {
        ok: false,
        message:
          'The e-mail could not be sent. They can use “Forgot password” on the sign-in page.',
      };
}
