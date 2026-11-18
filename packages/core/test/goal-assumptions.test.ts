import { describe, expect, it } from 'vitest';
import {
  configFromJson,
  DEFAULT_CONFIG,
  DEFAULT_GOAL_ASSUMPTIONS,
  futureValue,
  goalFundsReturn,
  goalPace,
  goalWhatIf,
  projectGoal,
  returnFor,
  summariseGoals,
  type GoalPlan,
} from '../src';

describe('goal assumptions', () => {
  it('the return by horizon comes from the assumptions, with the old figures as defaults', () => {
    expect(returnFor(10)).toBe(0.1);
    expect(returnFor(5)).toBe(0.08);
    expect(returnFor(2)).toBe(0.065);
    const a = { returnLong: 0.12, returnMid: 0.09, returnShort: 0.07 };
    expect(returnFor(8, a)).toBe(0.12);
    expect(returnFor(4, a)).toBe(0.09);
    expect(returnFor(3.9, a)).toBe(0.07);
  });

  it('settings read the goals section, keep defaults for missing values and clamp nonsense', () => {
    expect(DEFAULT_CONFIG.goals).toEqual(DEFAULT_GOAL_ASSUMPTIONS);
    const c = configFromJson({ goals: { returnLong: 0.12, sipStepUp: 0.1, returnMid: 'x' } });
    expect(c.goals).toEqual({
      ...DEFAULT_GOAL_ASSUMPTIONS,
      returnLong: 0.12,
      sipStepUp: 0.1,
    });
    expect(configFromJson({ goals: { returnLong: 5 } }).goals.returnLong).toBe(0.1);
    expect(configFromJson({}).goals).toEqual(DEFAULT_GOAL_ASSUMPTIONS);
  });
});

describe('a yearly SIP raise', () => {
  it('with no raise the value is the level SIP figure', () => {
    expect(futureValue(1000, 500, 0.1, 120, 0)).toBeCloseTo(futureValue(1000, 500, 0.1, 120), 6);
  });

  it('matches a month-by-month count, the amount raised every twelve months', () => {
    const r = Math.pow(1.1, 1 / 12) - 1;
    let v = 50_000;
    for (let m = 0; m < 30; m++) v = (v + 10_000 * Math.pow(1.1, Math.floor(m / 12))) * (1 + r);
    expect(futureValue(50_000, 10_000, 0.1, 30, 0.1)).toBeCloseTo(v, 4);
  });

  it('at no growth it is the sum of the raised instalments', () => {
    // 12 × 100 + 12 × 110 + 6 × 121
    expect(futureValue(0, 100, 0, 30, 0.1)).toBeCloseTo(1200 + 1320 + 726, 6);
  });

  it('a goal short on a level SIP can be on track with a raise, and the extra a month closes the gap exactly', () => {
    const plan: GoalPlan = {
      targetToday: 10_000_000,
      targetDate: '2041-11-18',
      inflation: 0.09,
      allocatedNow: 1_000_000,
      monthlyContribution: 50_000,
      annualReturn: 0.1,
      today: '2026-11-18',
    };
    const level = projectGoal(plan);
    expect(level.status).toBe('shortfall');
    const raised = projectGoal({ ...plan, sipStepUp: 0.1 });
    expect(raised.projectedValue!).toBeGreaterThan(level.projectedValue!);
    expect(raised.status).toBe('on_track');
    // a smaller raise still short: the extra a month, raised the same way, closes it
    const some = projectGoal({ ...plan, sipStepUp: 0.03 });
    expect(some.status).toBe('shortfall');
    const closed = projectGoal({
      ...plan,
      sipStepUp: 0.03,
      monthlyContribution: plan.monthlyContribution + some.requiredMonthlyExtra!,
    });
    expect(closed.gap!).toBeCloseTo(0, 2);
    // and the pace reaches it no later than the level one
    const p0 = goalPace(plan);
    const p1 = goalPace({ ...plan, sipStepUp: 0.1 });
    expect(p1.reachOn! <= p0.reachOn!).toBe(true);
  });

  it('summariseGoals uses the assumptions it is given', () => {
    const base = {
      goals: [
        {
          id: 'g',
          name: 'College',
          kind: 'education',
          targetAmount: 5_000_000,
          targetDate: '2040-06-01',
          inflationRate: null,
        },
      ],
      allocations: [{ goalId: 'g', assetId: 'f', method: 'percent' as const, value: 100 }],
      values: new Map([['f', 500_000]]),
      sips: new Map([['f', 20_000]]),
      today: '2026-11-18',
    };
    const plain = summariseGoals(base)[0]!;
    if (!plain.plan) throw new Error('no plan');
    expect(plain.plan.annualReturn).toBe(0.1);
    expect(plain.plan.sipStepUp).toBe(0);
    const set = summariseGoals({
      ...base,
      assumptions: {
        ...DEFAULT_GOAL_ASSUMPTIONS,
        returnLong: 0.12,
        returnMid: 0.09,
        returnShort: 0.07,
        sipStepUp: 0.1,
      },
    })[0]!;
    if (!set.plan) throw new Error('no plan');
    expect(set.plan.annualReturn).toBe(0.12);
    expect(set.plan.sipStepUp).toBe(0.1);
    expect(set.proj.projectedValue!).toBeGreaterThan(plain.proj.projectedValue!);
  });
});

describe('what a goal takes', () => {
  const plan: GoalPlan = {
    targetToday: 10_000_000,
    targetDate: '2041-11-18',
    inflation: 0.09,
    allocatedNow: 1_000_000,
    monthlyContribution: 50_000,
    annualReturn: 0.1,
    today: '2026-11-18',
  };

  it('the return needed lands the money exactly on the cost', () => {
    const w = goalWhatIf(plan, { spread: 0.02, actualReturn: null })!;
    expect(w.neededReturn!).toBeGreaterThan(0.1);
    const at = projectGoal({ ...plan, annualReturn: w.neededReturn! });
    expect(at.projectedValue! / at.futureCost!).toBeCloseTo(1, 6);
  });

  it('the yearly SIP raise needed lands it too, and is between 3% and 10% here', () => {
    const w = goalWhatIf(plan, { spread: 0.02, actualReturn: null })!;
    expect(w.neededStepUp!).toBeGreaterThan(0.03);
    expect(w.neededStepUp!).toBeLessThan(0.1);
    const at = projectGoal({ ...plan, sipStepUp: w.neededStepUp! });
    expect(at.projectedValue! / at.futureCost!).toBeCloseTo(1, 6);
  });

  it('the table runs cautious, assumed, hopeful, the funds so far and the needed return, lowest first', () => {
    const w = goalWhatIf(plan, { spread: 0.02, actualReturn: 0.15 })!;
    expect(w.scenarios.map((r) => r.kind)).toEqual([
      'cautious',
      'assumed',
      'hopeful',
      'needed',
      'actual',
    ]);
    expect(w.scenarios.find((r) => r.kind === 'needed')!.hits).toBe(true);
    expect(w.scenarios.find((r) => r.kind === 'assumed')!.hits).toBe(false);
    expect(w.atActual!.hits).toBe(true);
    for (let i = 1; i < w.scenarios.length; i++)
      expect(w.scenarios[i]!.projected).toBeGreaterThan(w.scenarios[i - 1]!.projected);
  });

  it('a goal already on track needs no more than it has; no SIP means no raise; out of reach is null', () => {
    const rich = goalWhatIf(
      { ...plan, allocatedNow: 40_000_000 },
      { spread: 0.02, actualReturn: null },
    )!;
    expect(rich.neededReturn!).toBeLessThan(0.1);
    expect(rich.scenarios.every((r) => r.hits)).toBe(true);
    const noSip = goalWhatIf(
      { ...plan, monthlyContribution: 0 },
      { spread: 0.02, actualReturn: null },
    )!;
    expect(noSip.neededStepUp).toBeNull();
    const tiny = goalWhatIf(
      { ...plan, allocatedNow: 0, monthlyContribution: 10, targetDate: '2027-11-18' },
      { spread: 0.02, actualReturn: null },
    )!;
    expect(tiny.neededReturn).toBeNull();
    expect(tiny.neededStepUp).toBeNull();
    expect(
      goalWhatIf({ ...plan, targetToday: null }, { spread: 0.02, actualReturn: null }),
    ).toBeNull();
  });

  it("the funds' return so far is weighted by the goal's share, over the oldest fund's months", () => {
    const r = goalFundsReturn(
      [
        { share: 300_000, xirr: 0.2, startedOn: '2025-11-04' },
        { share: 100_000, xirr: 0.1, startedOn: '2024-11-18' },
        { share: 50_000, xirr: null, startedOn: '2020-01-01' },
      ],
      '2026-11-18',
    )!;
    expect(r.rate).toBeCloseTo(0.175, 9);
    expect(r.months).toBe(24);
    expect(goalFundsReturn([{ share: 1, xirr: null, startedOn: null }], '2026-11-18')).toBeNull();
  });
});
