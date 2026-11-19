import { describe, expect, it } from 'vitest';
import {
  chanceToHit,
  DEFAULT_GOAL_ASSUMPTIONS,
  effectiveYears,
  fundExpectation,
  goalForecast,
  goalOutlook,
  projectGoal,
  normalCdf,
  returnRange,
  schemeTrack,
  type FundTrack,
  type GoalPlan,
} from '../src';

const S = DEFAULT_GOAL_ASSUMPTIONS;
const TODAY = '2026-11-18';

describe("a fund's expected return", () => {
  it('blends the scheme record, the own return and the anchor by how far each is trusted', () => {
    const t: FundTrack = {
      xirr: 0.2,
      startedOn: '2023-11-18', // 36 months: own weight 0.2 × 36/60 = 0.12
      record: { rate: 0.16, years: 5 }, // record weight 0.5 × 5/10 = 0.25
      vol: 0.18,
    };
    const e = fundExpectation(t, 0.1, TODAY, S);
    expect(e.weights.record).toBeCloseTo(0.25, 9);
    expect(e.weights.own).toBeCloseTo(0.12, 2);
    expect(e.weights.anchor).toBeCloseTo(0.63, 2);
    expect(e.rate).toBeCloseTo(0.25 * 0.16 + e.weights.own * 0.2 + e.weights.anchor * 0.1, 9);
    expect(e.held).toBe(false);
  });

  it('a hot record is flagged, not held, by default; held at the level only when the ceiling is on', () => {
    const track = {
      xirr: 0.6,
      startedOn: '2016-01-01',
      record: { rate: 0.6, years: 12 },
      vol: 0.3,
    };
    const free = fundExpectation(track, 0.1, TODAY, S);
    expect(S.capExpected).toBe(false);
    expect(free.rate).toBeCloseTo(0.5 * 0.6 + 0.2 * 0.6 + 0.3 * 0.1, 9);
    expect(free.held).toBe(false);
    expect(free.above).toBe(true);
    const hot = fundExpectation(track, 0.1, TODAY, { ...S, capExpected: true });
    expect(hot.rate).toBe(S.maxExpected);
    expect(hot.raw).toBeCloseTo(free.rate, 9);
    expect(hot.held).toBe(true);
    expect(fundExpectation(undefined, 0.1, TODAY, S).rate).toBe(0.1);
  });
});

describe("a goal's forecast", () => {
  const tracks = new Map<string, FundTrack>([
    ['eq', { xirr: 0.14, startedOn: '2025-09-18', record: { rate: 0.15, years: 5 }, vol: 0.2 }],
  ]);

  it('weights holdings by what they hold plus a year of SIP; a deposit earns the short anchor and does not swing', () => {
    const f = goalForecast(
      [
        { assetId: 'eq', share: 600_000, sipMonthly: 50_000 },
        { assetId: 'fd', share: 600_000, sipMonthly: 0 },
      ],
      tracks,
      0.1,
      TODAY,
      S,
    );
    const eq = fundExpectation(tracks.get('eq'), 0.1, TODAY, S).rate;
    // the fund holds ₹6 L and takes ₹50,000 a month (₹6 L a year): two thirds of the weight
    expect(f.expected).toBeCloseTo((2 / 3) * eq + (1 / 3) * S.returnShort, 9);
    expect(f.vol).toBeCloseTo((2 / 3) * 0.2, 9);
    expect(f.basis.nonFundShare).toBeCloseTo(1 / 3, 9);
    expect(f.basis.record!.rate).toBeCloseTo(0.15, 9);
    expect(f.basis.own!.months).toBe(14);
  });

  it('lists each fund with its expected return, biggest first, and the share of the goal in funds above the flag level', () => {
    const t2 = new Map<string, FundTrack>([
      ...tracks,
      ['hot', { xirr: 0.3, startedOn: '2020-01-01', record: { rate: 0.28, years: 10 }, vol: 0.25 }],
    ]);
    const f = goalForecast(
      [
        { assetId: 'eq', share: 300_000, sipMonthly: 0 },
        { assetId: 'hot', share: 900_000, sipMonthly: 0 },
      ],
      t2,
      0.1,
      TODAY,
      S,
    );
    expect(f.basis.funds.map((x) => x.assetId)).toEqual(['hot', 'eq']);
    const hot = f.basis.funds[0]!;
    expect(hot.rate).toBeCloseTo(0.5 * 0.28 + 0.2 * 0.3 + 0.3 * 0.1, 9);
    expect(hot.above).toBe(true);
    expect(hot.held).toBe(false);
    expect(hot.record).toEqual({ rate: 0.28, years: 10 });
    expect(f.basis.aboveShare).toBeCloseTo(0.75, 9);
    expect(f.basis.flagAt).toBe(S.maxExpected);
    expect(f.basis.capped).toBe(false);
    // with the ceiling on, the same fund is held at the level and the goal's expected return falls
    const capped = goalForecast(
      [
        { assetId: 'eq', share: 300_000, sipMonthly: 0 },
        { assetId: 'hot', share: 900_000, sipMonthly: 0 },
      ],
      t2,
      0.1,
      TODAY,
      { ...S, capExpected: true },
    );
    expect(capped.basis.funds[0]!.rate).toBe(S.maxExpected);
    expect(capped.expected).toBeLessThan(f.expected);
  });

  it('without tracks it is the anchor with an unknown swing', () => {
    const f = goalForecast([{ assetId: 'eq', share: 1, sipMonthly: 0 }], undefined, 0.08, TODAY, S);
    expect(f.expected).toBe(0.08);
    expect(f.vol).toBeNull();
  });
});

describe('range and chance', () => {
  it('the normal distribution function is right at known points', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 6);
    expect(normalCdf(1.2815515655)).toBeCloseTo(0.9, 5);
    expect(normalCdf(-1.959964)).toBeCloseTo(0.025, 5);
  });

  it('the range narrows with time and is centred on the expected compound rate', () => {
    const r5 = returnRange(0.12, 0.18, 5)!;
    const r20 = returnRange(0.12, 0.18, 20)!;
    expect(r5.cautious).toBeLessThan(r20.cautious);
    expect(r5.hopeful).toBeGreaterThan(r20.hopeful);
    // the geometric middle of the two is the expected rate
    expect(Math.sqrt((1 + r20.cautious) * (1 + r20.hopeful)) - 1).toBeCloseTo(0.12, 9);
    expect(returnRange(0.12, null, 5)).toBeNull();
  });

  it('needing exactly the expected rate is an even chance; more is less; out of reach is none', () => {
    expect(chanceToHit(0.12, 0.18, 0.12, 10)).toBeCloseTo(0.5, 6);
    expect(chanceToHit(0.12, 0.18, 0.16, 10)!).toBeLessThan(0.5);
    expect(chanceToHit(0.12, 0.18, 0.05, 10)!).toBeGreaterThan(0.85);
    expect(chanceToHit(0.12, 0.18, null, 10)).toBe(0);
    expect(chanceToHit(0.065, 0, 0.06, 3)).toBe(1);
    expect(chanceToHit(0.12, null, 0.1, 10)).toBeNull();
  });

  it('SIP money is invested for half the time on average', () => {
    expect(effectiveYears(100, 0, 10)).toBe(10);
    expect(effectiveYears(0, 1000, 10)).toBe(5);
    expect(effectiveYears(120_000, 1000, 10)).toBeCloseTo(7.5, 9);
  });
});

describe('the scheme record from published prices', () => {
  it('takes the longest full span and the volatility of monthly returns', () => {
    // six years of prices growing 12% a year with a monthly wobble
    const navs = [];
    for (let m = 0; m <= 72; m++) {
      const d = new Date(Date.UTC(2020, 10, 18));
      d.setUTCMonth(d.getUTCMonth() + m);
      const wobble = m % 2 === 0 ? 1.03 : 0.97;
      navs.push({
        date: d.toISOString().slice(0, 10),
        value: 10 * Math.pow(1.12, m / 12) * wobble,
      });
    }
    const t = schemeTrack(navs, TODAY, { gapDays: 10, volMonths: 60, minMonths: 12 });
    expect(t.record!.years).toBeGreaterThanOrEqual(5);
    expect(t.record!.rate).toBeGreaterThan(0.1);
    expect(t.record!.rate).toBeLessThan(0.14);
    expect(t.vol!).toBeGreaterThan(0.1);
  });
});

describe('the goal outlook', () => {
  const anchorPlan: GoalPlan = {
    targetToday: 10_000_000,
    targetDate: '2041-11-18',
    inflation: 0.09,
    allocatedNow: 1_000_000,
    monthlyContribution: 50_000,
    annualReturn: 0.1,
    today: TODAY,
  };

  it('projects at the evidence-based return and gives a chance and a volatility-based range', () => {
    const tracks = new Map<string, FundTrack>([
      ['eq', { xirr: 0.14, startedOn: '2025-09-18', record: { rate: 0.15, years: 8 }, vol: 0.18 }],
    ]);
    const o = goalOutlook(
      anchorPlan,
      [{ assetId: 'eq', share: 1_000_000, sipMonthly: 50_000 }],
      tracks,
      S,
    );
    expect(o.plan.annualReturn).toBeGreaterThan(0.1);
    expect(o.plan.annualReturn).toBe(o.forecast.expected);
    expect(o.chance!).toBeGreaterThan(0);
    expect(o.chance!).toBeLessThan(1);
    const kinds = o.whatIf!.scenarios.map((r) => r.kind);
    expect(kinds).toContain('cautious');
    const cautious = o.whatIf!.scenarios.find((r) => r.kind === 'cautious')!;
    const range = returnRange(o.forecast.expected, 0.18, o.horizonYears)!;
    expect(cautious.rate).toBeCloseTo(range.cautious, 9);
  });

  it('with a fund expected above the flag level, shows the goal with that fund held at the level', () => {
    const tracks = new Map<string, FundTrack>([
      ['hot', { xirr: 0.25, startedOn: '2016-01-01', record: { rate: 0.24, years: 10 }, vol: 0.2 }],
    ]);
    const holdings = [{ assetId: 'hot', share: 1_000_000, sipMonthly: 50_000 }];
    const o = goalOutlook(anchorPlan, holdings, tracks, S);
    expect(o.plan.annualReturn).toBeGreaterThan(S.maxExpected);
    expect(o.ifAtFlag!.expected).toBeCloseTo(S.maxExpected, 9);
    expect(o.ifAtFlag!.projected!).toBeLessThan(projectGoal(o.plan).projectedValue!);
    // with the ceiling on, there is nothing above the level to show
    expect(
      goalOutlook(anchorPlan, holdings, tracks, { ...S, capExpected: true }).ifAtFlag,
    ).toBeNull();
  });

  it('without tracks the anchor is used and the chance is unknown', () => {
    const o = goalOutlook(anchorPlan, [{ assetId: 'eq', share: 1, sipMonthly: 1 }], undefined, S);
    expect(o.plan.annualReturn).toBe(0.1);
    expect(o.chance).toBeNull();
  });
});
