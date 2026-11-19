import {
  DEFAULT_INFLATION,
  returnFor,
  summariseGoals,
  type FundReturnsByAsset,
  type FundTrack,
  type CategoryKey,
  type GoalSummary,
} from '@fwos/core';
import { goalSpareOf, loadSettings, type LoadedPortfolio } from '@fwos/data';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Ctx } from './data';

// the arithmetic lives in core (goal-summary.ts), shared with the daily summary
export { DEFAULT_INFLATION, returnFor };
export type { GoalSummary };

/** Each goal with what is earmarked for it and whether it is on track, the same arithmetic as the Goals page. */
export async function loadGoalSummaries(
  supabase: Ctx['supabase'],
  l: LoadedPortfolio,
  /** each fund's own return so far (from the Investments view), for "your funds so far" */
  fundReturns?: FundReturnsByAsset,
): Promise<GoalSummary[]> {
  const [goals, allocs, sips, settings] = await Promise.all([
    supabase
      .from('goals')
      .select('id, name, kind, target_amount, target_date, inflation_rate')
      .order('name'),
    supabase.from('goal_allocations').select('goal_id, asset_id, method, value'),
    supabase.from('mf_positions').select('asset_id, sip_monthly, sip_stopped'),
    loadSettings(supabase as unknown as SupabaseClient),
  ]);
  return summariseGoals({
    goals: (goals.data ?? []).map((g) => ({
      id: g.id as string,
      name: g.name as string,
      kind: g.kind as string,
      targetAmount: g.target_amount ? Number(g.target_amount) : null,
      targetDate: (g.target_date as string | null) ?? null,
      inflationRate:
        g.inflation_rate !== null && g.inflation_rate !== undefined
          ? Number(g.inflation_rate)
          : null,
    })),
    allocations: (allocs.data ?? []).map((a) => ({
      goalId: a.goal_id as string,
      assetId: a.asset_id as string,
      method: a.method as 'percent' | 'amount',
      value: Number(a.value),
    })),
    values: new Map(l.portfolio.valued.map((v) => [v.assetId, v.estimate?.estimatedAmount ?? 0])),
    sips: new Map(
      (sips.data ?? []).map((s) => [
        s.asset_id as string,
        s.sip_stopped ? 0 : Number(s.sip_monthly ?? 0),
      ]),
    ),
    sipSplits: settings.config.goalSips,
    assumptions: settings.config.goals,
    // the tax rules of each goal's year and the exit load, taken off on the date
    costs: { rules: settings.rules, exitLoadPct: settings.config.harvest.exitLoadPct },
    names: new Map(l.assetRows.map((a) => [a.id, a.nickname])),
    history: settings.config.goalHistory,
    payouts: settings.config.goalPayouts,
    // deposits maturing soon and fund money no goal has claimed, suggested for goals that are behind
    spare: goalSpareOf(l.assetRows, l.fdRows),
    ...(fundReturns ? { fundReturns } : {}),
    today: l.today.toISOString().slice(0, 10),
  });
}

/** Each fund's own return so far, its start and its scheme's record and swing, by asset, from the Investments view. */
export function fundReturnsOf(view: {
  groups: {
    funds: {
      assetId: string;
      xirr: number | null;
      startedOn: string | null;
      track?: Pick<FundTrack, 'record' | 'vol' | 'monthly'>;
      category?: { key: CategoryKey };
      invested?: number;
      value?: number;
    }[];
  }[];
}): FundReturnsByAsset {
  return new Map(
    view.groups.flatMap((g) =>
      g.funds.map(
        (f) =>
          [
            f.assetId,
            {
              xirr: f.xirr,
              startedOn: f.startedOn,
              record: f.track?.record ?? null,
              vol: f.track?.vol ?? null,
              monthly: f.track?.monthly ?? null,
              category: f.category?.key ?? null,
              // what the units cost against their worth today, for the tax on the gain
              costRatio:
                f.invested !== undefined && f.value !== undefined && f.value > 0
                  ? f.invested / f.value
                  : null,
            },
          ] as const,
      ),
    ),
  );
}
