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
      log(
        `ledger check: p${owners.indexOf(g.ownerId) + 1} ${f.assetId.slice(0, 6)} ${v.status} diff ${v.positionDifference?.toFixed(3) ?? '-'} count ${v.positionUnitsAsOf ?? '-'} lines ${v.firstTxnOn ?? '-'}..${v.lastTxnOn ?? '-'} opening ${v.openingUnits?.toFixed(3) ?? '-'} sources ${[...bySource].map(([k, n]) => `${k}:${n}`).join(',')} bank-sales ${v.bankSales} near-dups ${v.nearDuplicates} exact-dups ${v.duplicates.length} breaks ${v.breaks.length}`,
      );
    }
}
