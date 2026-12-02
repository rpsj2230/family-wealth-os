import Link from '@/components/Link';
import { bankDisplayName, bankNamesMatch } from '@fwos/ingest';
import { BUILT_IN_TEMPLATES, effectiveTemplates } from '@fwos/ingest/src/alert-template';
import { loadTemplateRows, templateOfRow } from '@fwos/data';
import type { SupabaseClient } from '@supabase/supabase-js';
import { PageHead } from '@/components/PageHead';
import { loadContext } from '@/lib/data';
import { accountsOrder } from '@/lib/accounts-order';
import { AlertFormats, type FormatItem } from './AlertFormats';
import '../settings.css';
import './alert-formats.css';

export const dynamic = 'force-dynamic';

/**
 * Bank alert formats: every format the inbox reads bank e-mails with, by bank. Each can be changed (your copy takes the built-in's
 * place and can be put back), switched off, or tested against a pasted e-mail; formats for other banks can be added.
 */
export default async function AlertFormatsPage() {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return <p>Create your household on the dashboard first.</p>;
  const db = supabase as unknown as SupabaseClient;
  const [rows, inst, held] = await Promise.all([
    loadTemplateRows(db, householdId),
    supabase.from('institutions').select('id, name').order('name'),
    supabase
      .from('assets')
      .select('id, type, institution_id, sort_order, status')
      .in('type', ['bank_account', 'fixed_deposit']),
  ]);
  const yours = rows.map(templateOfRow);
  const inForce = effectiveTemplates(BUILT_IN_TEMPLATES, yours);
  const rowOf = new Map(rows.map((r) => [r.id, r]));
  const items: FormatItem[] = inForce.map((t) => {
    const builtIn = t.builtIn ? t : (BUILT_IN_TEMPLATES.find((b) => b.id === t.replaces) ?? null);
    return {
      t,
      builtIn,
      rowId: rowOf.has(t.id) ? t.id : null,
      bankLabel: bankDisplayName(builtIn?.bank ?? t.bank),
    };
  });
  // the banks you hold, in the order of the Accounts page (a bank only with accounts or deposits closed long ago is still listed)
  const instName = new Map(
    ((inst.data ?? []) as { id: string; name: string }[]).map((i) => [i.id, i.name]),
  );
  const heldRows = (held.data ?? []) as {
    id: string;
    type: string;
    institution_id: string | null;
    sort_order: number | null;
    status: string;
  }[];
  const { bankOrder } = accountsOrder(heldRows, (id) => instName.get(id));
  const yourBanks = Object.keys(bankOrder).sort((a, b) => bankOrder[a]! - bankOrder[b]!);
  // each format under your bank of that name, else under the bank it is written for
  const groupOf = (i: FormatItem) =>
    yourBanks.find((b) => bankNamesMatch(b, i.t.bank) || bankNamesMatch(b, i.bankLabel)) ??
    i.bankLabel;
  const grouped = items.map((i) => ({ ...i, group: groupOf(i) }));
  const otherBanks = [...new Set(grouped.map((i) => i.group))]
    .filter((b) => !yourBanks.includes(b))
    .sort();
  const banks = [
    ...new Set([
      ...((inst.data ?? []) as { name: string }[]).map((i) => i.name),
      ...BUILT_IN_TEMPLATES.map((b) => bankDisplayName(b.bank)),
    ]),
  ].sort();
  const changed = rows.length;
  const unchecked = inForce.filter((t) => t.unverified && t.builtIn).length;

  return (
    <>
      <PageHead
        title="Bank alert formats"
        subtitle="The formats the inbox reads your bank e-mails with: balances, and deposits paid back. Change one when a bank changes its wording, or add one for another bank."
        pills={[
          { label: `${inForce.length} formats`, tone: 'info' },
          ...(changed
            ? [{ label: `${changed} changed or added by you`, tone: 'ok' as const }]
            : []),
          ...(unchecked
            ? [{ label: `${unchecked} not checked against a real e-mail`, tone: 'warn' as const }]
            : []),
        ]}
        actions={
          <Link className="btn" href="/settings?tab=connections">
            Back to Connections
          </Link>
        }
      />
      <AlertFormats
        items={grouped}
        banks={banks}
        rows={[
          ...yourBanks.map((b) => ({ bank: b, yours: true })),
          ...otherBanks.map((b) => ({ bank: b, yours: false })),
        ]}
      />
    </>
  );
}
