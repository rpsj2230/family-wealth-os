/**
 * Each goal with what is earmarked for it and whether it is on track: the one place this arithmetic lives, used by Home, the Goals
 * page and the daily summary, so the three can never disagree. Pure. The assumptions (cost inflation by kind of goal, a cautious
 * return that depends on how far away the goal is) are assumptions, not promises.
 */
import { projectGoal, type GoalPlan, type GoalProjection } from './goals';

/** Cost inflation assumed for a goal when none is set on it. */
export const DEFAULT_INFLATION: Record<string, number> = {
  education: 0.09,
  marriage: 0.07,
  retirement: 0.055,
  property: 0.06,
  emergency: 0.055,
  other: 0.055,
};

/** What the Goals page assumes (Settings → Goal assumptions): a return by how far away the goal is, and a yearly SIP top-up. */
export interface GoalAssumptions {
  /** 8 years or more away */
  returnLong: number;
  /** 4 to 8 years away */
  returnMid: number;
  /** under 4 years away */
  returnShort: number;
  /** a year's raise of every SIP, as a fraction (0 = SIPs stay as they are) */
  sipStepUp: number;
  /** the cautious and hopeful returns sit this far either side of the assumed one */
  scenarioSpread: number;
  /** the funds' own return so far is too short to rely on below this many months */
  reliableMonths: number;
}

export const DEFAULT_GOAL_ASSUMPTIONS: GoalAssumptions = {
  returnLong: 0.1,
  returnMid: 0.08,
  returnShort: 0.065,
  sipStepUp: 0,
  scenarioSpread: 0.02,
  reliableMonths: 36,
};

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
  today: string;
}): GoalSummary[] {
  const as = i.assumptions ?? DEFAULT_GOAL_ASSUMPTIONS;
  const shareOf = goalShareOf(i.allocations, i.values);
  return i.goals.map((g) => {
    let allocated = 0;
    let monthly = 0;
    for (const a of i.allocations.filter((x) => x.goalId === g.id)) {
      allocated += shareOf(a);
      monthly += sipToGoal(a, i.sips.get(a.assetId) ?? 0, i.sipSplits);
    }
    const years = g.targetDate
      ? (Date.parse(g.targetDate) - Date.parse(i.today)) / (365.25 * 86_400_000)
      : 0;
    const infl =
      g.inflationRate !== null && g.inflationRate !== undefined
        ? g.inflationRate
        : (DEFAULT_INFLATION[g.kind] ?? 0.055);
    const plan: GoalPlan = {
      targetToday: g.targetAmount ? g.targetAmount : null,
      targetDate: g.targetDate,
      inflation: infl,
      allocatedNow: allocated,
      monthlyContribution: monthly,
      annualReturn: returnFor(years, as),
      sipStepUp: as.sipStepUp,
      today: i.today,
    };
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
    };
  });
}
