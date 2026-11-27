import type { SupabaseClient } from '@supabase/supabase-js';
import { loadContext } from '@/lib/data';
import { loadMembers } from '@/lib/members-data';
import { addUser, changeRole, removeUser, resendLink } from './actions';
import { UsersView } from './UsersView';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Users and admins' };

export default async function UsersPage() {
  const { supabase, householdId, role, userId } = await loadContext();
  if (!householdId) return <p>Create your household on the dashboard first.</p>;
  const { rows, emailsKnown } = await loadMembers(
    supabase as unknown as SupabaseClient,
    householdId,
  );
  return (
    <UsersView
      rows={rows}
      me={userId}
      isAdmin={role === 'admin'}
      emailsKnown={emailsKnown}
      actions={{ addUser, changeRole, removeUser, resendLink }}
    />
  );
}
