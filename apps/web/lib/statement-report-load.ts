/**
 * Loads the statements report (Bank emails > Statements): every bank statement the inbox job logged in the last six months (each
 * reason starts "Bank statement") and every fund statement the statement scan found, with what happened to each.
 */
import { bankForDomain } from '@fwos/ingest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  bankStatementRows,
  fundStatementRows,
  statementReport,
  type StatementReportRow,
} from './statement-report';

export async function loadStatementReport(
  supabase: SupabaseClient,
  householdId: string,
  days = 183,
): Promise<{ problems: StatementReportRow[]; read: StatementReportRow[]; since: string }> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const [mails, scans, withLayout] = await Promise.all([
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
    // the statement e-mails that kept their layout (digits masked), to make a format from
    supabase
      .from('inbox_messages')
      .select('id')
      .eq('household_id', householdId)
      .not('layout_text', 'is', null)
      .gte('received_on', since)
      .limit(300),
  ]);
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
  return { ...report, since };
}
