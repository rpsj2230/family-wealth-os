import {
  goalFundsReturn,
  goalPace,
  goalShareOf,
  goalWhatIf,
  isCounted,
  projectGoal,
  sipToGoal,
} from '@fwos/core';
import { loadSettings } from '@fwos/data';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadContext } from '@/lib/data';
import { DEFAULT_INFLATION, returnFor } from '@/lib/goals-view';
import { loadInvestmentView } from '@/lib/investments';
import { loadPortfolio } from '@/lib/portfolio-data';
import { createGoal, deleteGoal, removeAllocation, setAllocation, updateGoal } from './actions';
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
  const [{ today, portfolio, assetRows }, goals, allocs, sips, settings, inv] = await Promise.all([
    loading,
    supabase
      .from('goals')
      .select('id, name, kind, target_amount, target_date, inflation_rate')
      .order('name'),
    supabase.from('goal_allocations').select('goal_id, asset_id, method, value'),
    supabase.from('mf_positions').select('asset_id, sip_monthly, sip_stopped'),
    loadSettings(supabase as unknown as SupabaseClient),
    // each fund's own return so far (XIRR), the same as on Investments
    loading.then((l) => loadInvestmentView(supabase, l)),
  ]);
  const fundOf = new Map(inv.groups.flatMap((g) => g.funds).map((f) => [f.assetId, f]));
  const splits = settings.config.goalSips;
  // Settings → Goal assumptions: the return expected by how far away a goal is, and a yearly SIP raise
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

  // every goal's share of each holding, cut in proportion where a holding's goals claim more than it is now worth (core goalShareOf)
  const shareOf = goalShareOf(
    (allocs.data ?? []).map((a) => ({
      goalId: a.goal_id as string,
      assetId: a.asset_id as string,
      method: a.method as 'percent' | 'amount',
      value: Number(a.value),
    })),
    value,
  );
  const models: GoalModel[] = (goals.data ?? []).map((g) => {
    const mine = (allocs.data ?? []).filter((a) => a.goal_id === g.id);
    let allocated = 0;
    let monthly = 0;
    const funds = mine.map((a) => {
      const share = shareOf({
        goalId: g.id as string,
        assetId: a.asset_id as string,
        method: a.method as 'percent' | 'amount',
        value: Number(a.value),
      });
      allocated += share;
      monthly += sipToGoal(
        {
          goalId: g.id as string,
          assetId: a.asset_id as string,
          method: a.method as 'percent' | 'amount',
          value: Number(a.value),
        },
        sip.get(a.asset_id as string) ?? 0,
        splits,
      );
      return {
        assetId: a.asset_id as string,
        name: nick.get(a.asset_id as string) ?? 'Holding',
        pct: a.method === 'percent' ? Number(a.value) : null,
        share,
      };
    });
    const target = g.target_amount ? Number(g.target_amount) : null;
    const years = g.target_date
      ? (Date.parse(g.target_date as string) - Date.parse(todayIso)) / (365.25 * 86_400_000)
      : 0;
    const defaultInfl = DEFAULT_INFLATION[g.kind as string] ?? 0.055;
    const infl =
      g.inflation_rate !== null && g.inflation_rate !== undefined
        ? Number(g.inflation_rate)
        : defaultInfl;
    const ret = returnFor(years, assume);
    const own = goalFundsReturn(
      funds.map((f) => ({
        share: f.share,
        xirr: fundOf.get(f.assetId)?.xirr ?? null,
        startedOn: fundOf.get(f.assetId)?.startedOn ?? null,
      })),
      todayIso,
    );
    const plan = {
      targetToday: target,
      targetDate: (g.target_date as string | null) ?? null,
      inflation: infl,
      allocatedNow: allocated,
      monthlyContribution: monthly,
      annualReturn: ret,
      sipStepUp: assume.sipStepUp,
      today: todayIso,
    };
    return {
      id: g.id as string,
      name: g.name as string,
      kind: g.kind as string,
      targetToday: target,
      targetDate: (g.target_date as string | null) ?? null,
      inflationPct:
        g.inflation_rate !== null && g.inflation_rate !== undefined
          ? String(+(Number(g.inflation_rate) * 100).toFixed(2))
          : '',
      defaultInflationPct: (defaultInfl * 100).toFixed(1),
      yearsLeft: g.target_date ? years : null,
      returnPct: (ret * 100).toFixed(1),
      stepUpPct: assume.sipStepUp > 0 ? +(assume.sipStepUp * 100).toFixed(1) : 0,
      inflation: infl,
      allocated,
      monthly,
      funds,
      proj: projectGoal(plan),
      pace: goalPace(plan),
      whatIf: goalWhatIf(plan, {
        spread: assume.scenarioSpread,
        actualReturn: own?.rate ?? null,
      }),
      own: own
        ? { ...own, reliable: own.months !== null && own.months >= assume.reliableMonths }
        : null,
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
      addGoal={createGoal}
      setAllocation={setAllocation}
      actions={{ update: updateGoal, remove: deleteGoal, removeAllocation, setAllocation }}
    />
  );
}
