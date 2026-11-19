import { goalShareOf, isCounted, sipToGoal, splitBudget, summariseGoals } from '@fwos/core';
import { goalSpareOf, loadSettings } from '@fwos/data';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadContext } from '@/lib/data';
import { DEFAULT_INFLATION, distinctNames, fundHoldersOf, fundReturnsOf } from '@/lib/goals-view';
import { loadInvestmentView } from '@/lib/investments';
import { loadPortfolio } from '@/lib/portfolio-data';
import {
  createGoal,
  deleteGoal,
  removeAllocation,
  saveGoalBudget,
  setAllocation,
  updateGoal,
} from './actions';
import { GoalsView, parseGoalTab, type FreeHolding, type SipCheck } from './GoalsView';
import type { GoalModel } from './Parts';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Goals' };

export default async function GoalsPage({
  searchParams,
}: {
  searchParams: Promise<{ e?: string; tab?: string }>;
}) {
  const { e, tab } = await searchParams;
  const { supabase, householdId } = await loadContext();
  if (!householdId) return <p>Create your household on the dashboard first.</p>;
  const loading = loadPortfolio(supabase);
  const [{ today, portfolio, assetRows, fdRows }, goals, allocs, sips, settings, inv] =
    await Promise.all([
      loading,
      supabase
        .from('goals')
        .select('id, name, kind, target_amount, target_date, inflation_rate')
        .order('name'),
      supabase.from('goal_allocations').select('goal_id, asset_id, method, value'),
      supabase.from('mf_positions').select('asset_id, sip_monthly, sip_stopped'),
      loadSettings(supabase as unknown as SupabaseClient),
      // each fund's own return so far (XIRR) and its scheme's record and swing, the same as on Investments
      loading.then((l) => loadInvestmentView(supabase, l)),
    ]);
  const splits = settings.config.goalSips;
  // Settings → Goal assumptions: the market anchor by horizon, the yearly SIP raise and how far each fund's evidence is trusted
  const assume = settings.config.goals;
  // a deposit past its date is worth nothing to a goal: its money is in the account or deposit it went to
  const value = new Map(
    portfolio.valued.map((v) => [
      v.assetId,
      v.type === 'fixed_deposit' && !isCounted(v) ? 0 : (v.estimate?.estimatedAmount ?? 0),
    ]),
  );
  const statusOf = new Map(portfolio.valued.map((v) => [v.assetId, v.status]));
  const nick = new Map(assetRows.map((a) => [a.id, a.nickname]));
  const sip = new Map(
    (sips.data ?? []).map((s) => [
      s.asset_id as string,
      s.sip_stopped ? 0 : Number(s.sip_monthly ?? 0),
    ]),
  );
  const todayIso = today.toISOString().slice(0, 10);

  const allocations = (allocs.data ?? []).map((a) => ({
    goalId: a.goal_id as string,
    assetId: a.asset_id as string,
    method: a.method as 'percent' | 'amount',
    value: Number(a.value),
  }));
  // every goal's share of each holding, cut in proportion where a holding's goals claim more than it is now worth (core goalShareOf)
  const shareOf = goalShareOf(allocations, value);
  // the same arithmetic as Home and the daily summary (core summariseGoals): the expected return built from each fund's track
  // record, the person's own return and the market anchor, the projection, what it takes and the chance of hitting it
  const summaries = summariseGoals({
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
    allocations,
    values: value,
    sips: sip,
    sipSplits: splits,
    assumptions: assume,
    fundReturns: fundReturnsOf(inv),
    costs: { rules: settings.rules, exitLoadPct: settings.config.harvest.exitLoadPct },
    names: nick,
    history: settings.config.goalHistory,
    payouts: settings.config.goalPayouts,
    spare: goalSpareOf(assetRows, fdRows),
    today: todayIso,
  });
  const rowOf = new Map((goals.data ?? []).map((g) => [g.id as string, g]));
  const holders = fundHoldersOf(inv);
  const models: GoalModel[] = summaries.map((s) => {
    const g = rowOf.get(s.id)!;
    // the same fund held twice (each person, or two folios) is named with its holder, so the rows can be told apart
    const funds = distinctNames(
      allocations
        .filter((a) => a.goalId === s.id)
        .map((a) => ({
          assetId: a.assetId,
          name: nick.get(a.assetId) ?? 'Holding',
          pct: a.method === 'percent' ? a.value : null,
          share: shareOf(a),
        })),
      holders,
    );
    const years = s.targetDate
      ? (Date.parse(s.targetDate) - Date.parse(todayIso)) / (365.25 * 86_400_000)
      : 0;
    const defaultInfl = DEFAULT_INFLATION[s.kind] ?? 0.055;
    const plan = s.plan!;
    return {
      id: s.id,
      name: s.name,
      kind: s.kind,
      targetToday: s.targetToday ?? null,
      targetDate: s.targetDate,
      inflationPct:
        g.inflation_rate !== null && g.inflation_rate !== undefined
          ? String(+(Number(g.inflation_rate) * 100).toFixed(2))
          : '',
      defaultInflationPct: (defaultInfl * 100).toFixed(1),
      yearsLeft: s.targetDate ? years : null,
      returnPct: (plan.annualReturn * 100).toFixed(1),
      stepUpPct: assume.sipStepUp > 0 ? +(assume.sipStepUp * 100).toFixed(1) : 0,
      inflation: plan.inflation,
      allocated: s.allocated,
      monthly: s.monthly,
      funds,
      proj: s.proj,
      pace: s.pace!,
      whatIf: s.whatIf ?? null,
      own: s.own ?? null,
      forecast: s.forecast ?? null,
      chance: s.chance ?? null,
      chanceNear: s.chanceNear ?? null,
      nearShare: assume.nearShare,
      verdict: s.verdict ?? null,
      ifAtFlag: s.ifAtFlag ?? null,
      forecastShort: assume.returnShort,
      suitability: s.suitability ?? [],
      glide: s.glide ?? null,
      path: s.path ?? [],
      glideYears: assume.glideOn ? assume.glideYears : 0,
      glideEndShare: assume.glideEndShare,
      plan: s.plan ?? null,
      vol: s.forecast?.vol ?? null,
      spread: assume.scenarioSpread,
      history: s.history ?? [],
      trend: s.trend ?? null,
      ideas: s.ideas ?? [],
      sim: s.sim ?? null,
      simInput: s.simInput ?? null,
      payoutYears: settings.config.goalPayouts[s.id] ?? 1,
    };
  });

  // every running SIP against the part of it that flows to a goal, so SIP money that serves no goal is named
  const toGoalBy = new Map<string, number>();
  for (const a of allocs.data ?? [])
    toGoalBy.set(
      a.asset_id as string,
      (toGoalBy.get(a.asset_id as string) ?? 0) +
        sipToGoal(
          {
            goalId: a.goal_id as string,
            assetId: a.asset_id as string,
            method: a.method as 'percent' | 'amount',
            value: Number(a.value),
          },
          sip.get(a.asset_id as string) ?? 0,
          splits,
        ),
    );
  const live = [...sip].filter(
    ([id, m]) => m > 0 && ['active', 'stopped'].includes(statusOf.get(id) ?? 'active'),
  );
  const sipCheck: SipCheck = {
    total: live.reduce((t, [, m]) => t + m, 0),
    toGoals: live.reduce((t, [id, m]) => t + Math.min(m, toGoalBy.get(id) ?? 0), 0),
    untagged: live
      .map(([id, m]) => ({
        assetId: id,
        name: nick.get(id) ?? 'Fund',
        monthly: m - Math.min(m, toGoalBy.get(id) ?? 0),
      }))
      .filter((u) => u.monthly >= 1)
      .sort((a, b) => b.monthly - a.monthly),
  };

  const usedBy = new Map<string, number>();
  for (const a of allocs.data ?? [])
    if (a.method === 'percent')
      usedBy.set(a.asset_id as string, (usedBy.get(a.asset_id as string) ?? 0) + Number(a.value));
  const choices: FreeHolding[] = assetRows
    .filter(
      (a) =>
        ['mutual_fund', 'fixed_deposit', 'bank_account', 'stock'].includes(a.type) &&
        ['active', 'stopped'].includes(statusOf.get(a.id) ?? a.status),
    )
    .sort((a, b) => a.nickname.localeCompare(b.nickname))
    .map((a) => {
      const v = value.get(a.id) ?? 0;
      const freePct = Math.max(0, 100 - Math.min(100, usedBy.get(a.id) ?? 0));
      return {
        id: a.id,
        name: a.nickname,
        value: v,
        freePct: Math.round(freePct * 100) / 100,
        freeValue: (v * freePct) / 100,
      };
    });

  return (
    <GoalsView
      goals={models}
      choices={choices}
      tab={parseGoalTab(tab)}
      base="/goals"
      error={e}
      sipCheck={sipCheck}
      budget={{
        // until a budget is saved, today's SIPs to the goals are the budget
        split: splitBudget(
          settings.config.goalBudget > 0
            ? settings.config.goalBudget
            : Math.round(sipCheck.toGoals),
          summaries
            .filter((s) => s.plan)
            .map((s) => ({
              id: s.id,
              name: s.name,
              priority: settings.config.goalPriority[s.id] ?? 'important',
              plan: s.plan!,
              vol: s.forecast?.vol ?? null,
              sim: s.simInput ?? null,
            })),
          assume.scenarioSpread,
        ),
        saved: settings.config.goalBudget > 0,
        priorities: settings.config.goalPriority,
        save: saveGoalBudget,
      }}
      addGoal={createGoal}
      setAllocation={setAllocation}
      actions={{ update: updateGoal, remove: deleteGoal, removeAllocation, setAllocation }}
    />
  );
}
