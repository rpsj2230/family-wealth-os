import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GOAL_ASSUMPTIONS,
  futureValue,
  glideCheck,
  glideShare,
  goalAlertsFor,
  goalPath,
  goalSuitability,
  goalValues,
  projectGoal,
  goalPace,
  stepUpAlert,
  summariseGoals,
  type GoalPlan,
} from '../src';

const TODAY = '2026-11-19';
const base: GoalPlan = {
  targetToday: 5_000_000,
  targetDate: '2036-11-19',
  inflation: 0.08,
  allocatedNow: 1_000_000,
  monthlyContribution: 30_000,
  annualReturn: 0.12,
  today: TODAY,
};
const glide = { startYears: 5, endShare: 0.2, safeReturn: 0.065 };
const tax = { rate: 0.125 * 1.04, exemption: 125_000, basisNow: 800_000, exitLoad: 0.01 };

describe('the glide into safer funds', () => {
  it('keeps everything in growth until the glide years, then falls in a straight line to the end share', () => {
    expect(glideShare(10, glide)).toBe(1);
    expect(glideShare(5, glide)).toBe(1);
    expect(glideShare(2.5, glide)).toBeCloseTo(0.6, 9);
    expect(glideShare(0, glide)).toBe(0.2);
    expect(glideShare(3, null)).toBe(1);
  });

  it('without a glide or tax the engine is exactly the closed form', () => {
    const v = goalValues(base, 120);
    expect(v[120]).toBeCloseTo(futureValue(1_000_000, 30_000, 0.12, 120), 4);
    expect(projectGoal(base).projectedValue).toBeCloseTo(v[120]!, 6);
  });

  it('a glide lowers the value on the date, between the all-growth and the all-safe paths', () => {
    const g = projectGoal({ ...base, glide }).projectedValue!;
    expect(g).toBeLessThan(futureValue(1_000_000, 30_000, 0.12, 120));
    expect(g).toBeGreaterThan(futureValue(1_000_000, 30_000, 0.065, 120));
  });
});

describe('tax and exit load on the date', () => {
  it('takes the cess-inclusive rate on the gain above the exemption and the load on the last year of instalments', () => {
    const p = projectGoal({ ...base, tax });
    const gross = p.grossValue!;
    const paid = 30_000 * 120;
    const expected =
      gross - tax.rate * (gross - tax.basisNow - paid - tax.exemption) - 0.01 * 360_000;
    expect(p.projectedValue).toBeCloseTo(expected, 4);
    expect(p.taxAtEnd).toBeCloseTo(gross - expected, 4);
  });

  it('the extra a month and the lump today close the after-tax gap exactly', () => {
    const plan = { ...base, targetToday: 9_000_000, glide, tax };
    const p = projectGoal(plan);
    expect(p.status).toBe('shortfall');
    const topped = projectGoal({ ...plan, monthlyContribution: 30_000 + p.requiredMonthlyExtra! });
    expect(topped.gap!).toBeCloseTo(0, 0);
    const lump = goalPace(plan).lumpToday!;
    const withLump = projectGoal({
      ...plan,
      allocatedNow: plan.allocatedNow + lump,
      tax: { ...tax, basisNow: tax.basisNow + lump },
    });
    expect(Math.abs(withLump.gap!)).toBeLessThan(50);
  });
});

describe('suitability', () => {
  const S = DEFAULT_GOAL_ASSUMPTIONS;
  const h = (assetId: string, category: never | string | null, isFund = true, share = 100) => ({
    assetId,
    name: assetId,
    share,
    category: category as never,
    isFund,
  });

  it('flags equity for money needed soon, small caps for a few years, debt for decades', () => {
    expect(goalSuitability([h('eq', 'flexi')], 2, S).map((n) => n.kind)).toEqual(['too_risky']);
    expect(goalSuitability([h('sc', 'small')], 5, S).map((n) => n.kind)).toEqual(['volatile']);
    expect(goalSuitability([h('dt', 'debt')], 15, S).map((n) => n.kind)).toEqual(['too_cautious']);
    expect(goalSuitability([h('eq', 'large'), h('dt', 'debt')], 6, S)).toEqual([]);
  });

  it('flags a long goal held mostly in deposits', () => {
    const notes = goalSuitability([h('fd', null, false, 800), h('eq', 'large', true, 200)], 15, S);
    expect(notes).toHaveLength(1);
    expect(notes[0]!.text).toMatch(/80% of this goal's money is in deposits/);
  });
});

describe('glide check and alerts', () => {
  it('works out how much to move into safer funds for the time left', () => {
    const c = glideCheck(
      [
        { assetId: 'eq', name: 'eq', share: 900_000, category: 'large', isFund: true },
        { assetId: 'fd', name: 'fd', share: 100_000, category: null, isFund: false },
      ],
      2.5,
      '2029-05-19',
      glide,
    );
    expect(c.growthNow).toBeCloseTo(0.9, 9);
    expect(c.target).toBeCloseTo(0.6, 9);
    expect(c.toMove).toBeCloseTo(300_000, 4);
    expect(c.startsOn).toBe('2024-05-19');
  });

  it('raises a chance alert, a glide alert and a suitability alert, each linking to the goal', () => {
    const a = goalAlertsFor(
      {
        id: 'g1',
        name: 'College',
        targetDate: '2029-05-19',
        behind: true,
        chance: 0.3,
        glide: { growthNow: 0.9, target: 0.6, toMove: 300_000, startsOn: '2024-05-19' },
        yearsLeft: 2.5,
        suitability: [{ assetId: 'eq', kind: 'too_risky', text: 'x' }],
      },
      DEFAULT_GOAL_ASSUMPTIONS,
    );
    expect(a.map((x) => x.key)).toEqual(['goal-chance-g1', 'goal-glide-g1', 'goal-suit-g1']);
    expect(a.every((x) => x.href === '/goals#goal-g1')).toBe(true);
    expect(a[0]!.text).toMatch(/30% chance to hit by May 2029/);
    expect(a[1]!.text).toMatch(/move about ₹3\.00 L into safer funds/);
  });

  it('stays quiet when on track, on the glide and suitable', () => {
    const a = goalAlertsFor(
      {
        id: 'g',
        name: 'G',
        targetDate: '2040-01-01',
        behind: false,
        chance: 0.8,
        glide: { growthNow: 1, target: 1, toMove: 0, startsOn: null },
        yearsLeft: 13,
        suitability: [],
      },
      DEFAULT_GOAL_ASSUMPTIONS,
    );
    expect(a).toEqual([]);
  });

  it('reminds of the yearly SIP raise only in its month and only when one is assumed', () => {
    expect(stepUpAlert({ sipStepUp: 0.1, stepUpMonth: 4 }, '2027-04-03', 150_000)!.text).toMatch(
      /Raise every SIP by 10% this month \(about ₹15,000 more a month in all\)/,
    );
    expect(stepUpAlert({ sipStepUp: 0.1, stepUpMonth: 4 }, '2027-05-03', 150_000)).toBeNull();
    expect(stepUpAlert({ sipStepUp: 0, stepUpMonth: 4 }, '2027-04-03', 150_000)).toBeNull();
  });
});

describe('the chart path', () => {
  it('runs yearly from today to the date, the band widening with time and the cost rising', () => {
    const p = goalPath({ ...base, glide }, 0.16);
    expect(p[0]!.date).toBe(TODAY);
    expect(p[p.length - 1]!.date).toBe('2036-11-19');
    expect(p).toHaveLength(11);
    expect(p[0]!.low).toBeCloseTo(p[0]!.value, 6);
    expect(p[5]!.high - p[5]!.low).toBeGreaterThan(p[1]!.high - p[1]!.low);
    // the last point is the goal's own date, with the headline's money and cost
    expect(p[10]!.cost / (5_000_000 * 1.08 ** 10)).toBeCloseTo(1, 3);
    expect(p[10]!.date).toBe(base.targetDate);
    expect(p[10]!.cost).toBeCloseTo(projectGoal({ ...base, glide }).futureCost!, 0);
    expect(p[10]!.value).toBeCloseTo(projectGoal({ ...base, glide }).projectedValue!, 0);
    expect(goalPath({ ...base, targetDate: null }, 0.16)).toEqual([]);
    // moving into safer funds stops the band widening, but does not undo what has built up (new instalments, which have not had
    // time to swing, may thin it a little)
    for (let k = 1; k < p.length; k++)
      expect(Math.log(p[k]!.high / p[k]!.low)).toBeGreaterThanOrEqual(
        Math.log(p[k - 1]!.high / p[k - 1]!.low) * 0.97,
      );
  });
});

describe('summariseGoals with the glide, tax and guidance on', () => {
  it('projects after tax with the glide, and carries suitability, alerts and the path', () => {
    const [g] = summariseGoals({
      goals: [
        {
          id: 'c',
          name: 'College',
          kind: 'education',
          targetAmount: 3_000_000,
          targetDate: '2028-11-19',
          inflationRate: null,
        },
      ],
      allocations: [{ goalId: 'c', assetId: 'sc', method: 'percent', value: 100 }],
      values: new Map([['sc', 2_000_000]]),
      sips: new Map([['sc', 20_000]]),
      fundReturns: new Map([
        [
          'sc',
          {
            xirr: 0.14,
            startedOn: '2022-01-01',
            record: { rate: 0.18, years: 5 },
            vol: 0.22,
            category: 'small',
            costRatio: 0.7,
          },
        ],
      ]),
      names: new Map([['sc', 'Sample Small Cap']]),
      // tax is off by default; this test checks the tax on the date
      assumptions: { ...DEFAULT_GOAL_ASSUMPTIONS, taxAtDate: true },
      today: TODAY,
    });
    expect(g!.plan!.glide).not.toBeNull();
    expect(g!.plan!.tax!.basisNow).toBeCloseTo(1_400_000, 6);
    expect(g!.proj.taxAtEnd!).toBeGreaterThan(0);
    expect(g!.suitability!.map((n) => n.kind)).toEqual(['too_risky']);
    expect(g!.suitability![0]!.text).toMatch(/Sample Small Cap is a growth fund/);
    expect(g!.glide!.toMove).toBeGreaterThan(0);
    expect(g!.alerts!.map((a) => a.key)).toContain('goal-glide-c');
    expect(g!.path!.length).toBeGreaterThan(1);
    // with tax on, the chart's last point (on the date) is the after-tax headline, not the money before tax
    const last = g!.path![g!.path!.length - 1]!;
    expect(last.value).toBeCloseTo(g!.proj.projectedValue!, 0);
    expect(last.cost).toBeCloseTo(g!.proj.futureCost!, 0);
  });
});
