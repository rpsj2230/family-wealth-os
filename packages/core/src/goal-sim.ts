/**
 * A goal simulated month by month from its funds' real monthly returns (a historical bootstrap), the way planning tools test a plan:
 * each path draws whole calendar months at random from the funds' shared price history (so funds that fell together in a bad month
 * fall together again, and crashes and recoveries keep their real size), re-centred on the goal's expected return (so a fund's best
 * years are not projected forever), moved into safer funds as the date nears (the glide), with the SIP and its yearly raise put in
 * at the start of each month, and tax and exit load taken off on the date. The chance of hitting the goal is the share of paths
 * that cover the cost then; the band is the 10th to the 90th percentile each year.
 *
 * Paths are drawn from a seeded generator (the goal's id), so the same goal gives the same figures on every page and in the e-mail
 * until its inputs change. Pure.
 */
import { glideShare, goalCostAt, type GoalPlan } from './goals';

/** One fund's monthly returns, oldest first, by calendar month ('2024-03'), and its weight in the goal. */
export interface SimFund {
  weight: number;
  /** month → that month's return (a fraction) */
  months: ReadonlyMap<string, number>;
}

export interface GoalSimResult {
  /** paths simulated */
  runs: number;
  /** calendar months of history the draws came from */
  historyMonths: number;
  /** the share of paths whose money (after tax) covers the cost on the date */
  chance: number;
  /** the share of paths that cover at least `near` of the cost (0.9 = nine tenths) */
  chanceNear: number;
  /** the money on the date (after tax) at the 10th, 50th and 90th percentile */
  p10: number;
  p50: number;
  p90: number;
  /** the money (before tax) at the 10th, 50th and 90th percentile, each year from today to the date (index 0 = today) */
  bands: { month: number; p10: number; p50: number; p90: number }[];
}

/** A small, fast, seeded generator (mulberry32). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A whole-number seed from a text (FNV-1a). */
export function seedOf(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

const quantile = (sorted: readonly number[], q: number) => {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
};

/**
 * The goal's growth-fund return for each calendar month all its funds share (weighted by the goal's share of each), or for the
 * months any of them has when a fund's history is shorter (those months use the funds that have them). Null below `minMonths`.
 */
export function goalMonthlyReturns(funds: readonly SimFund[], minMonths: number): number[] | null {
  const live = funds.filter((f) => f.weight > 0 && f.months.size > 0);
  if (live.length === 0) return null;
  const all = new Set<string>();
  for (const f of live) for (const m of f.months.keys()) all.add(m);
  const out: number[] = [];
  for (const m of [...all].sort()) {
    let w = 0;
    let r = 0;
    for (const f of live) {
      const x = f.months.get(m);
      if (x === undefined || !Number.isFinite(x)) continue;
      w += f.weight;
      r += f.weight * x;
    }
    if (w > 0) out.push(r / w);
  }
  return out.length >= minMonths ? out : null;
}

/**
 * The simulation. `monthly` is the goal's growth-fund return for each month of history; it is re-centred so that its compound
 * average is the plan's expected return, keeping the swings as they were.
 */
export function simulateGoal(
  plan: GoalPlan,
  monthly: readonly number[],
  opts: { runs: number; seed: number; near?: number },
): GoalSimResult | null {
  if (!plan.targetDate || !plan.targetToday || monthly.length < 2 || opts.runs < 1) return null;
  const years = (Date.parse(plan.targetDate) - Date.parse(plan.today)) / (365.25 * 86_400_000);
  if (years <= 0) return null;
  const months = Math.round(years * 12);
  // re-centre in log terms: the history's own compound average is replaced by the expected return
  const logs = monthly.map((r) => Math.log(1 + Math.max(-0.95, r)));
  const mean = logs.reduce((a, x) => a + x, 0) / logs.length;
  const target = Math.log(1 + plan.annualReturn) / 12;
  const draws = logs.map((x) => Math.exp(x - mean + target) - 1);
  const safe = plan.glide ? Math.pow(1 + plan.glide.safeReturn, 1 / 12) - 1 : 0;
  const shares = Array.from({ length: months }, (_, m) => glideShare(years - m / 12, plan.glide));
  const stepUp = plan.sipStepUp ?? 0;
  const sip = Array.from(
    { length: months },
    (_, m) => plan.monthlyContribution * Math.pow(1 + stepUp, Math.floor(m / 12)),
  );
  const paid = sip.reduce((a, x) => a + x, 0);
  const last12 = sip.slice(-12).reduce((a, x) => a + x, 0);
  const cost = goalCostAt(plan, years);
  const stops = [
    ...new Set([...Array.from({ length: Math.floor(months / 12) + 1 }, (_, k) => k * 12), months]),
  ];
  const atStop: number[][] = stops.map(() => []);
  const finals: number[] = [];
  const rand = seededRandom(opts.seed);
  let hits = 0;
  let nearHits = 0;
  const near = opts.near ?? 0.9;
  for (let run = 0; run < opts.runs; run++) {
    let v = plan.allocatedNow;
    let s = 0;
    if (stops[s] === 0) atStop[s++]!.push(v);
    for (let m = 0; m < months; m++) {
      const g = draws[Math.floor(rand() * draws.length)]!;
      const r = shares[m]! * g + (1 - shares[m]!) * safe;
      v = Math.max(0, (v + sip[m]!) * (1 + r));
      if (stops[s] === m + 1) atStop[s++]!.push(v);
    }
    let net = v;
    if (plan.tax) {
      const gain = v - plan.tax.basisNow - paid;
      net = v - plan.tax.rate * Math.max(0, gain - plan.tax.exemption) - plan.tax.exitLoad * last12;
    }
    finals.push(net);
    if (net >= cost - 0.5) hits++;
    if (net >= cost * near - 0.5) nearHits++;
  }
  finals.sort((a, b) => a - b);
  return {
    runs: opts.runs,
    historyMonths: monthly.length,
    chance: hits / opts.runs,
    chanceNear: nearHits / opts.runs,
    p10: quantile(finals, 0.1),
    p50: quantile(finals, 0.5),
    p90: quantile(finals, 0.9),
    bands: stops.map((month, k) => {
      const xs = atStop[k]!.sort((a, b) => a - b);
      return { month, p10: quantile(xs, 0.1), p50: quantile(xs, 0.5), p90: quantile(xs, 0.9) };
    }),
  };
}
