import { buildBankBlocks, latestObservations, pushTo } from '@fwos/core';
import { loadSettings, type LoadedPortfolio } from '@fwos/data';
import type { SyncApp, SyncConfig } from '@fwos/ingest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { foreignLines } from './accounts-summary';
import { loanLines } from './others-summary';
import {
  buildSyncAssets,
  mergedFundAssets,
  otherHoldings,
  type MergedFundRow,
} from './sheet-sync-assets';

/**
 * The accounts and figures the sync writes, and how the sheet is laid out (from Settings), from the portfolio as loaded and a client
 * that reads one household: the signed-in member's own (the pages, sheet-sync-data.ts) or a service-role client scoped with
 * householdClient (the GitHub job, workers/src/sheet-sync.ts), so both write the same figures.
 */
export async function buildSyncApp(
  supabase: SupabaseClient,
  loaded: LoadedPortfolio,
): Promise<{ app: SyncApp; config: SyncConfig }> {
  const db = supabase;
  const [inst, pos, recv, pays, owners, settings, merged, goalRows, allocRows] = await Promise.all([
    supabase.from('institutions').select('id, name'),
    supabase.from('mf_positions').select('asset_id, fund_name, invested, started_on, sip_stopped'),
    supabase.from('receivables').select('asset_id, counterparty, lent, lent_on, expected_on'),
    supabase.from('receivable_payments').select('asset_id, amount, paid_on'),
    supabase.from('owners').select('id, display_name').order('created_at'),
    loadSettings(db),
    // fund records joined into another (the same holding entered twice): their sheet lines are duplicates
    supabase
      .from('assets')
      .select('id, owner_id, label, nickname, sort_order')
      .eq('type', 'mutual_fund')
      .eq('status', 'merged'),
    // what each fund is set aside for (Goals): the sheet's goal column
    supabase.from('goals').select('id, name'),
    supabase.from('goal_allocations').select('goal_id, asset_id, method, value'),
  ]);
  const goalName = new Map((goalRows.data ?? []).map((g) => [g.id as string, g.name as string]));
  type Alloc = { goal_id: string; asset_id: string; value: number | string };
  const byFund = new Map<string, Alloc[]>();
  for (const x of (allocRows.data ?? []) as Alloc[])
    if (goalName.has(x.goal_id)) pushTo(byFund, x.asset_id, x);
  const goalsOf = new Map<string, string[]>();
  // the largest share first (a percentage or an amount, as set), then by name
  for (const [assetId, list] of byFund)
    goalsOf.set(
      assetId,
      [...list]
        .sort(
          (x, y) =>
            Number(y.value) - Number(x.value) ||
            goalName.get(x.goal_id)!.localeCompare(goalName.get(y.goal_id)!),
        )
        .map((x) => goalName.get(x.goal_id)!),
    );
  const { today, assetRows, obsRows, fdRows, ownerName, portfolio, marketDates } = loaded;
  const institutionName = Object.fromEntries(
    (inst.data ?? []).map((i) => [i.id as string, i.name as string]),
  );
  const blocks = buildBankBlocks({
    assets: assetRows,
    observations: obsRows,
    fds: fdRows,
    portfolio,
    institutionNames: institutionName,
    today,
    hideMaturedAfterDays: loaded.hideMaturedAfterDays,
  });
  const valueOf = new Map(
    portfolio.valued.map((v) => [v.assetId, v.estimate?.estimatedAmount ?? null]),
  );
  const ownerOf = new Map(assetRows.map((a) => [a.id, a.owner_id]));
  const gifted = new Set(assetRows.filter((a) => a.status === 'gifted').map((a) => a.id));
  const loans = loanLines(
    (recv.data ?? []).map((r) => ({
      assetId: r.asset_id as string,
      counterparty: r.counterparty as string,
      ownerId: ownerOf.get(r.asset_id as string) ?? null,
      gift: gifted.has(r.asset_id as string),
      lent: Number(r.lent),
      lentOn: (r.lent_on as string | null) ?? null,
      expectedOn: (r.expected_on as string | null) ?? null,
      repayments: (pays.data ?? [])
        .filter((p) => p.asset_id === r.asset_id)
        .map((p) => ({ amount: Number(p.amount), on: p.paid_on as string })),
    })),
    today.toISOString().slice(0, 10),
  );
  const names = (owners.data ?? []).map((o) => o.display_name as string);
  return {
    app: {
      assets: [
        ...buildSyncAssets({
          assets: assetRows,
          blocks,
          fundValue: valueOf,
          positions: (pos.data ?? []).map((p) => ({
            asset_id: p.asset_id as string,
            fund_name: (p.fund_name as string | null) ?? null,
            invested: p.invested === null ? null : Number(p.invested),
            started_on: (p.started_on as string | null) ?? null,
            sip_stopped: !!p.sip_stopped,
          })),
          goalsOf,
          loans,
          foreign: foreignLines(assetRows, obsRows, valueOf, marketDates.fx),
          ownerName,
          institutionName,
        }),
        ...mergedFundAssets((merged.data ?? []) as MergedFundRow[], ownerName),
      ],
      owners: names.length > 0 ? names : [...ownerName.values()],
      defaultOwner: names[0] ?? [...ownerName.values()][0] ?? '',
      // property, pension, shares and other holdings: the app's block at the bottom of the tab
      others: otherHoldings({
        assets: assetRows,
        valueOf,
        latest: new Map(
          [...latestObservations(obsRows)].map(([id, o]) => [
            id,
            { amount: Number(o.amount), asOf: o.as_of },
          ]),
        ),
        ownerName,
        propertyLeftOut: !settings.config.capital.countProperty,
      }),
    },
    config: settings.config.sheetSync,
  };
}
