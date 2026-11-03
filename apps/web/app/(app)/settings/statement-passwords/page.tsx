import { loadContext } from '@/lib/data';
import { accountsOrder } from '@/lib/accounts-order';
import { statementPasswordGrid } from '@/lib/statement-password-grid';
import { removeBankPassword } from './actions';
import { StatementPasswordsView } from './View';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f-]{36}$/;

/**
 * Settings > Statement passwords: the password each bank gives each person's e-mailed statement, one per bank per person, so the
 * mailbox scan opens every statement by itself. A grid shows at a glance which are saved and which are missing; passwords are
 * write-only and never shown.
 */
export default async function StatementPasswordsPage({
  searchParams,
}: {
  searchParams: Promise<{ owner?: string; bank?: string }>;
}) {
  const sp = await searchParams;
  const { supabase, householdId } = await loadContext();
  if (!householdId) return <p>Create your household on the dashboard first.</p>;
  const [own, inst, held, saved] = await Promise.all([
    supabase.from('owners').select('id, display_name').order('created_at'),
    supabase.from('institutions').select('id, name'),
    supabase
      .from('assets')
      .select('id, type, owner_id, institution_id, sort_order, status')
      .in('type', ['bank_account', 'fixed_deposit']),
    supabase.rpc('bank_statement_passwords', { p_household: householdId }),
  ]);
  const instName = new Map(
    ((inst.data ?? []) as { id: string; name: string }[]).map((i) => [i.id, i.name]),
  );
  const assets = (
    (held.data ?? []) as {
      id: string;
      type: string;
      owner_id: string | null;
      institution_id: string | null;
      sort_order: number | null;
      status: string;
    }[]
  ).filter((a) => a.status !== 'merged');
  const accounts = assets
    .filter((a) => a.type === 'bank_account' && a.institution_id && a.owner_id)
    .map((a) => ({ ownerId: a.owner_id!, institutionId: a.institution_id! }));
  const savedRows = (
    (saved.data ?? []) as {
      owner_id: string;
      institution_id: string;
      saved_on: string;
    }[]
  ).map((s) => ({ ownerId: s.owner_id, institutionId: s.institution_id, savedOn: s.saved_on }));
  // the banks where someone holds a savings account (or a password is saved), in the Accounts page order
  const { bankOrder } = accountsOrder(assets, (id) => instName.get(id));
  const bankIds = [
    ...new Set([...accounts.map((a) => a.institutionId), ...savedRows.map((s) => s.institutionId)]),
  ].filter((id) => instName.has(id));
  const banks = bankIds
    .map((id) => ({ id, name: instName.get(id)! }))
    .sort(
      (a, b) =>
        (bankOrder[a.name] ?? Infinity) - (bankOrder[b.name] ?? Infinity) ||
        a.name.localeCompare(b.name),
    );
  const holders = new Set([...accounts.map((a) => a.ownerId), ...savedRows.map((s) => s.ownerId)]);
  const people = ((own.data ?? []) as { id: string; display_name: string }[])
    .filter((o) => holders.has(o.id))
    .map((o) => ({ id: o.id, name: o.display_name }));
  const pick = (v: string | undefined) => (v && UUID.test(v) ? v : undefined);
  return (
    <StatementPasswordsView
      people={people}
      banks={banks}
      grid={statementPasswordGrid(banks, people, accounts, savedRows)}
      owner={pick(sp.owner)}
      bank={pick(sp.bank)}
      base="/settings"
      remove={removeBankPassword}
    />
  );
}
