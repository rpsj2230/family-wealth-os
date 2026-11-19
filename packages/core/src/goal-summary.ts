/**
 * Each goal with what is earmarked for it and whether it is on track: the one place this arithmetic lives, used by Home, the Goals
 * page and the daily summary, so the three can never disagree. Pure. The assumptions (cost inflation by kind of goal, a cautious
 * return that depends on how far away the goal is) are assumptions, not promises.
 */
import { DEFAULT_CONFIG, type AppConfig } from './config';
import {
  glideCheck,
  goalAlertsFor,
  goalPath,
  goalSuitability,
  type GlideCheck,
  type GoalAlert,
  type GoalPathPoint,
  type SuitNote,
} from './goal-guide';
import { RULES, rulesFor, type TaxRuleSet } from './tax';
import { goalMonthlyReturns, seedOf, simulateGoal } from './goal-sim';
import { maturityAmountOf, type StoredDeposit } from './deposit-contract';
import { formatInrCompact } from './money';
import {
  historyChange,
  moneyIdeas,
  recordGoalHistory,
  type MoneyIdea,
  type MoneySource,
  type GoalHistory,
  type GoalHistoryChange,
  type GoalHistoryPoint,
} from './goal-tools';

/** The goal's readings with this month's put in, and the change since the month before. */
function trendOf(
  history: GoalHistory | undefined,
  id: string,
  chance: number | null,
  pct: number | null,
  saved: number,
  today: string,
  keep: number,
): { history: GoalHistoryPoint[]; trend: GoalHistoryChange | null } {
  const points =
    recordGoalHistory({ [id]: history?.[id] ?? [] }, [{ id, chance, pct, saved }], today, keep)
      .history[id] ?? [];
  return { history: points, trend: historyChange(points, today) };
}
import {
  chanceToHit,
  effectiveYears,
  goalForecast,
  returnRange,
  type FundTracks,
  type GoalForecast,
} from './goal-forecast';
import {
  goalFundsReturn,
  goalPace,
  goalWhatIf,
  projectGoal,
  type GoalPace,
  type GoalPlan,
  type GoalProjection,
  type GoalWhatIf,
} from './goals';

/** Cost inflation assumed for a goal when none is set on it. */
export const DEFAULT_INFLATION: Record<string, number> = {
  education: 0.09,
  marriage: 0.07,
  retirement: 0.055,
  property: 0.06,
  emergency: 0.055,
  other: 0.055,
};

/** What the Goals page assumes (Settings → Goal assumptions): the market anchor by horizon, the yearly SIP raise, and how far a
 * fund's own record and the person's own return are trusted. */
export type GoalAssumptions = AppConfig['goals'];

export const DEFAULT_GOAL_ASSUMPTIONS: GoalAssumptions = DEFAULT_CONFIG.goals;

/** A horizon-based return assumption for money earmarked for a goal. It is an assumption, not a promise. */
export const returnFor = (
  years: number,
  a: Pick<GoalAssumptions, 'returnLong' | 'returnMid' | 'returnShort'> = DEFAULT_GOAL_ASSUMPTIONS,
) => (years >= 8 ? a.returnLong : years >= 4 ? a.returnMid : a.returnShort);

export interface GoalSummary {
  id: string;
  name: string;
  kind: string;
  targetDate: string | null;
  allocated: number;
  monthly: number;
  futureCost: number | null;
  proj: GoalProjection;
  /** the cost in today's rupees and the plan handed to projectGoal, so a reader can restate the projection */
  targetToday?: number | null;
  plan?: GoalPlan;
  /** when the pace reaches it, and the one amount today that closes the gap */
  pace?: GoalPace;
  /** the return and yearly SIP raise it needs, and the value on the date at other returns; null without a target */
  whatIf?: GoalWhatIf | null;
  /** the goal's funds' own yearly return so far (null when none is known), and whether it is long enough to lean on */
  own?: GoalOwnReturn | null;
  /** how the expected return was built and how much it swings */
  forecast?: GoalForecast;
  /** the chance the money reaches the cost on the date; null when the swing is unknown */
  chance?: number | null;
  /** the chance it reaches at least the "nearly there" share of the cost */
  chanceNear?: number | null;
  /** when some funds are expected above the flag level (Settings: maxExpected) and no ceiling is on: the goal with those funds
   * held at that level instead, so it shows how much the goal leans on them; null otherwise */
  ifAtFlag?: {
    expected: number;
    projected: number | null;
    fundedPct: number | null;
    gap: number | null;
  } | null;
  /** the verdict in words, graded by the chance */
  verdict?: GoalVerdict;
  /** holdings that do not suit how far away the goal is */
  suitability?: SuitNote[];
  /** growth funds now against the glide's share; null without a glide */
  glide?: GlideCheck | null;
  /** what the goal raises for the Needs-you list (Home and the daily e-mail) */
  alerts?: GoalAlert[];
  /** the money year by year to the date with its likely band, against the cost */
  path?: GoalPathPoint[];
  /** the goal's monthly readings, this month's included */
  history?: GoalHistoryPoint[];
  /** how the chance and the projected share moved since the month before; null without an earlier reading */
  trend?: GoalHistoryChange | null;
  /** money no goal has claimed (a deposit maturing soon, a fund) that would help this goal most, with its effect */
  ideas?: MoneyIdea[];
  /** how the chance was worked out: simulated paths from the funds' real returns, or null for the formula */
  sim?: { runs: number; historyMonths: number } | null;
  /** what the simulation ran on, for the what-if sliders */
  simInput?: { monthly: number[]; runs: number; seed: number } | null;
}

export interface GoalOwnReturn {
  rate: number;
  months: number | null;
  reliable: boolean;
}

/** Each fund's own return so far, its start and its scheme's record and swing, by asset (goal-forecast.ts). */
export type FundReturnsByAsset = FundTracks;

export interface GoalOutlook {
  /** the plan with the expected return from the evidence (the anchor when there is none) */
  plan: GoalPlan;
  /** how that return was built and how much it swings */
  forecast: GoalForecast;
  pace: GoalPace;
  whatIf: GoalWhatIf | null;
  own: GoalOwnReturn | null;
  /** the chance the money reaches the cost on the date; null when the swing is unknown */
  chance: number | null;
  /** the chance it reaches at least the "nearly there" share of the cost (Settings: nearShare) */
  chanceNear: number | null;
  /** when some funds are expected above the flag level (Settings: maxExpected) and no ceiling is on: the goal with those funds
   * held at that level instead, so it shows how much the goal leans on them; null otherwise */
  ifAtFlag: {
    expected: number;
    projected: number | null;
    fundedPct: number | null;
    gap: number | null;
  } | null;
  /** the verdict in words, graded by the chance */
  verdict: GoalVerdict;
  /** the years the money is invested for on average, which the range and the chance are worked over */
  horizonYears: number;
  /** the holdings that do not suit how far away the goal is */
  suitability: SuitNote[];
  /** growth funds now against the glide's share for the time left; null without a glide */
  glide: GlideCheck | null;
  /** what the goal raises for the Needs-you list */
  alerts: GoalAlert[];
  /** the money year by year to the date with its likely band, against the cost */
  path: GoalPathPoint[];
  /** how the chance and the band were worked out: simulated paths and the months of history they drew from; null = the formula */
  sim: { runs: number; historyMonths: number } | null;
  /** what the simulation ran on, so a what-if can run it again the same way */
  simInput: { monthly: number[]; runs: number; seed: number } | null;
}

/**
 * The goal's growth return for each month of its funds' shared history, weighted by what each holds for it plus a year of its SIP;
 * money outside funds earns the short-horizon rate in every month. Null when the funds have too little history.
 */
function goalSeries(
  holdings: readonly { assetId: string; share: number; sipMonthly: number }[],
  tracks: FundTracks | undefined,
  as: GoalAssumptions,
): number[] | null {
  if (!tracks) return null;
  const w = (h: { share: number; sipMonthly: number }) =>
    Math.max(0, h.share) + 12 * Math.max(0, h.sipMonthly);
  const total = holdings.reduce((a, h) => a + w(h), 0);
  if (total <= 0) return null;
  const funds = holdings
    .filter((h) => tracks.get(h.assetId)?.monthly)
    .map((h) => ({
      weight: w(h),
      months: new Map(Object.entries(tracks.get(h.assetId)!.monthly!)),
    }));
  const fundWeight = funds.reduce((a, f) => a + f.weight, 0);
  // a holding that is a fund without a price history leaves the goal to the formula
  const unpriced = holdings.some(
    (h) => tracks.has(h.assetId) && !tracks.get(h.assetId)?.monthly && w(h) > 0,
  );
  if (unpriced || fundWeight <= 0) return null;
  const series = goalMonthlyReturns(funds, as.simMinMonths);
  if (!series) return null;
  const f = fundWeight / total;
  const safe = Math.pow(1 + as.returnShort, 1 / 12) - 1;
  return series.map((r) => f * r + (1 - f) * safe);
}

/** The steady yearly return that lands the money (after tax) on `value` on the date; null when outside 50% either way. */
function rateFor(plan: GoalPlan, value: number): number | null {
  let lo = -0.5;
  let hi = 0.5;
  const at = (r: number) => projectGoal({ ...plan, annualReturn: r }).projectedValue ?? 0;
  if (at(lo) > value || at(hi) < value) return null;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (at(mid) < value) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** The chart's band from the simulation's 10th and 90th percentile each year, when there is one. */
function withSimBand(
  path: GoalPathPoint[],
  sim: { bands: { month: number; p10: number; p90: number }[]; p10: number; p90: number } | null,
): GoalPathPoint[] {
  if (!sim || sim.bands.length !== path.length) return path;
  // the last point is on the date, on the headline's footing (after tax when it is taken off): the simulation's own final band
  return path.map((p, k) =>
    k === path.length - 1
      ? { ...p, low: sim.p10, high: sim.p90 }
      : { ...p, low: sim.bands[k]!.p10, high: sim.bands[k]!.p90 },
  );
}

export interface GoalVerdict {
  key: 'ok' | 'likely' | 'close' | 'short' | 'none';
  label: string;
}

/**
 * The verdict in words. With a chance: "On track" at or above `onTrackChance`, "Likely" from an even chance, "Close call" from
 * `closeChance`, else "Likely short". Without one, the projection's own hit or miss.
 */
export function goalVerdict(
  chance: number | null,
  status: GoalProjection['status'],
  as: Pick<GoalAssumptions, 'onTrackChance' | 'closeChance'>,
): GoalVerdict {
  if (status === 'no_target' || status === 'past_due') return { key: 'none', label: '' };
  if (chance === null)
    return status === 'on_track'
      ? { key: 'ok', label: 'On track' }
      : { key: 'short', label: 'Likely short' };
  if (chance >= as.onTrackChance) return { key: 'ok', label: 'On track' };
  if (chance >= 0.5) return { key: 'likely', label: 'Likely' };
  if (chance >= as.closeChance) return { key: 'close', label: 'Close call' };
  return { key: 'short', label: 'Likely short' };
}

/** What the projection takes off on the date: the tax rules (Settings, per financial year) and the exit load. */
export interface GoalCosts {
  rules?: TaxRuleSet[];
  /** the exit load on units sold within the exit-load period (Settings: harvest) */
  exitLoadPct?: number;
}

/**
 * Where a goal stands, the one place the Goals page, Home and the daily summary get it: the expected return built from each fund's
 * record, the person's own return and the market anchor (goalForecast), the projection at that return, the return and SIP raise it
 * needs, the cautious and hopeful returns from the funds' own swing, and the chance of reaching it. `plan.annualReturn` comes in as
 * the market anchor for the goal's horizon. Pure.
 */
export function goalOutlook(
  anchorPlan: GoalPlan,
  holdings: readonly { assetId: string; share: number; sipMonthly: number; name?: string }[],
  tracks: FundTracks | undefined,
  as: GoalAssumptions,
  costs: GoalCosts = {},
  meta: { id: string; name: string } = { id: '', name: 'This goal' },
): GoalOutlook {
  const forecast = goalForecast(holdings, tracks, anchorPlan.annualReturn, anchorPlan.today, as);
  const years = anchorPlan.targetDate
    ? (Date.parse(anchorPlan.targetDate) - Date.parse(anchorPlan.today)) / (365.25 * 86_400_000)
    : 0;
  // the glide into safer funds as the date nears, and what comes off on the date (Settings: goals)
  const glide =
    as.glideOn && as.glideYears > 0
      ? { startYears: as.glideYears, endShare: as.glideEndShare, safeReturn: as.returnShort }
      : null;
  const rule =
    as.taxAtDate && anchorPlan.targetDate
      ? rulesFor(anchorPlan.targetDate, costs.rules ?? RULES)
      : null;
  const basisNow = holdings.reduce((a, h) => {
    const r = tracks?.get(h.assetId)?.costRatio;
    return a + h.share * (r !== null && r !== undefined && r > 0 ? Math.min(1, r) : 1);
  }, 0);
  const tax = rule
    ? {
        rate: rule.equity.ltcgRate * (1 + rule.cess),
        exemption: rule.equity.ltcgExemption,
        basisNow,
        exitLoad: costs.exitLoadPct ?? DEFAULT_CONFIG.harvest.exitLoadPct,
      }
    : null;
  const plan: GoalPlan = {
    ...anchorPlan,
    annualReturn: forecast.expected,
    glide,
    tax,
    nearShare: as.nearShare,
  };
  const horizonYears = effectiveYears(plan.allocatedNow, plan.monthlyContribution, years);
  // how much the goal leans on funds expected above the flag level: the same goal with them held at that level
  let ifAtFlag: GoalOutlook['ifAtFlag'] = null;
  if (!as.capExpected && forecast.basis.aboveShare > 0 && plan.targetDate && plan.targetToday) {
    const atFlag = goalForecast(holdings, tracks, anchorPlan.annualReturn, anchorPlan.today, {
      ...as,
      capExpected: true,
    });
    const p = projectGoal({ ...plan, annualReturn: atFlag.expected });
    ifAtFlag = {
      expected: atFlag.expected,
      projected: p.projectedValue,
      fundedPct: p.fundedPct,
      gap: p.gap,
    };
  }
  // the goal simulated from its funds' real monthly returns, when they share enough price history (Settings: simRuns, simMinMonths)
  const series = goalSeries(holdings, tracks, as);
  const simInput =
    series && as.simRuns > 0 && plan.targetDate && years > 0
      ? {
          monthly: series,
          runs: as.simRuns,
          seed: seedOf(`${meta.id}|${plan.targetDate}`),
          near: as.nearShare,
        }
      : null;
  const sim = simInput ? simulateGoal(plan, simInput.monthly, simInput) : null;
  // the cautious and hopeful returns: the steady rates that land on the simulation's 10th and 90th percentile (else the formula)
  const range = sim
    ? {
        cautious: rateFor(plan, sim.p10) ?? forecast.expected,
        hopeful: rateFor(plan, sim.p90) ?? forecast.expected,
      }
    : returnRange(forecast.expected, forecast.vol, horizonYears);
  const raw = tracks
    ? goalFundsReturn(
        holdings.map((h) => ({
          share: h.share + 12 * h.sipMonthly,
          xirr: tracks.get(h.assetId)?.xirr ?? null,
          startedOn: tracks.get(h.assetId)?.startedOn ?? null,
        })),
        plan.today,
      )
    : null;
  const whatIf = goalWhatIf(plan, {
    spread: as.scenarioSpread,
    actualReturn: raw?.rate ?? null,
    range,
  });
  const chance = sim
    ? sim.chance
    : whatIf
      ? chanceToHit(forecast.expected, forecast.vol, whatIf.neededReturn, horizonYears)
      : null;
  // the chance of reaching at least the "nearly there" share of the cost (Settings: nearShare)
  const nearWhatIf =
    !sim && whatIf && plan.targetToday
      ? goalWhatIf(
          { ...plan, targetToday: plan.targetToday * as.nearShare },
          {
            spread: as.scenarioSpread,
            actualReturn: null,
          },
        )
      : null;
  const chanceNear = sim
    ? sim.chanceNear
    : nearWhatIf
      ? chanceToHit(forecast.expected, forecast.vol, nearWhatIf.neededReturn, horizonYears)
      : null;
  const guideHoldings = holdings.map((h) => {
    const t = tracks?.get(h.assetId);
    return {
      assetId: h.assetId,
      name: h.name ?? 'A holding',
      share: h.share,
      category: t ? (t.category ?? null) : null,
      isFund: !!t,
    };
  });
  const dated = !!plan.targetDate && years > 0;
  const suitability = dated && tracks ? goalSuitability(guideHoldings, years, as) : [];
  const check =
    dated && tracks && glide ? glideCheck(guideHoldings, years, plan.targetDate, glide) : null;
  const proj = projectGoal(plan);
  return {
    plan,
    forecast,
    pace: goalPace(plan),
    whatIf,
    own: raw ? { ...raw, reliable: raw.months !== null && raw.months >= as.reliableMonths } : null,
    chance,
    chanceNear,
    ifAtFlag,
    verdict: goalVerdict(chance, projectGoal(plan).status, as),
    horizonYears,
    suitability,
    glide: check,
    alerts: dated
      ? goalAlertsFor(
          {
            id: meta.id,
            name: meta.name,
            targetDate: plan.targetDate,
            behind: proj.status === 'shortfall',
            chance,
            glide: check,
            yearsLeft: years,
            suitability,
          },
          as,
        )
      : [],
    path: dated ? withSimBand(goalPath(plan, forecast.vol), sim) : [],
    sim: sim ? { runs: sim.runs, historyMonths: sim.historyMonths } : null,
    simInput,
  };
}

export interface GoalRowIn {
  id: string;
  name: string;
  kind: string;
  targetAmount: number | null;
  targetDate: string | null;
  inflationRate: number | null;
}

export interface GoalAllocIn {
  goalId: string;
  assetId: string;
  method: 'percent' | 'amount';
  value: number;
}

/**
 * The part of a fund's monthly SIP that goes to one goal. A goal with a percentage share gets that share of whatever the SIP is now,
 * so it follows the SIP when it is raised or lowered; a goal with a rupee share gets the rupees typed for it on the fund (config
 * goalSips), else nothing. A stopped SIP (0) sends nothing either way.
 */
export function sipToGoal(
  a: Pick<GoalAllocIn, 'goalId' | 'assetId' | 'method' | 'value'>,
  sipOfFund: number,
  splits?: Readonly<Record<string, Readonly<Record<string, number>>>>,
): number {
  if (!(sipOfFund > 0)) return 0;
  if (a.method === 'percent') return (sipOfFund * a.value) / 100;
  return Math.min(sipOfFund, splits?.[a.assetId]?.[a.goalId] ?? 0);
}

/**
 * What each goal's tag on a holding is worth now: a percentage of the holding's value (so it follows the holding down when part is
 * sold, and is nothing once it is sold in full), or a fixed amount. When the holding has shrunk (part of it sold) so that its goals
 * together claim more than it is worth, every claim is cut in the same proportion, so the goals never count more money than there is
 * and keep the split that was set.
 */
export function goalShareOf(
  allocations: readonly GoalAllocIn[],
  values: ReadonlyMap<string, number>,
): (a: GoalAllocIn) => number {
  const raw = (a: GoalAllocIn, v: number) =>
    a.method === 'percent' ? (v * a.value) / 100 : a.value;
  const scale = new Map<string, number>();
  for (const assetId of new Set(allocations.map((a) => a.assetId))) {
    const v = Math.max(0, values.get(assetId) ?? 0);
    const total = allocations
      .filter((a) => a.assetId === assetId)
      .reduce((t, a) => t + raw(a, v), 0);
    scale.set(assetId, total > v && total > 0 ? v / total : 1);
  }
  return (a) => raw(a, Math.max(0, values.get(a.assetId) ?? 0)) * (scale.get(a.assetId) ?? 1);
}

export function summariseGoals(i: {
  goals: GoalRowIn[];
  allocations: GoalAllocIn[];
  /** worth today of each holding, by asset */
  values: ReadonlyMap<string, number>;
  /** monthly SIP of each holding (0 when stopped), by asset */
  sips: ReadonlyMap<string, number>;
  /** the SIP split saved on funds (config goalSips) */
  sipSplits?: Readonly<Record<string, Readonly<Record<string, number>>>>;
  /** Settings → Goal assumptions; the defaults when absent */
  assumptions?: GoalAssumptions;
  /** each fund's own return so far, for "your funds so far"; absent leaves it out */
  fundReturns?: FundReturnsByAsset;
  /** the tax rules and exit load the projection takes off on the date */
  costs?: GoalCosts;
  /** each holding's name, for the suitability notes */
  names?: ReadonlyMap<string, string>;
  /** the saved monthly readings (config goalHistory), for the trend */
  history?: GoalHistory;
  /** goals paid over several years (config goalPayouts) */
  payouts?: Readonly<Record<string, number>>;
  /** deposits still running and funds, whose money no goal has claimed may be suggested for a goal that is behind */
  spare?: {
    deposits: { assetId: string; label: string; deposit: StoredDeposit }[];
    funds: { assetId: string; label: string }[];
  };
  today: string;
}): GoalSummary[] {
  const as = i.assumptions ?? DEFAULT_GOAL_ASSUMPTIONS;
  const shareOf = goalShareOf(i.allocations, i.values);
  const list = i.goals.map((g) => {
    let allocated = 0;
    let monthly = 0;
    const holdings: { assetId: string; share: number; sipMonthly: number; name: string }[] = [];
    for (const a of i.allocations.filter((x) => x.goalId === g.id)) {
      const share = shareOf(a);
      const sip = sipToGoal(a, i.sips.get(a.assetId) ?? 0, i.sipSplits);
      allocated += share;
      monthly += sip;
      holdings.push({
        assetId: a.assetId,
        share,
        sipMonthly: sip,
        name: i.names?.get(a.assetId) ?? 'A holding',
      });
    }
    const years = g.targetDate
      ? (Date.parse(g.targetDate) - Date.parse(i.today)) / (365.25 * 86_400_000)
      : 0;
    const infl =
      g.inflationRate !== null && g.inflationRate !== undefined
        ? g.inflationRate
        : (DEFAULT_INFLATION[g.kind] ?? 0.055);
    const anchorPlan: GoalPlan = {
      targetToday: g.targetAmount ? g.targetAmount : null,
      targetDate: g.targetDate,
      inflation: infl,
      allocatedNow: allocated,
      monthlyContribution: monthly,
      annualReturn: returnFor(years, as),
      sipStepUp: as.sipStepUp,
      ...(i.payouts?.[g.id] ? { payoutYears: i.payouts[g.id] } : {}),
      today: i.today,
    };
    const o = goalOutlook(anchorPlan, holdings, i.fundReturns, as, i.costs ?? {}, {
      id: g.id,
      name: g.name,
    });
    const plan = o.plan;
    const proj = projectGoal(plan);
    return {
      id: g.id,
      name: g.name,
      kind: g.kind,
      targetDate: g.targetDate,
      allocated,
      monthly,
      futureCost: proj.futureCost,
      proj,
      targetToday: plan.targetToday,
      plan,
      pace: o.pace,
      whatIf: o.whatIf,
      own: o.own,
      forecast: o.forecast,
      chance: o.chance,
      chanceNear: o.chanceNear,
      ifAtFlag: o.ifAtFlag,
      verdict: o.verdict,
      suitability: o.suitability,
      glide: o.glide,
      alerts: o.alerts,
      path: o.path,
      sim: o.sim,
      simInput: o.simInput,
      ...trendOf(i.history, g.id, o.chance, proj.fundedPct, allocated, i.today, as.historyMonths),
    };
  });
  return withIdeas(list, i, as);
}

/**
 * Money no goal has claimed, put to the goal behind it would help most: a deposit maturing within the window (from its maturity
 * day) and a fund's unclaimed value (from now). Each idea sits on the goal it helps; a deposit maturing soon also raises an alert.
 */
function withIdeas(
  list: GoalSummary[],
  i: Parameters<typeof summariseGoals>[0],
  as: GoalAssumptions,
): GoalSummary[] {
  if (!i.spare) return list;
  const claimed = new Map<string, number>();
  const shareOf = goalShareOf(i.allocations, i.values);
  for (const a of i.allocations) claimed.set(a.assetId, (claimed.get(a.assetId) ?? 0) + shareOf(a));
  const freeShare = (assetId: string) => {
    const v = Math.max(0, i.values.get(assetId) ?? 0);
    return v > 0 ? Math.max(0, v - (claimed.get(assetId) ?? 0)) / v : 0;
  };
  const until = new Date(Date.parse(`${i.today}T00:00:00Z`) + as.maturityDays * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const niceDay = (d: string) =>
    new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
  const sources: MoneySource[] = [
    ...i.spare.deposits
      .filter((d) => d.deposit.maturity_on > i.today && d.deposit.maturity_on <= until)
      .map((d) => ({
        key: `fd-${d.assetId}`,
        label: `${d.label}, maturing ${niceDay(d.deposit.maturity_on)}`,
        amount: maturityAmountOf(d.deposit) * freeShare(d.assetId),
        on: d.deposit.maturity_on,
        href: `/asset/${d.assetId}`,
      })),
    ...i.spare.funds.map((f) => ({
      key: `fund-${f.assetId}`,
      label: `${f.label} (not set aside for any goal)`,
      amount: Math.max(0, i.values.get(f.assetId) ?? 0) * freeShare(f.assetId),
      on: null,
      href: `/asset/${f.assetId}`,
    })),
  ].filter((x) => x.amount >= Math.max(1, as.ideaMinAmount));
  const ideas = moneyIdeas(
    sources,
    list
      .filter((g) => g.plan)
      .map((g) => ({
        id: g.id,
        name: g.name,
        plan: g.plan!,
        vol: g.forecast?.vol ?? null,
        behind: g.proj.status === 'shortfall',
        sim: g.simInput ?? null,
      })),
    as.scenarioSpread,
  );
  const alertBy = new Date(Date.parse(`${i.today}T00:00:00Z`) + as.ideaAlertDays * 86_400_000)
    .toISOString()
    .slice(0, 10);
  return list.map((g) => {
    const mine = ideas.filter((x) => x.goalId === g.id);
    if (mine.length === 0) return g;
    const alerts = mine
      .filter((x) => x.source.on !== null && x.source.on <= alertBy)
      .map((x) => ({
        key: `goal-idea-${g.id}-${x.source.key}`,
        tone: 'info' as const,
        text: `${x.source.label}: ${formatInrCompact(x.source.amount)} towards ${g.name} would ${
          x.before.chance !== null && x.after.chance !== null
            ? `lift its chance from ${Math.round(x.before.chance * 100)}% to ${Math.round(x.after.chance * 100)}%`
            : `cut its shortfall to ${formatInrCompact(Math.max(0, x.after.gap ?? 0))}`
        }.`,
        href: `/goals#goal-${g.id}`,
      }));
    return { ...g, ideas: mine, alerts: [...(g.alerts ?? []), ...alerts] };
  });
}
