import Link from 'next/link';
import { bankDisplayName } from '@fwos/ingest';
import { BUILT_IN_TEMPLATES, effectiveTemplates } from '@fwos/ingest/src/alert-template';
import { loadTemplateRows, templateOfRow } from '@fwos/data';
import type { SupabaseClient } from '@supabase/supabase-js';
import { PageHead } from '@/components/PageHead';
import { loadContext } from '@/lib/data';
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
  const [rows, inst] = await Promise.all([
    loadTemplateRows(db, householdId),
    supabase.from('institutions').select('name').order('name'),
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
      <AlertFormats items={items} banks={banks} />
    </>
  );
}
