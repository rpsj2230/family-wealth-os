/**
 * The mailbox an address reaches. Gmail ignores dots and anything after "+" in the name, and googlemail.com is gmail.com, so
 * some.one+bank@gmail.com and someone@gmail.com are one inbox; Supabase compares addresses letter for letter and treats them as two.
 * Logins are matched on this key so either spelling finds the same login. Other providers are compared as typed (lower case).
 */
export function mailboxKey(email: string): string {
  const e = email.trim().toLowerCase();
  const at = e.lastIndexOf('@');
  if (at < 1) return e;
  const name = e.slice(0, at);
  const domain = e.slice(at + 1);
  if (domain !== 'gmail.com' && domain !== 'googlemail.com') return e;
  return `${name.split('+')[0]!.replace(/\./g, '')}@gmail.com`;
}

export const sameMailbox = (a: string, b: string) => mailboxKey(a) === mailboxKey(b);
