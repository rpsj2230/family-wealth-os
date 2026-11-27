/**
 * Tools on top of a goal's projection, shared by the Goals page, Home and the daily e-mail:
 *  - the chance of hitting a goal under any plan (the what-if sliders recompute with it in the browser);
 *  - what a sum of money (a deposit that matures, money no goal has claimed) would do to each goal, if put towards it on the day it
 *    is free;
 *  - the monthly record of each goal's chance and projected share, kept in the household's settings, and the change since the
 *    month before.
 * Pure.
 */
import { chanceToHit, effectiveYears } from './goal-forecast';
import { goalWhatIf, projectGoal, type GoalPlan } from './goals';
import { simulateGoal } from './goal-sim';

export interface PlanChance {
  /** the chance the money reaches the cost on the date; null when the swing is unknown or the goal has no target */
  chance: number | null;
  /** the yearly return needed with the SIP as planned; null when out of reach */
  needed: number | null;
  /** the money on the date (after tax when the plan takes it off) against the cost then */
  projected: number | null;
  futureCost: number | null;
  /** positive = short by, negative = to spare */
  gap: number | null;
  fundedPct: number | null;
}

/** The chance and figures of a plan, worked out the way the goal card does (projectGoal, goalWhatIf, chanceToHit). */
export function planChance(
  plan: GoalPlan,
  vol: number | null,
  spread = 0.02,
  sim?: { monthly: readonly number[]; runs: number; seed: number } | null,
): PlanChance {
  const proj = projectGoal(plan);
  if (proj.status === 'no_target' || proj.status === 'past_due')
    return {
      chance: null,
      needed: null,
      projected: null,
      futureCost: null,
      gap: null,
      fundedPct: null,
    };
  const w = goalWhatIf(plan, { spread, actualReturn: null });
  const years = proj.yearsLeft ?? 0;
  const horizon = effectiveYears(plan.allocatedNow, plan.monthlyContribution, years);
  // simulated from the funds' real monthly returns when the goal has them, else the formula
  const simulated =
    sim && sim.runs > 0
      ? simulateGoal(plan, sim.monthly, { runs: sim.runs, seed: sim.seed })
      : null;
  return {
    chance: simulated
      ? simulated.chance
      : w
        ? chanceToHit(plan.annualReturn, vol, w.neededReturn, horizon)
        : null,
    needed: w?.neededReturn ?? null,
    projected: proj.projectedValue,
    futureCost: proj.futureCost,
    gap: proj.gap,
    fundedPct: proj.fundedPct,
  };
}

/** The plan with `amount` more put in on `on` (today when absent or past): what it adds today, grown to that day in reverse. */
export function withMoney(plan: GoalPlan, amount: number, on?: string | null): GoalPlan {
  const years =
    on && on > plan.today ? (Date.parse(on) - Date.parse(plan.today)) / (365.25 * 86_400_000) : 0;
  // money that arrives later grows for less time: the same as a smaller sum today
  const today = amount / Math.pow(1 + plan.annualReturn, years);
  return {
    ...plan,
    allocatedNow: plan.allocatedNow + today,
    ...(plan.tax ? { tax: { ...plan.tax, basisNow: plan.tax.basisNow + today } } : {}),
  };
}

export interface MoneySource {
  key: string;
  /** "HDFC FD-1234 matures 12 Jan 2027" or "Free in Sample Index Fund" */
  label: string;
  amount: number;
  /** the day the money is free; null = now */
  on: string | null;
  href: string;
}

export interface MoneyIdea {
  source: MoneySource;
  goalId: string;
  goalName: string;
  before: PlanChance;
  after: PlanChance;
}

/**
 * For each sum of money that could go to a goal, the goal it helps most: the one behind whose chance rises most (or, without a
 * known swing, whose shortfall falls most). Goals on track are left alone. At most one idea per sum, biggest gain first.
 */
export function moneyIdeas(
  sources: readonly MoneySource[],
  goals: readonly {
    id: string;
    name: string;
    plan: GoalPlan;
    vol: number | null;
    behind: boolean;
    sim?: { monthly: readonly number[]; runs: number; seed: number } | null;
  }[],
  spread = 0.02,
): MoneyIdea[] {
  const behind = goals.filter((g) => g.behind && g.plan.targetDate && g.plan.targetToday);
  if (behind.length === 0) return [];
  const base = new Map(behind.map((g) => [g.id, planChance(g.plan, g.vol, spread, g.sim)]));
  const out: (MoneyIdea & { score: number })[] = [];
  for (const s of sources) {
    if (!(s.amount > 0)) continue;
    let best: (MoneyIdea & { score: number }) | null = null;
    for (const g of behind) {
      // money free only after the goal's date is no help to it
      if (s.on && g.plan.targetDate && s.on >= g.plan.targetDate) continue;
      const before = base.get(g.id)!;
      const after = planChance(withMoney(g.plan, s.amount, s.on), g.vol, spread, g.sim);
      const score =
        before.chance !== null && after.chance !== null
          ? after.chance - before.chance
          : ((before.gap ?? 0) - (after.gap ?? 0)) / Math.max(1, before.futureCost ?? 1);
      if (!best || score > best.score)
        best = { source: s, goalId: g.id, goalName: g.name, before, after, score };
    }
    if (best && best.score > 0) out.push(best);
  }
  return out.sort((a, b) => b.score - a.score).map(({ score: _s, ...x }) => x);
}

// ------------------------------------------------------------------------------------------------
// Progress history
// ------------------------------------------------------------------------------------------------
export interface GoalHistoryPoint {
  /** the month, 2026-11 */
  m: string;
  /** the chance of hitting it then; null when unknown */
  chance: number | null;
  /** projected ÷ cost on the date, then */
  pct: number | null;
  /** set aside for it then */
  saved: number;
}

export type GoalHistory = Record<string, GoalHistoryPoint[]>;

/**
 * The record with this month's figures for each goal put in (replacing an earlier reading this month), goals no longer there
 * dropped, and at most `keep` months each. `changed` says whether anything differs, so a caller saves only then.
 */
export function recordGoalHistory(
  prev: GoalHistory,
  goals: readonly { id: string; chance: number | null; pct: number | null; saved: number }[],
  today: string,
  keep: number,
): { history: GoalHistory; changed: boolean } {
  const month = today.slice(0, 7);
  const round = (x: number | null) => (x === null ? null : Math.round(x * 1000) / 1000);
  const next: GoalHistory = {};
  for (const g of goals) {
    const point: GoalHistoryPoint = {
      m: month,
      chance: round(g.chance),
      pct: round(g.pct),
      saved: Math.round(g.saved),
    };
    const old = (prev[g.id] ?? []).filter((p) => p.m !== month);
    next[g.id] = [...old, point].sort((a, b) => a.m.localeCompare(b.m)).slice(-Math.max(1, keep));
  }
  return { history: next, changed: JSON.stringify(next) !== JSON.stringify(prev) };
}

export interface GoalHistoryChange {
  /** the month compared with */
  since: string;
  /** change in the chance, in points (0.05 = 5 points); null when either is unknown */
  chance: number | null;
  /** change in the projected share of the cost */
  pct: number | null;
}

/** This month against the latest earlier month on record; null without one. */
export function historyChange(
  points: readonly GoalHistoryPoint[],
  today: string,
): GoalHistoryChange | null {
  const month = today.slice(0, 7);
  const now = points.find((p) => p.m === month) ?? points[points.length - 1];
  const before = [...points].filter((p) => now && p.m < now.m).pop();
  if (!now || !before) return null;
  return {
    since: before.m,
    chance: now.chance !== null && before.chance !== null ? now.chance - before.chance : null,
    pct: now.pct !== null && before.pct !== null ? now.pct - before.pct : null,
  };
}

/** A saved history, checked: goal ids to lists of well-formed points, oldest first. */
export function goalHistoryFrom(raw: unknown): GoalHistory {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: GoalHistory = {};
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  for (const [id, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    const points = list
      .map((p) => {
        const o = p && typeof p === 'object' ? (p as Record<string, unknown>) : {};
        return typeof o.m === 'string' && /^\d{4}-\d{2}$/.test(o.m)
          ? { m: o.m, chance: num(o.chance), pct: num(o.pct), saved: num(o.saved) ?? 0 }
          : null;
      })
      .filter((p): p is GoalHistoryPoint => p !== null)
      .sort((a, b) => a.m.localeCompare(b.m))
      .slice(-240);
    if (points.length) out[id] = points;
  }
  return out;
}

// ------------------------------------------------------------------------------------------------
// The SIP budget split
// ------------------------------------------------------------------------------------------------
export type GoalPriority = 'essential' | 'important' | 'nice';

export const PRIORITY_RANK: Record<GoalPriority, number> = { essential: 0, important: 1, nice: 2 };

export interface BudgetRow {
  id: string;
  name: string;
  priority: GoalPriority;
  date: string | null;
  /** the SIP a month flowing to it now */
  now: number;
  /** the SIP a month that puts it on track (the projection's middle reaching the cost) */
  need: number;
  /** what the budget gives it */
  suggested: number;
  /** with the suggested SIP */
  result: PlanChance;
}

export interface BudgetSplit {
  budget: number;
  /** the SIPs a month all goals need to be on track */
  needAll: number;
  /** what the budget leaves after every goal is on track; 0 when it falls short */
  spare: number;
  /** what the budget is short of putting every goal on track; 0 when it covers them */
  short: number;
  rows: BudgetRow[];
}

/**
 * A monthly SIP budget split across the goals: essential goals first, then important, then nice to have, the nearest date first
 * within each; each gets the SIP that puts it on track, or what is left. A goal with no target or date is left out. Each row's
 * result is worked out the way its card is (planChance, with the simulation when the goal has one).
 */
export function splitBudget(
  budget: number,
  goals: readonly {
    id: string;
    name: string;
    priority: GoalPriority;
    plan: GoalPlan;
    vol: number | null;
    sim?: { monthly: readonly number[]; runs: number; seed: number } | null;
  }[],
  spread = 0.02,
): BudgetSplit {
  const live = goals
    .filter(
      (g) => g.plan.targetDate && g.plan.targetToday && projectGoal(g.plan).yearsLeft !== null,
    )
    .filter((g) => (projectGoal(g.plan).yearsLeft ?? 0) > 0)
    .map((g) => {
      const p = projectGoal(g.plan);
      const need = Math.max(
        0,
        g.plan.monthlyContribution + (p.gap && p.gap > 0 ? (p.requiredMonthlyExtra ?? 0) : 0),
      );
      return { ...g, need: Math.ceil(need / 100) * 100 };
    })
    .sort(
      (a, b) =>
        PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
        (a.plan.targetDate ?? '').localeCompare(b.plan.targetDate ?? ''),
    );
  let left = Math.max(0, budget);
  const rows: BudgetRow[] = live.map((g) => {
    const suggested = Math.min(g.need, left);
    left -= suggested;
    return {
      id: g.id,
      name: g.name,
      priority: g.priority,
      date: g.plan.targetDate,
      now: Math.round(g.plan.monthlyContribution),
      need: g.need,
      suggested,
      result: planChance({ ...g.plan, monthlyContribution: suggested }, g.vol, spread, g.sim),
    };
  });
  const needAll = live.reduce((a, g) => a + g.need, 0);
  return {
    budget,
    needAll,
    spare: Math.max(0, budget - needAll),
    short: Math.max(0, needAll - budget),
    rows,
  };
}
