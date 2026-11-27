/**
 * A savings account between actual balances: the ONE place its estimated balance and its interest are worked out. Net worth, the
 * history, the period figures, the reconciliation of a new balance and the e-mail all read it.
 *
 *   estimated balance on D = the last actual balance on or before D (the baseline, with its own effective date)
 *                          + confirmed money in and out after the baseline, up to D
 *                          + interest credited after the baseline (it becomes part of the balance on its credit date)
 *                          + interest accrued since the last credit, not yet credited
 *
 * Interest is worked out day by day on the balance of that day at the rate in force on that day (`RateStep`, effective-dated), after
 * the tax taken at source. A rate list with balance slabs is read either way banks use:
 *  - whole balance: the whole balance earns the rate of the slab it falls in;
 *  - incremental: each part of the balance earns the rate of its own slab (e.g. 3% up to ₹5 lakh and 3.5% on the part above it).
 * Banks credit savings interest in lumps (quarterly in India: 30 Jun, 30 Sep, 31 Dec, 31 Mar; some monthly); until it is credited it is
 * accrued. A new actual balance replaces the estimate and becomes the next baseline from its effective date (the date the balance
 * applies to, never the day the e-mail arrived).
 *
 * Reconciliation (`reconcileBalance`): what the old baseline, the confirmed movements and the interest predicted for the date of a new
 * actual balance is compared with it. A difference is never treated as profit or as invested: it is an "unexplained adjustment",
 * kept apart until it is classified.
 *
 * Pure: dates are YYYY-MM-DD text; no I/O.
 */
import { addDaysIso } from './harvest-lots';

export type SlabMethod = 'whole' | 'incremental';
export type CreditEvery = 'monthly' | 'quarterly' | 'half_yearly' | 'yearly';

/** One slab of a rate list: the rate on balances up to `upTo` (null: no upper limit). Slabs are in rising order of `upTo`. */
export interface SavingsSlab {
  upTo: number | null;
  rate: number;
}

/** The rates in force from a day (inclusive) until the next step. */
export interface RateStep {
  from: string;
  slabs: SavingsSlab[];
  method: SlabMethod;
  /** where the rate comes from, for the words: the account's own rate, the bank's rate list, the assumed rate in Settings */
  source: 'account' | 'rates_list' | 'assumed';
}

export interface SavingsTxn {
  date: string;
  /** money in positive, money out negative */
  amount: number;
}

export interface SavingsTerms {
  schedule: RateStep[];
  /** tax taken at source on the interest (decimal) */
  tds: number;
  credit: CreditEvery;
}

export interface SavingsState {
  /** the estimate: balance plus accrued interest */
  value: number;
  /** the balance with credited interest, before what is accrued */
  balance: number;
  /** accrued since the last credit, not yet credited */
  accrued: number;
  /** credited after the baseline */
  credited: number;
  /** all interest after the baseline (credited + accrued), after tax at source */
  interest: number;
  /** confirmed money in and out after the baseline */
  moved: number;
  days: number;
  /** the yearly rate on the balance of the last day (whole-balance equivalent) */
  rate: number;
  source: RateStep['source'] | null;
}

/** The yearly rate a balance earns under one step, as a single rate on the whole balance. */
export function yearlyRateOn(balance: number, step: Pick<RateStep, 'slabs' | 'method'>): number {
  const slabs = [...step.slabs].sort((a, b) => (a.upTo ?? Infinity) - (b.upTo ?? Infinity));
  if (slabs.length === 0 || !(balance > 0)) return slabs[0]?.rate ?? 0;
  if (step.method === 'whole') {
    const hit = slabs.find((s) => s.upTo === null || balance <= s.upTo) ?? slabs[slabs.length - 1]!;
    return Math.max(0, hit.rate);
  }
  let interest = 0;
  let lower = 0;
  for (const s of slabs) {
    const upper = s.upTo ?? Infinity;
    if (balance <= lower) break;
    const part = Math.min(balance, upper) - lower;
    interest += part * Math.max(0, s.rate);
    lower = upper;
  }
  // a balance above the last capped slab earns the last slab's rate
  const top = slabs[slabs.length - 1]!;
  if (top.upTo !== null && balance > top.upTo)
    interest += (balance - top.upTo) * Math.max(0, top.rate);
  return interest / balance;
}

/** The step in force on a day: the last one starting on or before it, else the first (a rate known only from later applies before). */
export function stepOn(schedule: RateStep[], day: string): RateStep | null {
  let best: RateStep | null = null;
  for (const s of schedule) if (s.from <= day && (!best || s.from >= best.from)) best = s;
  if (best) return best;
  return [...schedule].sort((a, b) => a.from.localeCompare(b.from))[0] ?? null;
}

/** Whether interest is credited at the end of this day. */
export function isCreditDay(day: string, every: CreditEvery): boolean {
  const next = addDaysIso(day, 1);
  if (next.slice(8, 10) !== '01') return false;
  const m = Number(next.slice(5, 7));
  switch (every) {
    case 'monthly':
      return true;
    case 'quarterly':
      return m === 1 || m === 4 || m === 7 || m === 10;
    case 'half_yearly':
      return m === 4 || m === 10;
    case 'yearly':
      return m === 4;
  }
}

/**
 * The account at the start of `on`, from a baseline and the confirmed movements after it. A balance is the balance at the end of its
 * day, and a movement dated d is in the balance at the end of d; each night earns on the balance at the end of its day. So the value on
 * the baseline's own day is the baseline, and a movement dated d is in the value from d+1.
 */
export function savingsOn(
  baseline: { date: string; amount: number },
  txns: SavingsTxn[],
  terms: SavingsTerms,
  on: string,
): SavingsState {
  const moves = txns
    .filter((t) => t.date > baseline.date && t.date < on)
    .sort((a, b) => a.date.localeCompare(b.date));
  let balance = baseline.amount;
  let accrued = 0;
  let credited = 0;
  let moved = 0;
  let days = 0;
  let rate = 0;
  let source: RateStep['source'] | null = null;
  let k = 0;
  const net = 1 - Math.min(Math.max(terms.tds, 0), 0.99);
  // each night from the baseline's day through the day before `on` earns on the balance at the end of its day. The days are counted
  // as numbers and the calendar is stepped by hand (a page values hundreds of accounts on hundreds of days, so a date object or a
  // date text for every night was most of the time a page took); the sums are the same, in the same order, as day by day in text.
  const first = dayNumber(baseline.date);
  const end = dayNumber(on);
  if (first < end) {
    const moveDays = moves.map((m) => dayNumber(m.date));
    const steps = scheduleOf(terms.schedule);
    let si = -1;
    let { y, m, d } = civil(baseline.date);
    for (let n = first; n < end; n++) {
      while (k < moves.length && moveDays[k]! <= n) {
        balance += moves[k]!.amount;
        moved += moves[k]!.amount;
        k++;
      }
      // the step in force: the last one starting on or before this day, else the earliest (stepOn)
      while (si + 1 < steps.length && steps[si + 1]!.from <= n) si++;
      const step = steps.length === 0 ? null : steps[Math.max(si, 0)]!;
      rate = step ? rateOnSorted(Math.max(0, balance), step) : 0;
      source = step?.step.source ?? null;
      accrued += (Math.max(0, balance) * rate * net) / 365;
      days++;
      // credited at the end of the last day of a month whose next month is a credit month (isCreditDay)
      const last = d === monthLength(y, m);
      if (last && creditsInto(m === 12 ? 1 : m + 1, terms.credit)) {
        balance += accrued;
        credited += accrued;
        accrued = 0;
      }
      if (last) {
        d = 1;
        if (m === 12) {
          m = 1;
          y++;
        } else m++;
      } else d++;
    }
  }
  while (k < moves.length) {
    balance += moves[k]!.amount;
    moved += moves[k]!.amount;
    k++;
  }
  if (days === 0) {
    const step = stepOn(terms.schedule, on);
    rate = step ? yearlyRateOn(Math.max(0, balance), step) : 0;
    source = step?.source ?? null;
  }
  return {
    value: balance + accrued,
    balance,
    accrued,
    credited,
    interest: credited + accrued,
    moved,
    days,
    rate,
    source,
  };
}

const DAY_MS = 86_400_000;
/** Days since 1970-01-01 of a YYYY-MM-DD day. */
const dayNumber = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
const civil = (iso: string) => ({
  y: Number(iso.slice(0, 4)),
  m: Number(iso.slice(5, 7)),
  d: Number(iso.slice(8, 10)),
});
const monthLength = (y: number, m: number) =>
  m === 2
    ? (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
      ? 29
      : 28
    : m === 4 || m === 6 || m === 9 || m === 11
      ? 30
      : 31;
/** Whether interest is credited when the month `next` begins (isCreditDay, by the month that follows). */
function creditsInto(next: number, every: CreditEvery): boolean {
  switch (every) {
    case 'monthly':
      return true;
    case 'quarterly':
      return next === 1 || next === 4 || next === 7 || next === 10;
    case 'half_yearly':
      return next === 4 || next === 10;
    case 'yearly':
      return next === 4;
  }
}

interface SortedStep {
  from: number;
  step: RateStep;
  slabs: SavingsSlab[];
}
/**
 * The schedule as stepOn reads it: in order of `from` (the given order kept among equal days, so the last of them wins, as in stepOn),
 * each step's slabs sorted once. Kept per schedule, which is built once per account and read for every day it is valued on.
 */
const sortedSchedules = new WeakMap<RateStep[], SortedStep[]>();
function scheduleOf(schedule: RateStep[]): SortedStep[] {
  const hit = sortedSchedules.get(schedule);
  // a schedule changed after it was first read (a step added) is sorted again
  if (hit && hit.length === schedule.length && hit.every((h) => schedule.includes(h.step)))
    return hit;
  const out = schedule
    .map((step, i) => ({ step, i }))
    .sort((a, b) => a.step.from.localeCompare(b.step.from) || a.i - b.i)
    .map(({ step }) => ({
      from: dayNumber(step.from),
      step,
      slabs: [...step.slabs].sort((a, b) => (a.upTo ?? Infinity) - (b.upTo ?? Infinity)),
    }));
  sortedSchedules.set(schedule, out);
  return out;
}
/** yearlyRateOn on slabs already in order: the same arithmetic in the same order. */
function rateOnSorted(balance: number, s: SortedStep): number {
  const slabs = s.slabs;
  if (slabs.length === 0 || !(balance > 0)) return slabs[0]?.rate ?? 0;
  if (s.step.method === 'whole') {
    const hit = slabs.find((x) => x.upTo === null || balance <= x.upTo) ?? slabs[slabs.length - 1]!;
    return Math.max(0, hit.rate);
  }
  let interest = 0;
  let lower = 0;
  for (const x of slabs) {
    const upper = x.upTo ?? Infinity;
    if (balance <= lower) break;
    const part = Math.min(balance, upper) - lower;
    interest += part * Math.max(0, x.rate);
    lower = upper;
  }
  const top = slabs[slabs.length - 1]!;
  if (top.upTo !== null && balance > top.upTo)
    interest += (balance - top.upTo) * Math.max(0, top.rate);
  return interest / balance;
}

/** Interest an account earned between the start of `from` and the start of `to`, with no record in between. */
export function savingsInterestBetween(
  baseline: { date: string; amount: number },
  txns: SavingsTxn[],
  terms: SavingsTerms,
  from: string,
  to: string,
): number {
  if (!(to > from)) return 0;
  const a = from <= baseline.date ? 0 : savingsOn(baseline, txns, terms, from).interest;
  return savingsOn(baseline, txns, terms, to).interest - a;
}

// ------------------------------------------------------------------------------------------------
// Reconciliation of a new actual balance
// ------------------------------------------------------------------------------------------------
export interface ReconcileSuggestion {
  kind:
    | 'fd_proceeds'
    | 'fd_payout'
    | 'outside_money_in'
    | 'money_out'
    | 'interest_credit'
    /** the same sum went the other way in another of the family's accounts within a few days */
    | 'transfer'
    /** the sum left the account to open a new deposit booked within a few days */
    | 'fd_funding';
  amount: number;
  /** the holding it probably came from or went to, when there is one */
  assetId?: string;
  label: string;
}

export interface Reconciliation {
  baseline: { date: string; amount: number };
  actual: { date: string; amount: number };
  expected: number;
  interest: number;
  moved: number;
  /** actual less expected: positive = more money than predicted */
  difference: number;
  /** within the tolerance (rounding, a small charge, the bank's own day count): nothing to explain */
  explained: boolean;
  suggestions: ReconcileSuggestion[];
}

/**
 * Compare a new actual balance with what was predicted for its date. `tolerance` is in rupees (Settings); a difference within it, or
 * within the interest the account could have earned beyond the estimate (a credit on a different day), is explained. `candidates` are
 * known events that could explain a difference (maturity proceeds awaiting confirmation, payouts due to this account); any one within
 * 2% of the difference is offered first. Otherwise the difference is offered as outside money in, or money withdrawn.
 */
export function reconcileBalance(args: {
  baseline: { date: string; amount: number };
  actual: { date: string; amount: number };
  txns: SavingsTxn[];
  terms: SavingsTerms;
  tolerance: number;
  candidates?: {
    kind: 'fd_proceeds' | 'fd_payout';
    amount: number;
    assetId: string;
    label: string;
  }[];
}): Reconciliation {
  // the actual balance is that of the end of its day: the estimate at the start of the day plus what moved on it
  const s = savingsOn(args.baseline, args.txns, args.terms, args.actual.date);
  const sameDay = args.txns
    .filter((t) => t.date === args.actual.date && t.date > args.baseline.date)
    .reduce((a, t) => a + t.amount, 0);
  const expected = s.value + sameDay;
  const difference = args.actual.amount - expected;
  const explained = Math.abs(difference) <= Math.max(0, args.tolerance);
  const suggestions: ReconcileSuggestion[] = [];
  if (!explained) {
    const near = (x: number) =>
      Math.abs(x - difference) <= Math.max(args.tolerance, Math.abs(difference) * 0.02);
    for (const c of args.candidates ?? [])
      if (near(c.amount))
        suggestions.push({ kind: c.kind, amount: c.amount, assetId: c.assetId, label: c.label });
    suggestions.push(
      difference > 0
        ? {
            kind: 'outside_money_in',
            amount: difference,
            label: 'Money added from outside (salary, a gift, a sale)',
          }
        : { kind: 'money_out', amount: difference, label: 'Money withdrawn or spent' },
    );
  }
  return {
    baseline: args.baseline,
    actual: args.actual,
    expected,
    interest: s.interest,
    moved: s.moved + sameDay,
    difference,
    explained,
    suggestions,
  };
}
