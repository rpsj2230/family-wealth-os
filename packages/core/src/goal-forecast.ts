/**
 * The return a goal's money is expected to earn, built from evidence rather than one fixed figure, and how uncertain it is.
 *
 * For each fund the expected yearly return blends three things, each weighted by how much it can be trusted:
 *  - the scheme's own track record: its published-price return per year over the longest full span on file (5 years, since its
 *    start, 3 years, 1 year), trusted more the longer it is (up to `recordMaxWeight` at `recordFullYears`);
 *  - the person's own return so far (XIRR), trusted more the longer it has run (up to `ownMaxWeight` at `ownFullMonths`); a year of
 *    one's own returns says little about the next fifteen;
 *  - a long-term market anchor by horizon (Settings), which carries the rest, so that a hot streak is not projected forever (past
 *    returns tend to fade towards the market's long-run rate).
 * The blend is kept at or above `minExpected`; it is held at `maxExpected` only when `capExpected` is on (off by default, so a
 * fund with a strong long record is projected at what its evidence says, and is flagged above `maxExpected` instead). A holding that is not a fund (a deposit, an account) earns the
 * short-horizon anchor and carries no swing.
 *
 * The uncertainty is each scheme's own volatility (the spread of its monthly returns, per year). Over T years the yearly rate
 * averages out to a spread of about σ/√T around the expected compound rate, so with log returns normally distributed the cautious
 * and hopeful rates are the 10th and 90th percentiles, and the chance of reaching the goal is the chance the rate earned is at least the one the goal needs. Funds of a
 * goal are taken to move together (their spreads are averaged, not diversified), which errs on the side of caution. SIP money is
 * invested over time, so T is the time the money is invested for on average. Pure.
 */
import type { CategoryKey } from './fund-category';
import type { IndexPoint } from './return-profile';
import { monthlyReturns, riskStats, trailingTable, type TrailingReturn } from './return-profile';

export interface ForecastSettings {
  recordMaxWeight: number;
  recordFullYears: number;
  ownMaxWeight: number;
  ownFullMonths: number;
  minExpected: number;
  /** the level above which a fund's expected return is flagged; also the ceiling when `capExpected` is on */
  maxExpected: number;
  /** hold each fund's expected return at `maxExpected` (a ceiling); off = no ceiling */
  capExpected: boolean;
  /** the short-horizon anchor: what money that is not in a fund is taken to earn */
  returnShort: number;
}

/** What is known about one fund: the person's own return and the scheme's record and swing. */
export interface FundTrack {
  xirr: number | null;
  startedOn: string | null;
  /** the scheme's published-price return per year over its longest full span on file, and that span in years */
  record: { rate: number; years: number } | null;
  /** the scheme's volatility: the spread of its monthly returns, per year */
  vol: number | null;
  /** the fund's kind, for suitability and the glide (absent when not known) */
  category?: CategoryKey | null;
  /** what the units held cost as a share of their value today (invested ÷ value), for the tax on the gain; absent = 1 */
  costRatio?: number | null;
  /** the scheme's whole-month returns by calendar month ('2024-03'), for the simulation; absent = not simulated */
  monthly?: Record<string, number> | null;
}

export type FundTracks = ReadonlyMap<string, FundTrack>;

const YEAR_MS = 365.25 * 86_400_000;
const yearsBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / YEAR_MS;

/**
 * A scheme's record and swing from its published prices: the longest full trailing span with a yearly rate (at least one year),
 * and the volatility of its monthly returns over the last `volMonths` (null below `minMonths`).
 */
export function schemeTrack(
  navs: IndexPoint[],
  today: string,
  opts: { gapDays: number; volMonths: number; minMonths: number },
): Pick<FundTrack, 'record' | 'vol' | 'monthly'> {
  if (navs.length < 2) return { record: null, vol: null, monthly: null };
  const table = trailingTable(navs, today, { gapDays: opts.gapDays, annualiseAfterMonths: 12 });
  const spans = table
    .map((t) => t.r)
    .filter(
      (r): r is TrailingReturn & { annualised: number } =>
        r !== null && r.full && r.annualised !== null && Number.isFinite(r.annualised),
    )
    .map((r) => ({ rate: r.annualised, years: yearsBetween(r.from, r.to) }))
    .filter((s) => s.years >= 0.95)
    .sort((a, b) => b.years - a.years);
  const months = monthlyReturns(navs, today);
  // whole months only, and none that moved more than half in a month: such a figure is a price error (a wrong NAV, a split), not
  // a return, and would widen every range drawn from it
  const whole = months.filter(
    (m) => !m.partial && m.ret !== null && Number.isFinite(m.ret) && Math.abs(m.ret) <= 0.5,
  );
  const risk = riskStats(whole, {
    months: opts.volMonths,
    minMonths: opts.minMonths,
    riskFree: 0,
  });
  return {
    record: spans[0] ? { rate: spans[0].rate, years: Math.round(spans[0].years * 10) / 10 } : null,
    vol: risk?.volatility ?? null,
    monthly: whole.length
      ? Object.fromEntries(whole.map((m) => [m.month.slice(0, 7), m.ret as number]))
      : null,
  };
}

export interface FundExpectation {
  /** the yearly return expected */
  rate: number;
  /** the blend before the floor and any ceiling */
  raw: number;
  /** expected above the flag level (`maxExpected`) */
  above: boolean;
  /** how much of it is the scheme's record, the person's own return and the market anchor (they add up to 1) */
  weights: { record: number; own: number; anchor: number };
  /** the blend went past the floor or the ceiling and was held there */
  held: boolean;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** One fund's expected yearly return: its record, the person's own return and the anchor, each weighted by how far it is trusted. */
export function fundExpectation(
  t: FundTrack | undefined,
  anchor: number,
  today: string,
  s: ForecastSettings,
): FundExpectation {
  const wRec = t?.record
    ? s.recordMaxWeight * Math.min(1, t.record.years / Math.max(0.1, s.recordFullYears))
    : 0;
  const months =
    t?.xirr !== null && t?.xirr !== undefined && t.startedOn
      ? Math.max(0, yearsBetween(t.startedOn, today) * 12)
      : 0;
  const wOwn =
    t?.xirr !== null && t?.xirr !== undefined && Number.isFinite(t.xirr)
      ? s.ownMaxWeight * Math.min(1, months / Math.max(1, s.ownFullMonths))
      : 0;
  const wAnchor = Math.max(0, 1 - wRec - wOwn);
  const raw = wRec * (t?.record?.rate ?? 0) + wOwn * (t?.xirr ?? 0) + wAnchor * anchor;
  const rate = clamp(raw, s.minExpected, s.capExpected ? s.maxExpected : Infinity);
  return {
    rate,
    raw,
    weights: { record: wRec, own: wOwn, anchor: wAnchor },
    held: Math.abs(rate - raw) > 1e-9,
    above: rate > s.maxExpected + 1e-9,
  };
}

export interface GoalForecast {
  /** the yearly return the projection uses */
  expected: number;
  /** the yearly volatility of the goal's money; null when no fund of it has a price history */
  vol: number | null;
  /** how the expected return was built, weighted over the goal's money */
  basis: {
    anchor: number;
    /** the funds' records, weighted, and the shortest span among them in years; null without one */
    record: { rate: number; years: number; weight: number } | null;
    /** the person's own return so far, weighted, the longest months it covers and its weight; null without one */
    own: { rate: number; months: number; weight: number } | null;
    /** the share of the expectation that is the market anchor */
    anchorWeight: number;
    /** the share of the goal's money in holdings that are not funds (earning the short-horizon anchor) */
    nonFundShare: number;
    /** some fund's blend was held at the floor or ceiling */
    held: boolean;
    /** each fund of the goal, its share of the goal's weight and how its expected return was built, biggest first */
    funds: FundBasis[];
    /** the share of the goal's weight in funds expected above `maxExpected` (the flag level) */
    aboveShare: number;
    /** the flag level (Settings), and whether it is also a ceiling */
    flagAt: number;
    capped: boolean;
  };
}

/** One fund in a goal's forecast. */
export interface FundBasis {
  assetId: string;
  /** its share of the goal's weight (money for the goal plus a year of its SIP) */
  share: number;
  /** the expected return used, and the blend before any ceiling */
  rate: number;
  raw: number;
  record: { rate: number; years: number } | null;
  own: { rate: number; months: number } | null;
  weights: { record: number; own: number; anchor: number };
  /** expected above the flag level */
  above: boolean;
  held: boolean;
}

/**
 * The expected return and volatility of a goal's money: each holding weighted by what it holds for the goal plus a year of the
 * SIP flowing into it (so a fund just started by SIP still counts). Holdings with no track (not funds) earn the short anchor.
 */
export function goalForecast(
  holdings: readonly { assetId: string; share: number; sipMonthly: number }[],
  tracks: FundTracks | undefined,
  anchor: number,
  today: string,
  s: ForecastSettings,
): GoalForecast {
  const items = holdings
    .map((h) => ({ ...h, w: Math.max(0, h.share) + 12 * Math.max(0, h.sipMonthly) }))
    .filter((h) => h.w > 0);
  const total = items.reduce((a, h) => a + h.w, 0);
  if (!tracks || total <= 0)
    return {
      expected: anchor,
      vol: null,
      basis: {
        anchor,
        record: null,
        own: null,
        anchorWeight: 1,
        nonFundShare: 0,
        held: false,
        funds: [],
        aboveShare: 0,
        flagAt: s.maxExpected,
        capped: s.capExpected,
      },
    };
  let expected = 0;
  let volSum = 0;
  let volW = 0;
  let recRate = 0;
  let recW = 0;
  let recYears = Infinity;
  let ownRate = 0;
  let ownW = 0;
  let ownMonths = 0;
  let anchorW = 0;
  let nonFund = 0;
  let held = false;
  const funds: FundBasis[] = [];
  for (const h of items) {
    const share = h.w / total;
    const t = tracks.get(h.assetId);
    if (!t) {
      nonFund += share;
      expected += share * s.returnShort;
      // a deposit or an account does not swing; it counts towards the spread as zero
      volW += share;
      continue;
    }
    const e = fundExpectation(t, anchor, today, s);
    expected += share * e.rate;
    held ||= e.held;
    const months = t.startedOn ? Math.round(yearsBetween(t.startedOn, today) * 12) : 0;
    funds.push({
      assetId: h.assetId,
      share,
      rate: e.rate,
      raw: e.raw,
      record: e.weights.record > 0 && t.record ? t.record : null,
      own: e.weights.own > 0 && t.xirr !== null ? { rate: t.xirr, months } : null,
      weights: e.weights,
      above: e.above,
      held: e.held,
    });
    anchorW += share * e.weights.anchor;
    if (t.record && e.weights.record > 0) {
      recRate += share * e.weights.record * t.record.rate;
      recW += share * e.weights.record;
      recYears = Math.min(recYears, t.record.years);
    }
    if (e.weights.own > 0 && t.xirr !== null && t.startedOn) {
      ownRate += share * e.weights.own * t.xirr;
      ownW += share * e.weights.own;
      ownMonths = Math.max(ownMonths, Math.round(yearsBetween(t.startedOn, today) * 12));
    }
    if (t.vol !== null) {
      volSum += share * t.vol;
      volW += share;
    }
  }
  const fundShare = 1 - nonFund;
  return {
    expected,
    // without any fund's price history the spread is unknown, not zero
    vol: volW > nonFund + 1e-9 ? volSum / volW : null,
    basis: {
      anchor,
      record: recW > 0 ? { rate: recRate / recW, years: recYears, weight: recW } : null,
      own: ownW > 0 ? { rate: ownRate / ownW, months: ownMonths, weight: ownW } : null,
      anchorWeight: fundShare > 0 ? anchorW : 0,
      nonFundShare: nonFund,
      held,
      funds: funds.sort((a, b) => b.share - a.share),
      aboveShare: funds.filter((f) => f.above).reduce((a, f) => a + f.share, 0),
      flagAt: s.maxExpected,
      capped: s.capExpected,
    },
  };
}

/** The standard normal distribution function (Abramowitz and Stegun 26.2.17; error under 1e-7). */
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp((-z * z) / 2);
  const p =
    d *
    t *
    (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - p : p;
}

/**
 * The years a goal's money is invested for on average: what is set aside now for the whole time, each SIP instalment for the time
 * left after it (on average half), weighted by the rupees.
 */
export function effectiveYears(lump: number, monthly: number, years: number): number {
  if (years <= 0) return 0;
  const sip = Math.max(0, monthly) * years * 12;
  const l = Math.max(0, lump);
  return l + sip > 0 ? (l * years + sip * (years / 2)) / (l + sip) : years;
}

export interface ReturnRange {
  /** the 10th percentile of the yearly rate over the horizon */
  cautious: number;
  /** the 90th percentile */
  hopeful: number;
}

/** The cautious and hopeful yearly rates over `years`, from the expected rate and the volatility; null without a volatility. */
export function returnRange(
  expected: number,
  vol: number | null,
  years: number,
): ReturnRange | null {
  if (vol === null || !(years > 0)) return null;
  // the expected rate is a compound (median) rate, as a track record is: the log rate is centred on it
  const sd = vol / Math.sqrt(Math.max(1, years));
  const m = Math.log(1 + expected);
  const z = 1.2815515655446004;
  return { cautious: Math.exp(m - z * sd) - 1, hopeful: Math.exp(m + z * sd) - 1 };
}

/**
 * The chance the yearly rate earned over `years` is at least `needed`: 1 when nothing is needed beyond what is set aside, 0 when
 * the need is out of reach, and from the normal distribution of log returns otherwise. Null without a volatility.
 */
export function chanceToHit(
  expected: number,
  vol: number | null,
  needed: number | null,
  years: number,
): number | null {
  if (needed === null) return 0;
  if (vol === null || !(years > 0)) return null;
  if (vol <= 1e-9) return expected >= needed ? 1 : 0;
  const sd = vol / Math.sqrt(Math.max(1, years));
  const m = Math.log(1 + expected);
  return 1 - normalCdf((Math.log(1 + needed) - m) / sd);
}
