import { sameMailbox } from './mailbox';

/**
 * Who can sign in to the household, and the rules for changing that. Pure: the page and the server actions share it, and the
 * tests check the rules (there is always at least one admin; the daily summary's list is the same one the job uses).
 */

export type Role = 'admin' | 'member' | 'emergency_viewer';

export const ROLES: { key: Role; label: string; hint: string }[] = [
  {
    key: 'admin',
    label: 'Admin',
    hint: 'Sees and changes everything, and adds or removes users.',
  },
  {
    key: 'member',
    label: 'Member',
    hint: 'Sees and changes everything, but cannot manage users.',
  },
  {
    key: 'emergency_viewer',
    label: 'Family (handbook only)',
    hint: 'Opens only the family emergency guide, when emergency access allows.',
  },
];

export const isRole = (x: unknown): x is Role => ROLES.some((r) => r.key === x);
export const roleLabel = (r: Role) => ROLES.find((x) => x.key === r)?.label ?? r;

/** The roles that receive the daily summary (the daily job reads the same two). */
export const DIGEST_ROLES: Role[] = ['admin', 'member'];

export interface MemberRow {
  userId: string;
  /** null when the site cannot look addresses up (no service key) */
  email: string | null;
  role: Role;
  addedAt: string;
  lastSignIn: string | null;
  /** has never set a password or signed in */
  invited: boolean;
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** A typed address, trimmed and in lower case, or null when it is not an e-mail address. */
export function cleanEmail(s: unknown): string | null {
  const e = String(s ?? '')
    .trim()
    .toLowerCase();
  return EMAIL.test(e) ? e : null;
}

const ORDER: Record<Role, number> = { admin: 0, member: 1, emergency_viewer: 2 };

/** Admins first, then members, then the family login; by address within each. */
export function sortMembers(rows: MemberRow[]): MemberRow[] {
  return [...rows].sort(
    (a, b) => ORDER[a.role] - ORDER[b.role] || (a.email ?? '').localeCompare(b.email ?? ''),
  );
}

const admins = (rows: MemberRow[]) => rows.filter((r) => r.role === 'admin').length;

/** Why a role change is refused, or null when it may go ahead. */
export function roleChangeProblem(rows: MemberRow[], userId: string, role: Role): string | null {
  const t = rows.find((r) => r.userId === userId);
  if (!t) return 'That person is no longer in this household.';
  if (t.role === role) return `They are already ${roleLabel(role).toLowerCase()}.`;
  if (t.role === 'admin' && admins(rows) <= 1)
    return 'Not changed: the household needs at least one admin. Make someone else admin first.';
  return null;
}

/** Why removing someone is refused, or null when it may go ahead. You cannot remove yourself (another admin can). */
export function removeProblem(rows: MemberRow[], userId: string, me: string): string | null {
  const t = rows.find((r) => r.userId === userId);
  if (!t) return 'That person is no longer in this household.';
  if (userId === me) return 'You cannot remove yourself. Another admin can.';
  if (t.role === 'admin' && admins(rows) <= 1)
    return 'Not removed: the household needs at least one admin.';
  return null;
}

/** Why adding an address is refused (it already has access), or null. */
export function addProblem(rows: MemberRow[], email: string): string | null {
  const t = rows.find((r) => r.email && sameMailbox(r.email, email));
  return t
    ? `${email} already has access as ${roleLabel(t.role).toLowerCase()}. Change the role in the list instead.`
    : null;
}

export interface Recipients {
  /** everyone who signs in as admin or member: the summary always goes to them */
  members: { email: string; role: Role }[];
  /** the extra addresses from the e-mail settings; `alsoMember` when one already gets it as a user */
  extras: { email: string; alsoMember: boolean }[];
  /** how many different addresses the summary goes to */
  total: number;
  /** some users' addresses could not be looked up */
  unknown: number;
}

/** Who the daily summary goes to: the users who sign in as admin or member, plus the extra addresses. */
export function digestRecipients(rows: MemberRow[], extra: string[]): Recipients {
  const signIn = rows.filter((r) => DIGEST_ROLES.includes(r.role));
  const members = sortMembers(signIn)
    .filter((r): r is MemberRow & { email: string } => !!r.email)
    .map((r) => ({ email: r.email, role: r.role }));
  const mine = new Set(members.map((m) => m.email.toLowerCase()));
  const extras = [...new Set(extra.map((e) => e.trim().toLowerCase()).filter(Boolean))].map(
    (email) => ({ email, alsoMember: mine.has(email) }),
  );
  return {
    members,
    extras,
    total: new Set([...mine, ...extras.map((e) => e.email)]).size,
    unknown: signIn.length - members.length,
  };
}
