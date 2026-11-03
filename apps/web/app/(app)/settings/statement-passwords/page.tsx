import { loadContext } from '@/lib/data';
import { accountsOrder } from '@/lib/accounts-order';
import { statementPasswordGrid } from '@/lib/statement-password-grid';
import { BUILT_IN_STATEMENT_FORMATS, bankForDomain, effectiveStatementFormats } from '@fwos/ingest';
import { bankStatementRows, fundStatementRows, statementReport } from '@/lib/statement-report';
import { formatOfRow, loadStatementFormatRows } from '@fwos/data';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  clearFundPasswords,
  deleteStatementFormat,
  removeBankPassword,
  saveStatementFormat,
  testStatementFormat,
} from './actions';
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
  searchParams: Promise<{ owner?: string; bank?: string; layout?: string }>;
}) {
  const sp = await searchParams;
  const { supabase, householdId } = await loadContext();
  if (!householdId) return <p>Create your household on the dashboard first.</p>;
  const since = new Date(Date.now() - 183 * 86_400_000).toISOString().slice(0, 10);
  const [own, inst, held, saved, counts, mails, scans, formatRows, stmts, withLayout] =
    await Promise.all([
      supabase.from('owners').select('id, display_name, pan_last4').order('created_at'),
      supabase.from('institutions').select('id, name'),
      supabase
        .from('assets')
        .select('id, type, owner_id, institution_id, sort_order, status')
        .in('type', ['bank_account', 'fixed_deposit']),
      supabase.rpc('bank_statement_passwords', { p_household: householdId }),
      supabase.rpc('statement_password_counts', { p_household: householdId }),
      // every statement e-mail the inbox job logged (each reason starts "Bank statement"), and the fund statement scans
      supabase
        .from('inbox_messages')
        .select('id, received_on, from_domain, outcome, reason')
        .eq('household_id', householdId)
        .ilike('reason', 'Bank statement%')
        .gte('received_on', since)
        .order('received_on', { ascending: false })
        .limit(300),
      supabase
        .from('statement_scans')
        .select('finished_at, detail')
        .eq('household_id', householdId)
        .not('finished_at', 'is', null)
        .order('finished_at', { ascending: false })
        .limit(30),
      loadStatementFormatRows(supabase as unknown as SupabaseClient, householdId),
      supabase.from('bank_statements').select('asset_id, to_on'),
      // the statement e-mails that kept their layout (digits masked), to make a format from
      supabase
        .from('inbox_messages')
        .select('id')
        .eq('household_id', householdId)
        .not('layout_text', 'is', null)
        .gte('received_on', since)
        .limit(300),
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
  const owners = (own.data ?? []) as {
    id: string;
    display_name: string;
    pan_last4: string | null;
  }[];
  const extra = new Map(
    ((counts.data ?? []) as { owner_id: string; saved: number }[]).map((c) => [
      c.owner_id,
      c.saved,
    ]),
  );
  // everyone with a bank account, a saved password or a PAN (a fund statement is opened with the PAN)
  const people = owners
    .filter((o) => holders.has(o.id) || o.pan_last4 || extra.has(o.id))
    .map((o) => ({ id: o.id, name: o.display_name }));
  const fund = owners.map((o) => ({
    ownerId: o.id,
    panSaved: !!o.pan_last4,
    extra: extra.get(o.id) ?? 0,
  }));
  const layoutIds = new Set(((withLayout.data ?? []) as { id: string }[]).map((r) => r.id));
  const report = statementReport([
    ...bankStatementRows(
      (
        (mails.data ?? []) as {
          id: string;
          received_on: string;
          from_domain: string | null;
          outcome: string;
          reason: string | null;
        }[]
      ).map((m) => ({
        layoutId: layoutIds.has(m.id) ? m.id : null,
        receivedOn: m.received_on,
        bank: bankForDomain(m.from_domain ?? '') ?? m.from_domain ?? 'Unknown sender',
        outcome: m.outcome,
        reason: m.reason,
      })),
    ),
    ...fundStatementRows(
      ((scans.data ?? []) as { detail: unknown }[]).map((s) => ({
        items: (Array.isArray(s.detail) ? s.detail : []) as {
          date: string;
          registrar: string;
          person: string | null;
          outcome: string;
          text: string;
        }[],
      })),
    ).filter((r) => r.date >= since),
  ]);
  const pick = (v: string | undefined) => (v && (UUID.test(v) || v === 'fund') ? v : undefined);
  // the banks you hold, with the last day their statements on file cover
  const instOf = new Map(assets.map((a) => [a.id, a.institution_id]));
  const coverTo = new Map<string, string>();
  for (const st of (stmts.data ?? []) as { asset_id: string; to_on: string }[]) {
    const i = instOf.get(st.asset_id);
    if (i && (!coverTo.has(i) || st.to_on > coverTo.get(i)!)) coverTo.set(i, st.to_on);
  }
  const formatBanks = banks.map((b) => ({ name: b.name, statementsTo: coverTo.get(b.id) ?? null }));
  // a new format started from a statement that could not be read: its bank and its layout, digits masked
  let newFormat: { bank: string; sample: string } | null = null;
  if (sp.layout && UUID.test(sp.layout)) {
    const { data } = await supabase
      .from('inbox_messages')
      .select('from_domain, layout_text')
      .eq('id', sp.layout)
      .maybeSingle();
    const row = data as { from_domain: string | null; layout_text: string | null } | null;
    if (row?.layout_text)
      newFormat = {
        bank: bankForDomain(row.from_domain ?? '') ?? row.from_domain ?? '',
        sample: row.layout_text,
      };
  }
  return (
    <StatementPasswordsView
      people={people}
      banks={banks}
      grid={statementPasswordGrid(banks, people, accounts, savedRows)}
      owner={pick(sp.owner)}
      bank={pick(sp.bank)}
      base="/settings"
      fund={fund}
      report={report}
      remove={removeBankPassword}
      clearFund={clearFundPasswords}
      formats={effectiveStatementFormats(BUILT_IN_STATEMENT_FORMATS, formatRows.map(formatOfRow))}
      formatBanks={formatBanks}
      newFormat={newFormat}
      saveFormat={saveStatementFormat}
      testFormat={testStatementFormat}
      deleteFormat={deleteStatementFormat}
    />
  );
}
