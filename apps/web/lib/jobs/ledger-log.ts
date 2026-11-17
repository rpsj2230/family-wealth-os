/**
 * A short-lived check, logged by the mail job: for every fund whose history does not match its unit count, the shape of the problem
 * (dates, sources, estimated bank sales, possible duplicates, the unit difference). No fund name, no person, no rupee amount: each fund
 * is named by the first characters of its record id. To be removed once the causes are confirmed.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { householdClient } from '@fwos/data';
import { loadInvestmentView } from '../investments';
import { loadPortfolio } from '../portfolio-data';

export async function logLedgerCheck(db: SupabaseClient, log: (l: string) => void): Promise<void> {
  const hh = await db.from('households').select('id');
  if (hh.error || hh.data?.length !== 1) return;
  const client = householdClient(db, hh.data[0]!.id as string);
  const loaded = await loadPortfolio(client as never);
  const view = await loadInvestmentView(client as never, loaded);
  const owners = [...new Set(view.groups.map((g) => g.ownerId))];
  for (const g of view.groups)
    for (const f of g.funds) {
      const v = f.ledger;
      if (v.status === 'complete') continue;
      const bySource = new Map<string, number>();
      for (const t of f.txns)
        bySource.set(t.source ?? '?', (bySource.get(t.source ?? '?') ?? 0) + 1);
      // where the unit count came from, and the last lines with their running units (no amounts)
      const pos = await db
        .from('mf_positions')
        .select('units_as_of, cas_as_of, cas_detail_from, cas_detail_to, provenance')
        .eq('asset_id', f.assetId)
        .limit(1);
      const p = (pos.data ?? [])[0] as Record<string, string | null> | undefined;
      const tail = [...f.txns]
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(-4)
        .map(
          (t) =>
            `${t.date} ${t.kind} ${t.units.toFixed(3)}${t.balance !== null && t.balance !== undefined ? ` bal ${Number(t.balance).toFixed(3)}` : ''} ${t.source ?? '?'}`,
        )
        .join(' | ');
      log(
        `ledger check: detail ${f.assetId.slice(0, 6)} count-as-of ${p?.units_as_of ?? '-'} cas-as-of ${p?.cas_as_of ?? '-'} detail ${p?.cas_detail_from ?? '-'}..${p?.cas_detail_to ?? '-'} by ${p?.provenance ?? '-'}; last: ${tail}`,
      );
      // the fund statements of the last days that changed this fund's units: when, from what to what
      const imps = await db
        .from('cas_imports')
        .select('source_ref, received_on, created_at, outcome, changes')
        .gte('created_at', new Date(Date.now() - 4 * 86_400_000).toISOString())
        .order('created_at');
      for (const imp of imps.data ?? []) {
        const items = (
          ((imp.changes as { items?: unknown[] } | null)?.items ?? []) as {
            assetId?: string | null;
            kind?: string;
            applied?: boolean;
            units?: { before: number | null; after: number } | null;
            lines?: { newCount?: number };
          }[]
        ).filter((i) => i.assetId === f.assetId);
        for (const i of items)
          log(
            `ledger check: import ${f.assetId.slice(0, 6)} at ${String(imp.created_at).slice(0, 16)} received ${String(imp.received_on)} ref ${String(imp.source_ref).slice(0, 12)}… ${String(imp.outcome)}: ${i.kind ?? '?'}${i.applied === false ? ' (not applied)' : ''} units ${i.units ? `${i.units.before ?? '-'}→${i.units.after}` : 'same'} new lines ${i.lines?.newCount ?? 0}`,
          );
      }
      log(
        `ledger check: p${owners.indexOf(g.ownerId) + 1} ${f.assetId.slice(0, 6)} ${v.status} diff ${v.positionDifference?.toFixed(3) ?? '-'} count ${v.positionUnitsAsOf ?? '-'} lines ${v.firstTxnOn ?? '-'}..${v.lastTxnOn ?? '-'} opening ${v.openingUnits?.toFixed(3) ?? '-'} sources ${[...bySource].map(([k, n]) => `${k}:${n}`).join(',')} bank-sales ${v.bankSales} near-dups ${v.nearDuplicates} exact-dups ${v.duplicates.length} breaks ${v.breaks.length}`,
      );
    }
}

/**
 * Also short-lived: for each IDFC FIRST account, whether its lines join up from one printed balance to the next (day by day), the
 * last day the bank printed a balance and how many lines came after it. Dates, counts and last four digits only.
 */
export async function logBankCheck(db: SupabaseClient, log: (l: string) => void): Promise<void> {
  const hh = await db.from('households').select('id');
  if (hh.error || hh.data?.length !== 1) return;
  const id = hh.data[0]!.id as string;
  const insts = await db.from('institutions').select('id, name').eq('household_id', id);
  const idfc = (insts.data ?? []).filter((i) => /idfc/i.test(String(i.name))).map((i) => i.id);
  if (idfc.length === 0) return;
  const accts = await db
    .from('assets')
    .select('id, identifier_last4, status')
    .eq('household_id', id)
    .eq('type', 'bank_account')
    .in('institution_id', idfc)
    .neq('status', 'merged');
  for (const a of accts.data ?? []) {
    const lines: { txn_on: string; amount: number; balance: number | null }[] = [];
    for (let from = 0; ; from += 1000) {
      const r = await db
        .from('statement_lines')
        .select('txn_on, amount, balance')
        .eq('household_id', id)
        .eq('asset_id', a.id)
        .order('txn_on')
        .range(from, from + 999);
      const page = (r.data ?? []).map((l) => ({
        txn_on: l.txn_on as string,
        amount: Number(l.amount),
        balance: l.balance === null ? null : Number(l.balance),
      }));
      lines.push(...page);
      if (page.length < 1000) break;
    }
    const sts = await db
      .from('bank_statements')
      .select('from_on, to_on, opening, closing, line_count, uploaded_at')
      .eq('household_id', id)
      .eq('asset_id', a.id)
      .gte('to_on', '2026-07-01');
    log(
      `ledger check: bank IDFC …${String(a.identifier_last4 ?? '?')} statements since Jul: ${
        (sts.data ?? [])
          .map(
            (x) =>
              `${String(x.from_on)}..${String(x.to_on)} ${x.opening !== null && x.closing !== null ? 'with balances' : 'no balances'} ${String(x.line_count)} lines saved ${String(x.uploaded_at).slice(0, 16)}`,
          )
          .join('; ') || 'none'
      }`,
    );
    if (lines.length === 0) continue;
    // each statement with both balances: do its opening and the lines on file come to its closing?
    for (const x of sts.data ?? []) {
      if (x.opening === null || x.closing === null) continue;
      const sum = lines
        .filter((l) => l.txn_on >= String(x.from_on) && l.txn_on <= String(x.to_on))
        .reduce((a, l) => a + l.amount, 0);
      log(
        `ledger check: bank IDFC …${String(a.identifier_last4 ?? '?')} period ${String(x.from_on)}..${String(x.to_on)} ${Math.abs(Number(x.opening) + sum - Number(x.closing)) < 0.01 ? 'adds up' : 'does not add up'}`,
      );
    }
    // day by day: the balance carried from the last printed one, plus the day's lines, should be one of the day's printed balances
    const days = new Map<string, { sum: number; printed: number[] }>();
    for (const l of lines) {
      const d = days.get(l.txn_on) ?? { sum: 0, printed: [] };
      d.sum += l.amount;
      if (l.balance !== null) d.printed.push(l.balance);
      days.set(l.txn_on, d);
    }
    let run: number | null = null;
    const breaks: string[] = [];
    let lastPrinted: string | null = null;
    for (const [day, d] of [...days].sort((x, y) => x[0].localeCompare(y[0]))) {
      const end: number | null = run === null ? null : run + d.sum;
      if (d.printed.length) {
        lastPrinted = day;
        const hit: number | undefined =
          end === null ? undefined : d.printed.find((b) => Math.abs(b - end) < 0.5);
        if (end !== null && hit === undefined) breaks.push(day);
        // carry the printed end of the day (the one that fits, else the largest-dated reading)
        run = hit ?? d.printed[d.printed.length - 1]!;
      } else if (run !== null) run = end;
    }
    const after = lastPrinted ? lines.filter((l) => l.txn_on > lastPrinted!).length : lines.length;
    const unprinted = lines.filter((l) => l.balance === null).length;
    log(
      `ledger check: bank IDFC …${String(a.identifier_last4 ?? '?')} (${String(a.status)}): ${lines.length} lines ${lines[0]!.txn_on}..${lines.at(-1)!.txn_on}, ${unprinted} without a balance, last printed balance ${lastPrinted ?? '-'}, ${after} lines after it, breaks ${breaks.length}${breaks.length ? ` (${breaks.slice(-8).join(' ')})` : ''}`,
    );
  }
}
