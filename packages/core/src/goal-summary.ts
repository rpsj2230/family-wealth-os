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
  /** holdings that do not suit how far away the goal is */
  suitability?: SuitNote[];
  /** growth funds now against the glide's share; null without a glide */
  glide?: GlideCheck | null;
  /** what the goal raises for the Needs-you list (Home and the daily e-mail) */
  alerts?: GoalAlert[];
  /** the money year by year to the date with its likely band, against the cost */
  path?: GoalPathPoint[];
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
    as.taxOn && anchorPlan.targetDate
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
  const plan: GoalPlan = { ...anchorPlan, annualReturn: forecast.expected, glide, tax };
  const horizonYears = effectiveYears(plan.allocatedNow, plan.monthlyContribution, years);
  const range = returnRange(forecast.expected, forecast.vol, horizonYears);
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
  const chance = whatIf
    ? chanceToHit(forecast.expected, forecast.vol, whatIf.neededReturn, horizonYears)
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
    path: dated ? goalPath(plan, forecast.vol) : [],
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
  today: string;
}): GoalSummary[] {
  const as = i.assumptions ?? DEFAULT_GOAL_ASSUMPTIONS;
  const shareOf = goalShareOf(i.allocations, i.values);
  return i.goals.map((g) => {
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
      suitability: o.suitability,
      glide: o.glide,
      alerts: o.alerts,
      path: o.path,
    };
  });
}
