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

/** A cautious, horizon-based return assumption for money earmarked for a goal. It is an assumption, not a promise. */
export const returnFor = (years: number) => (years >= 8 ? 0.1 : years >= 4 ? 0.08 : 0.065);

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
 * The part of a fund's monthly SIP that goes to one goal. A fund with a SIP split saved on it (config goalSips) sends each goal
 * exactly its amount, and nothing to a goal not in the split; otherwise a goal with a percentage share gets that share of the SIP
 * and one with a fixed amount gets none. A stopped SIP (0) sends nothing either way.
 */
export function sipToGoal(
  a: Pick<GoalAllocIn, 'goalId' | 'assetId' | 'method' | 'value'>,
  sipOfFund: number,
  splits?: Readonly<Record<string, Readonly<Record<string, number>>>>,
): number {
  if (!(sipOfFund > 0)) return 0;
  const split = splits?.[a.assetId];
  if (split) return split[a.goalId] ?? 0;
  return a.method === 'percent' ? (sipOfFund * a.value) / 100 : 0;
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
  today: string;
}): GoalSummary[] {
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
      annualReturn: returnFor(years),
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
