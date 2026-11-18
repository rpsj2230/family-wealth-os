import { pushTo } from './collections';
/**
 * Goal allocation overlays. A holding can fund several goals, but its value is counted once.
 * Over-allocation is reported, never silently clamped.
 */
export interface HoldingValue {
  assetId: string;
  value: number;
}
export type Allocation =
  | { goalId: string; assetId: string; method: 'percent'; value: number }
  | { goalId: string; assetId: string; method: 'amount'; value: number };

export interface AllocationResult {
  status: 'ok' | 'over_allocated' | 'invalid';
  byGoal: Record<string, number>;
  unallocatedByAsset: Record<string, number>;
  totalAllocated: number;
  problems: { assetId: string; message: string }[];
}

export function allocateToGoals(
  holdings: HoldingValue[],
  allocations: Allocation[],
): AllocationResult {
  const value = new Map(holdings.map((h) => [h.assetId, h.value]));
  const problems: AllocationResult['problems'] = [];
  const byGoal: Record<string, number> = {};
  const used = new Map<string, number>();
  let invalid = false;

  const perAsset = new Map<string, Allocation[]>();
  for (const a of allocations) {
    if (!value.has(a.assetId)) {
      problems.push({ assetId: a.assetId, message: 'allocation refers to an unknown holding' });
      invalid = true;
      continue;
    }
    if (!(a.value >= 0) || (a.method === 'percent' && a.value > 100)) {
      problems.push({ assetId: a.assetId, message: `invalid ${a.method} value ${a.value}` });
      invalid = true;
      continue;
    }
    pushTo(perAsset, a.assetId, a);
  }

  let over = false;
  for (const [assetId, list] of perAsset) {
    const v = value.get(assetId)!;
    const pct = list.filter((x) => x.method === 'percent').reduce((s, x) => s + x.value, 0);
    const amt = list.filter((x) => x.method === 'amount').reduce((s, x) => s + x.value, 0);
    const total = (v * pct) / 100 + amt;
    if (pct > 100 + 1e-9 || total > v + 0.005) {
      problems.push({
        assetId,
        message: `allocated ${total.toFixed(2)} exceeds holding value ${v.toFixed(2)}`,
      });
      over = true;
    }
    for (const x of list) {
      const amount = x.method === 'percent' ? (v * x.value) / 100 : x.value;
      byGoal[x.goalId] = (byGoal[x.goalId] ?? 0) + amount;
    }
    used.set(assetId, total);
  }
  const unallocatedByAsset: Record<string, number> = {};
  for (const h of holdings) unallocatedByAsset[h.assetId] = h.value - (used.get(h.assetId) ?? 0);
  return {
    status: invalid ? 'invalid' : over ? 'over_allocated' : 'ok',
    byGoal,
    unallocatedByAsset,
    totalAllocated: [...used.values()].reduce((s, v) => s + v, 0),
    problems,
  };
}

// -------------------------------------------------------------------------------------------------
// Goal funding projection
// -------------------------------------------------------------------------------------------------
export interface GoalPlan {
  /** cost in today's rupees; null/0 = no target yet */
  targetToday: number | null;
  targetDate: string | null; // YYYY-MM-DD
  /** the goal's own cost inflation (education usually runs above general inflation) */
  inflation: number;
  /** value already earmarked for this goal (allocated share of holdings) */
  allocatedNow: number;
  /** monthly investing that flows to this goal (its share of each SIP) */
  monthlyContribution: number;
  /** assumed annual return on the earmarked money; an assumption, not a promise */
  annualReturn: number;
  /** how much the monthly amount is raised each year, as a fraction (0 or absent = it stays as it is) */
  sipStepUp?: number;
  today: string;
}

export interface GoalProjection {
  status: 'no_target' | 'past_due' | 'on_track' | 'shortfall';
  yearsLeft: number | null;
  futureCost: number | null;
  projectedValue: number | null;
  gap: number | null; // positive = shortfall, in future rupees
  gapToday: number | null; // same gap in today's purchasing power
  requiredMonthlyExtra: number | null;
  fundedPct: number | null; // projected / future cost
  message: string;
}

/** What one rupee a month, paid at the start of each month and raised by `stepUp` every twelve months, grows to in `months`. */
function annuityFactor(r: number, months: number, stepUp: number): number {
  if (months <= 0) return 0;
  const level = (n: number) => (r === 0 ? n : ((Math.pow(1 + r, n) - 1) / r) * (1 + r));
  if (!(stepUp > 0)) return level(months);
  // year k pays (1 + stepUp)^k a month for up to twelve months, then grows for the months left after it
  let total = 0;
  for (let k = 0; k * 12 < months; k++) {
    const n = Math.min(12, months - k * 12);
    const after = months - k * 12 - n;
    total += Math.pow(1 + stepUp, k) * level(n) * Math.pow(1 + r, after);
  }
  return total;
}

/**
 * Future value of a lump sum and of monthly contributions made at the start of each month; with `stepUp` the monthly amount is
 * raised by that fraction every twelve months (a yearly SIP top-up), otherwise it stays level.
 */
export function futureValue(
  lump: number,
  monthly: number,
  annualReturn: number,
  months: number,
  stepUp = 0,
): number {
  const r = Math.pow(1 + annualReturn, 1 / 12) - 1;
  if (months <= 0) return lump;
  return lump * Math.pow(1 + r, months) + monthly * annuityFactor(r, months, stepUp);
}

export function projectGoal(g: GoalPlan): GoalProjection {
  const none = (status: GoalProjection['status'], message: string): GoalProjection => ({
    status,
    yearsLeft: null,
    futureCost: null,
    projectedValue: null,
    gap: null,
    gapToday: null,
    requiredMonthlyExtra: null,
    fundedPct: null,
    message,
  });
  if (!g.targetToday || g.targetToday <= 0 || !g.targetDate)
    return none('no_target', 'Set a target amount and date to see whether this goal is funded.');
  const years = (Date.parse(g.targetDate) - Date.parse(g.today)) / (365.25 * 86_400_000);
  if (years <= 0) return { ...none('past_due', 'The target date has passed.'), yearsLeft: years };
  const months = Math.round(years * 12);
  const futureCost = g.targetToday * Math.pow(1 + g.inflation, years);
  const stepUp = g.sipStepUp ?? 0;
  const projected = futureValue(
    g.allocatedNow,
    g.monthlyContribution,
    g.annualReturn,
    months,
    stepUp,
  );
  const gap = futureCost - projected;
  // the extra a month is raised each year like the rest of the SIP
  const annuity = annuityFactor(Math.pow(1 + g.annualReturn, 1 / 12) - 1, months, stepUp);
  return {
    status: gap <= 0 ? 'on_track' : 'shortfall',
    yearsLeft: years,
    futureCost,
    projectedValue: projected,
    gap,
    gapToday: gap / Math.pow(1 + g.inflation, years),
    requiredMonthlyExtra: gap > 0 && annuity > 0 ? gap / annuity : 0,
    fundedPct: projected / futureCost,
    message:
      gap <= 0
        ? 'On track under these assumptions.'
        : 'Projected shortfall under these assumptions.',
  };
}

export interface GoalPace {
  /** the month the money set aside, growing and topped up as now, first covers the cost then (also inflating); null if not within the horizon */
  reachOn: string | null;
  /** months from the target date to reachOn: negative = early, positive = late; null when not reached */
  monthsLate: number | null;
  /** a single amount set aside today that closes the gap by the target date (0 when on track) */
  lumpToday: number | null;
}

/**
 * The pace of a goal: with what is set aside now, the monthly amount that flows to it, and the assumed return, the first month its
 * money covers its cost (the cost growing at the goal's inflation), and the one amount set aside today that would close the gap by
 * the target date. Pure.
 */
export function goalPace(g: GoalPlan, horizonYears = 50): GoalPace {
  if (!g.targetToday || g.targetToday <= 0 || !g.targetDate)
    return { reachOn: null, monthsLate: null, lumpToday: null };
  const years = (Date.parse(g.targetDate) - Date.parse(g.today)) / (365.25 * 86_400_000);
  const targetMonths = Math.max(0, Math.round(years * 12));
  const addMonths = (n: number) => {
    const d = new Date(`${g.today.slice(0, 7)}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + n);
    return d.toISOString().slice(0, 10);
  };
  let reach: number | null = null;
  for (let m = 0; m <= horizonYears * 12; m++) {
    const cost = g.targetToday * Math.pow(1 + g.inflation, m / 12);
    if (
      futureValue(g.allocatedNow, g.monthlyContribution, g.annualReturn, m, g.sipStepUp ?? 0) >=
      cost
    ) {
      reach = m;
      break;
    }
  }
  // the gap and the months are the projection's own, so the lump below closes exactly the gap shown on the card
  const proj = projectGoal(g);
  const gap = proj.gap ?? 0;
  const growth = Math.pow(1 + g.annualReturn, targetMonths / 12);
  return {
    reachOn: reach === null ? null : addMonths(reach),
    monthsLate: reach === null ? null : reach - targetMonths,
    lumpToday: years <= 0 ? null : gap > 0 ? gap / growth : 0,
  };
}

// -------------------------------------------------------------------------------------------------
// What it takes: the return, the yearly SIP raise and the scenarios that answer "will I make it, and if not, what would"
// -------------------------------------------------------------------------------------------------
export interface GoalScenario {
  /** what the row is: the cautious, assumed and hopeful returns, the funds' own return so far, the return needed */
  kind: 'cautious' | 'assumed' | 'hopeful' | 'actual' | 'needed';
  rate: number;
  /** value on the target date at this return, with the SIP as set (and its yearly raise) */
  projected: number;
  /** projected ÷ cost then */
  share: number;
  hits: boolean;
}

export interface GoalWhatIf {
  /** the yearly return that makes the money reach the cost on the date, with the SIP as it is; null when even `maxReturn` is short */
  neededReturn: number | null;
  /** the yearly SIP raise that reaches it at the assumed return; null without a SIP or when even `maxStepUp` is short */
  neededStepUp: number | null;
  /** the funds' own yearly return so far (value-weighted XIRR); null when none is known */
  actualReturn: number | null;
  /** the projection at that return; null without one */
  atActual: GoalScenario | null;
  /** the rows of the return table, lowest return first */
  scenarios: GoalScenario[];
}

/** The smallest x in [lo, hi] where ok(x) holds, for ok that turns from false to true once; null when ok(hi) is false. */
function solveUp(lo: number, hi: number, ok: (x: number) => boolean): number | null {
  if (ok(lo)) return lo;
  if (!ok(hi)) return null;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (ok(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

/**
 * What a goal takes, under the projection's own arithmetic (projectGoal): the return needed with the SIP as it is, the yearly SIP
 * raise needed at the assumed return, and the value on the date at a cautious, the assumed and a hopeful return (`spread` either
 * side), at the funds' own return so far, and at the return needed. Null for a goal with no target or a date passed. Pure.
 */
export function goalWhatIf(
  g: GoalPlan,
  opts: {
    spread: number;
    actualReturn: number | null;
    /** the cautious and hopeful returns from the funds' own swing; absent or null uses `spread` either side */
    range?: { cautious: number; hopeful: number } | null;
    maxReturn?: number;
    maxStepUp?: number;
  },
): GoalWhatIf | null {
  const base = projectGoal(g);
  if (base.status === 'no_target' || base.status === 'past_due') return null;
  const cost = base.futureCost!;
  const valueAt = (p: Partial<GoalPlan>) => projectGoal({ ...g, ...p }).projectedValue ?? 0;
  const row = (kind: GoalScenario['kind'], rate: number): GoalScenario => {
    const projected = valueAt({ annualReturn: rate });
    return { kind, rate, projected, share: projected / cost, hits: projected >= cost - 0.5 };
  };
  const neededReturn = solveUp(
    -0.5,
    opts.maxReturn ?? 0.5,
    (r) => valueAt({ annualReturn: r }) >= cost,
  );
  const neededStepUp =
    g.monthlyContribution > 0
      ? solveUp(g.sipStepUp ?? 0, opts.maxStepUp ?? 1, (s) => valueAt({ sipStepUp: s }) >= cost)
      : null;
  const atActual = opts.actualReturn === null ? null : row('actual', opts.actualReturn);
  const rows: GoalScenario[] = [
    row('cautious', opts.range ? opts.range.cautious : g.annualReturn - opts.spread),
    row('assumed', g.annualReturn),
    row('hopeful', opts.range ? opts.range.hopeful : g.annualReturn + opts.spread),
    ...(atActual ? [atActual] : []),
    ...(neededReturn !== null && Math.abs(neededReturn - g.annualReturn) > 0.0005
      ? [row('needed', neededReturn)]
      : []),
  ];
  return {
    neededReturn,
    neededStepUp,
    actualReturn: opts.actualReturn,
    atActual,
    scenarios: rows.sort((a, b) => a.rate - b.rate),
  };
}

/**
 * The yearly return a goal's funds have earned so far: each fund's XIRR weighted by the goal's share of it. The history is as long
 * as the oldest of them has run; a short one says little about the years ahead. Null when no fund of the goal has a return.
 */
export function goalFundsReturn(
  funds: readonly { share: number; xirr: number | null; startedOn: string | null }[],
  today: string,
): { rate: number; months: number | null } | null {
  const known = funds.filter((f) => f.xirr !== null && Number.isFinite(f.xirr) && f.share > 0);
  const weight = known.reduce((t, f) => t + f.share, 0);
  if (weight <= 0) return null;
  const rate = known.reduce((t, f) => t + f.share * (f.xirr as number), 0) / weight;
  const starts = known
    .map((f) => f.startedOn)
    .filter((d): d is string => !!d)
    .sort();
  const months = starts[0]
    ? Math.max(0, Math.round((Date.parse(today) - Date.parse(starts[0])) / (30.4375 * 86_400_000)))
    : null;
  return { rate, months };
}
