import { describe, expect, it } from 'vitest';
import {
  goalMonthlyReturns,
  planChance,
  projectGoal,
  seedOf,
  seededRandom,
  simulateGoal,
  summariseGoals,
  type GoalPlan,
} from '../src';

const TODAY = '2026-11-19';
const plan: GoalPlan = {
  targetToday: 5_000_000,
  targetDate: '2036-11-19',
  inflation: 0.08,
  allocatedNow: 1_500_000,
  monthlyContribution: 30_000,
  annualReturn: 0.12,
  today: TODAY,
  glide: { startYears: 5, endShare: 0.2, safeReturn: 0.065 },
  tax: { rate: 0.13, exemption: 125_000, basisNow: 1_200_000, exitLoad: 0.01 },
};
// five years of invented monthly returns with swings and one crash
const history = Array.from({ length: 60 }, (_, k) =>
  k === 30 ? -0.22 : k === 31 ? 0.12 : k % 3 === 0 ? 0.05 : k % 3 === 1 ? -0.025 : 0.012,
);

describe('the seeded generator', () => {
  it('gives the same draws for the same seed and different ones for another', () => {
    const a = seededRandom(seedOf('goal-1'));
    const b = seededRandom(seedOf('goal-1'));
    const c = seededRandom(seedOf('goal-2'));
    const xs = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(xs);
    expect(c()).not.toBe(xs[0]);
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
  });
});

describe('the goal series', () => {
  it('weights the funds month by month and needs enough history', () => {
    const a = new Map([
      ['2025-01', 0.1],
      ['2025-02', -0.1],
      ['2025-03', 0.02],
    ]);
    const b = new Map([
      ['2025-02', 0.05],
      ['2025-03', 0],
    ]);
    const s = goalMonthlyReturns(
      [
        { weight: 3, months: a },
        { weight: 1, months: b },
      ],
      3,
    )!;
    expect(s[0]).toBeCloseTo(0.1, 9);
    expect(s[1]).toBeCloseTo((3 * -0.1 + 0.05) / 4, 9);
    expect(goalMonthlyReturns([{ weight: 1, months: b }], 3)).toBeNull();
  });
});

describe('the simulation', () => {
  it('is centred on the expected return: its middle is close to the steady projection', () => {
    const r = simulateGoal(plan, history, { runs: 2000, seed: 7 })!;
    const steady = projectGoal(plan).projectedValue!;
    expect(r.runs).toBe(2000);
    expect(r.historyMonths).toBe(60);
    expect(Math.abs(r.p50 / steady - 1)).toBeLessThan(0.08);
    expect(r.p10).toBeLessThan(r.p50);
    expect(r.p90).toBeGreaterThan(r.p50);
    expect(r.chance).toBeGreaterThanOrEqual(0);
    expect(r.chance).toBeLessThanOrEqual(1);
  });

  it('is repeatable with the same seed, and more money a month raises the chance', () => {
    const a = simulateGoal(plan, history, { runs: 500, seed: 11 })!;
    const b = simulateGoal(plan, history, { runs: 500, seed: 11 })!;
    expect(b).toEqual(a);
    const more = simulateGoal({ ...plan, monthlyContribution: 80_000 }, history, {
      runs: 500,
      seed: 11,
    })!;
    expect(more.chance).toBeGreaterThan(a.chance);
  });

  it('a bigger swing in history widens the spread of outcomes', () => {
    const calm = history.map((r) => r * 0.3);
    const wide = simulateGoal(plan, history, { runs: 1000, seed: 3 })!;
    const narrow = simulateGoal(plan, calm, { runs: 1000, seed: 3 })!;
    expect(wide.p90 - wide.p10).toBeGreaterThan(narrow.p90 - narrow.p10);
  });

  it('gives yearly bands from today to the date, and none without a date', () => {
    const r = simulateGoal(plan, history, { runs: 300, seed: 1 })!;
    expect(r.bands[0]!.month).toBe(0);
    expect(r.bands[0]!.p10).toBe(plan.allocatedNow);
    expect(r.bands[r.bands.length - 1]!.month).toBe(120);
    expect(simulateGoal({ ...plan, targetDate: null }, history, { runs: 10, seed: 1 })).toBeNull();
  });

  it('planChance runs the same simulation when given one', () => {
    const sim = { monthly: history, runs: 400, seed: 5 };
    expect(planChance(plan, 0.16, 0.02, sim).chance).toBe(simulateGoal(plan, history, sim)!.chance);
  });
});

describe('the goal summary uses the simulation when the funds have the history', () => {
  it('takes the chance, the band and the cautious and hopeful returns from it', () => {
    const months = Object.fromEntries(
      history.map((r, k) => {
        const d = new Date(Date.UTC(2021, 10 + k, 1));
        return [d.toISOString().slice(0, 7), r];
      }),
    );
    const [g] = summariseGoals({
      goals: [
        {
          id: 'g',
          name: 'College',
          kind: 'education',
          targetAmount: 5_000_000,
          targetDate: '2036-11-19',
          inflationRate: 0.08,
        },
      ],
      allocations: [{ goalId: 'g', assetId: 'f', method: 'percent' as const, value: 100 }],
      values: new Map([['f', 1_500_000]]),
      sips: new Map([['f', 30_000]]),
      fundReturns: new Map([
        [
          'f',
          {
            xirr: 0.12,
            startedOn: '2021-11-01',
            record: { rate: 0.13, years: 5 },
            vol: 0.16,
            monthly: months,
          },
        ],
      ]),
      today: TODAY,
    });
    expect(g!.sim).toEqual({ runs: 1000, historyMonths: 60 });
    expect(g!.simInput!.monthly).toHaveLength(60);
    const scen = g!.whatIf!.scenarios;
    const cautious = scen.find((r) => r.kind === 'cautious')!;
    const hopeful = scen.find((r) => r.kind === 'hopeful')!;
    expect(cautious.rate).toBeLessThan(g!.plan!.annualReturn);
    expect(hopeful.rate).toBeGreaterThan(g!.plan!.annualReturn);
    const sim = simulateGoal(g!.plan!, g!.simInput!.monthly, g!.simInput!)!;
    expect(g!.chance).toBe(sim.chance);
    expect(g!.path![1]!.low).toBe(sim.bands[1]!.p10);
  });
});

describe('staged payouts', () => {
  it('a goal paid over four years needs less on the date than four years of cost in one sum, more than one year', async () => {
    const { goalCostAt } = await import('../src');
    const one = goalCostAt(plan, 10);
    const four = goalCostAt({ ...plan, payoutYears: 4 }, 10);
    expect(four).toBeGreaterThan(one / 4);
    expect(four).toBeLessThan(one * 1.1);
    // each year's quarter rises with inflation and is discounted at the end-of-glide return
    const r = 0.2 * 0.12 + 0.8 * 0.065;
    let manual = 0;
    for (let k = 0; k < 4; k++) manual += ((5_000_000 / 4) * 1.08 ** (10 + k)) / (1 + r) ** k;
    expect(four).toBeCloseTo(manual, 4);
    expect(projectGoal({ ...plan, payoutYears: 4 }).futureCost).toBeCloseTo(
      goalCostAt({ ...plan, payoutYears: 4 }, projectGoal(plan).yearsLeft!),
      4,
    );
  });
});

describe('the SIP budget split', () => {
  it('puts essential goals first, nearest first, then important, and says what is short', async () => {
    const { splitBudget } = await import('../src');
    const near = {
      ...plan,
      targetDate: '2030-11-19',
      targetToday: 2_000_000,
      allocatedNow: 500_000,
    };
    const s = splitBudget(60_000, [
      { id: 'nice', name: 'Holiday', priority: 'nice', plan: near, vol: 0.1 },
      { id: 'far', name: 'Retire', priority: 'essential', plan, vol: 0.16 },
      { id: 'near', name: 'College', priority: 'essential', plan: near, vol: 0.12 },
    ]);
    expect(s.rows.map((r) => r.id)).toEqual(['near', 'far', 'nice']);
    expect(s.rows[0]!.suggested).toBe(Math.min(s.rows[0]!.need, 60_000));
    expect(s.rows.reduce((a, r) => a + r.suggested, 0)).toBeLessThanOrEqual(60_000);
    expect(s.short).toBe(Math.max(0, s.needAll - 60_000));
    // a goal given its full need is on track
    const full = s.rows.find((r) => r.suggested === r.need && r.need > 0);
    if (full) expect(full.result.gap!).toBeLessThanOrEqual(1);
    const rich = splitBudget(10_000_000, [
      { id: 'far', name: 'Retire', priority: 'essential', plan, vol: 0.16 },
    ]);
    expect(rich.spare).toBe(10_000_000 - rich.needAll);
    expect(rich.rows[0]!.suggested).toBe(rich.rows[0]!.need);
  });
});

describe('a price history with a hole (first price, then the recent window)', () => {
  it('gives no return for the month after the hole, so years of growth never count as one month', async () => {
    const { monthlyReturns, schemeTrack, yearlyReturns } = await import('../src');
    const navs = [
      { date: '2013-01-31', value: 10 },
      ...Array.from({ length: 30 }, (_, k) => {
        const d = new Date(Date.UTC(2021, 7 + k + 1, 0));
        return { date: d.toISOString().slice(0, 10), value: 40 * 1.01 ** k };
      }),
    ];
    const months = monthlyReturns(navs, '2026-11-19');
    const after = months.find((m) => m.month === '2021-08')!;
    expect(after.ret).toBeNull();
    expect(after.partial).toBe(true);
    const whole = months.filter((m) => !m.partial && m.ret !== null);
    expect(Math.max(...whole.map((m) => m.ret as number))).toBeCloseTo(0.01, 9);
    const t = schemeTrack(navs, '2026-11-19', { gapDays: 10, volMonths: 60, minMonths: 12 });
    expect(Object.values(t.monthly!).every((r) => Math.abs(r - 0.01) < 1e-9)).toBe(true);
    expect(t.vol!).toBeLessThan(0.01);
    const y2021 = yearlyReturns(navs, '2026-11-19', 'calendar').find((y) => y.key === '2021')!;
    expect(y2021.partial).toBe(true);
    expect(y2021.ret).toBeLessThan(0.1);
  });
});

describe('the near chance and the verdict', () => {
  it('reaching 90% of the cost is likelier than reaching all of it', () => {
    const r = simulateGoal(plan, history, { runs: 1000, seed: 9, near: 0.9 })!;
    expect(r.chanceNear).toBeGreaterThanOrEqual(r.chance);
  });

  it('grades the verdict by the chance, with the thresholds from Settings', async () => {
    const { goalVerdict, DEFAULT_GOAL_ASSUMPTIONS: S } = await import('../src');
    expect(goalVerdict(0.8, 'shortfall', S).label).toBe('On track');
    expect(goalVerdict(0.55, 'shortfall', S).label).toBe('Likely');
    expect(goalVerdict(0.43, 'shortfall', S).label).toBe('Close call');
    expect(goalVerdict(0.2, 'shortfall', S).label).toBe('Likely short');
    expect(goalVerdict(null, 'on_track', S).label).toBe('On track');
    expect(goalVerdict(0.5, 'no_target', S).key).toBe('none');
  });

  it('tax is off by default', async () => {
    const { DEFAULT_CONFIG } = await import('../src');
    expect(DEFAULT_CONFIG.goals.taxAtDate).toBe(false);
  });

  it('an old saved tax switch (taxOn: true) no longer turns tax on; the new switch does', async () => {
    const { configFromJson } = await import('../src');
    expect(configFromJson({ goals: { taxOn: true } }).goals.taxAtDate).toBe(false);
    expect(configFromJson({ goals: { taxAtDate: true } }).goals.taxAtDate).toBe(true);
  });
});
