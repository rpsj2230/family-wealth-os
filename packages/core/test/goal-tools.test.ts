import { describe, expect, it } from 'vitest';
import {
  configFromJson,
  goalHistoryFrom,
  historyChange,
  moneyIdeas,
  planChance,
  projectGoal,
  recordGoalHistory,
  withMoney,
  type GoalPlan,
} from '../src';

const TODAY = '2026-11-19';
const plan: GoalPlan = {
  targetToday: 6_000_000,
  targetDate: '2036-11-19',
  inflation: 0.09,
  allocatedNow: 1_500_000,
  monthlyContribution: 25_000,
  annualReturn: 0.12,
  today: TODAY,
  glide: { startYears: 5, endShare: 0.2, safeReturn: 0.065 },
  tax: { rate: 0.13, exemption: 125_000, basisNow: 1_200_000, exitLoad: 0.01 },
};

describe('planChance', () => {
  it('agrees with the projection and rises with more money a month', () => {
    const a = planChance(plan, 0.16);
    expect(a.projected).toBeCloseTo(projectGoal(plan).projectedValue!, 6);
    const b = planChance({ ...plan, monthlyContribution: 60_000 }, 0.16);
    expect(b.chance!).toBeGreaterThan(a.chance!);
    expect(b.gap!).toBeLessThan(a.gap!);
    expect(planChance({ ...plan, targetToday: null }, 0.16).chance).toBeNull();
  });
});

describe('money that could go to a goal', () => {
  it('money today adds in full; money later counts for less', () => {
    const now = withMoney(plan, 500_000, null);
    expect(now.allocatedNow).toBe(2_000_000);
    expect(now.tax!.basisNow).toBe(1_700_000);
    const later = withMoney(plan, 500_000, '2027-11-19');
    expect(Math.abs(later.allocatedNow - plan.allocatedNow - 500_000 / 1.12)).toBeLessThan(100);
  });

  it('suggests each sum for the behind goal it helps most, and never for a goal past before the money is free', () => {
    const goals = [
      { id: 'a', name: 'College', plan, vol: 0.16, behind: true },
      {
        id: 'b',
        name: 'Car',
        plan: { ...plan, targetToday: 800_000, targetDate: '2027-06-01', allocatedNow: 700_000 },
        vol: 0.05,
        behind: true,
      },
      { id: 'c', name: 'Done', plan, vol: 0.16, behind: false },
    ];
    const ideas = moneyIdeas(
      [
        { key: 'fd1', label: 'FD matures', amount: 400_000, on: '2027-02-01', href: '/x' },
        { key: 'late', label: 'Late FD', amount: 400_000, on: '2040-01-01', href: '/y' },
      ],
      goals,
    );
    expect(ideas).toHaveLength(1);
    expect(ideas[0]!.source.key).toBe('fd1');
    expect(['a', 'b']).toContain(ideas[0]!.goalId);
    expect(ideas[0]!.after.chance!).toBeGreaterThan(ideas[0]!.before.chance!);
    expect(
      moneyIdeas([{ key: 'x', label: 'x', amount: 1, on: null, href: '/' }], [goals[2]!]),
    ).toEqual([]);
  });
});

describe('progress history', () => {
  it('records one reading a month per goal, replaces this month, drops goals gone, keeps the newest months', () => {
    let h = recordGoalHistory(
      {},
      [{ id: 'a', chance: 0.4, pct: 0.7, saved: 100 }],
      '2026-10-05',
      3,
    ).history;
    h = recordGoalHistory(
      h,
      [{ id: 'a', chance: 0.45, pct: 0.72, saved: 110 }],
      '2026-11-01',
      3,
    ).history;
    const again = recordGoalHistory(
      h,
      [{ id: 'a', chance: 0.5, pct: 0.75, saved: 120 }],
      '2026-11-19',
      3,
    );
    expect(again.changed).toBe(true);
    expect(again.history.a!.map((p) => p.m)).toEqual(['2026-10', '2026-11']);
    expect(again.history.a![1]!.chance).toBe(0.5);
    const same = recordGoalHistory(
      again.history,
      [{ id: 'a', chance: 0.5, pct: 0.75, saved: 120 }],
      '2026-11-20',
      3,
    );
    expect(same.changed).toBe(false);
    let k = again.history;
    for (const m of ['2026-12-01', '2027-01-01', '2027-02-01'])
      k = recordGoalHistory(k, [{ id: 'a', chance: 0.5, pct: 0.75, saved: 1 }], m, 3).history;
    expect(k.a!.map((p) => p.m)).toEqual(['2026-12', '2027-01', '2027-02']);
    expect(
      recordGoalHistory(k, [{ id: 'b', chance: null, pct: null, saved: 0 }], '2027-02-02', 3)
        .history.a,
    ).toBeUndefined();
  });

  it('says how the chance moved since the month before', () => {
    const c = historyChange(
      [
        { m: '2026-09', chance: 0.3, pct: 0.6, saved: 1 },
        { m: '2026-10', chance: 0.4, pct: 0.7, saved: 1 },
        { m: '2026-11', chance: 0.45, pct: 0.68, saved: 1 },
      ],
      '2026-11-19',
    )!;
    expect(c.since).toBe('2026-10');
    expect(c.chance).toBeCloseTo(0.05, 9);
    expect(c.pct).toBeCloseTo(-0.02, 9);
    expect(
      historyChange([{ m: '2026-11', chance: 0.4, pct: 0.7, saved: 1 }], '2026-11-19'),
    ).toBeNull();
  });

  it('a saved history is read back checked, and survives the settings document', () => {
    expect(
      goalHistoryFrom({ a: [{ m: '2026-11', chance: 0.4, pct: 'x' }, { m: 'bad' }], b: 'no' }),
    ).toEqual({
      a: [{ m: '2026-11', chance: 0.4, pct: null, saved: 0 }],
    });
    const raw = { goalHistory: { a: [{ m: '2026-11', chance: 0.4, pct: 0.7, saved: 5 }] } };
    expect(configFromJson(raw).goalHistory).toEqual(raw.goalHistory);
    expect(configFromJson({}).goalHistory).toEqual({});
  });
});

describe('the trend reaches the goal summary and the e-mail', () => {
  it('compares this month with the saved reading of the month before', async () => {
    const { summariseGoals, goalCard } = await import('../src');
    const base = {
      goals: [
        {
          id: 'g',
          name: 'College',
          kind: 'education',
          targetAmount: 3_000_000,
          targetDate: '2036-11-19',
          inflationRate: null,
        },
      ],
      allocations: [{ goalId: 'g', assetId: 'f', method: 'percent' as const, value: 100 }],
      values: new Map([['f', 900_000]]),
      sips: new Map([['f', 15_000]]),
      fundReturns: new Map([
        ['f', { xirr: 0.12, startedOn: '2022-01-01', record: { rate: 0.13, years: 5 }, vol: 0.16 }],
      ]),
      today: TODAY,
    };
    const now = summariseGoals(base)[0]!;
    const s = summariseGoals({
      ...base,
      history: { g: [{ m: '2026-10', chance: now.chance! - 0.05, pct: 0.5, saved: 800_000 }] },
    })[0]!;
    expect(s.history!.map((p) => p.m)).toEqual(['2026-10', '2026-11']);
    expect(s.trend!.since).toBe('2026-10');
    expect(s.trend!.chance).toBeCloseTo(0.05, 2);
    const card = goalCard(s, 0.1);
    expect(card.returns!.chanceMove).toEqual({ by: s.trend!.chance, since: '2026-10' });
  });
});

describe('money ideas in the goal summary', () => {
  it('puts a deposit maturing soon and free fund money to the goal behind, with an alert for the deposit', async () => {
    const { summariseGoals } = await import('../src');
    const [g] = summariseGoals({
      goals: [
        {
          id: 'g',
          name: 'College',
          kind: 'education',
          targetAmount: 5_000_000,
          targetDate: '2034-11-19',
          inflationRate: null,
        },
      ],
      allocations: [{ goalId: 'g', assetId: 'f', method: 'percent' as const, value: 50 }],
      values: new Map([
        ['f', 2_000_000],
        ['fd', 600_000],
        ['tiny', 10_000],
      ]),
      sips: new Map([['f', 20_000]]),
      fundReturns: new Map([
        ['f', { xirr: 0.12, startedOn: '2022-01-01', record: { rate: 0.13, years: 5 }, vol: 0.16 }],
      ]),
      spare: {
        deposits: [
          {
            assetId: 'fd',
            label: 'HDFC FD-1234',
            deposit: {
              principal: 500_000,
              rate: 0.07,
              booked_on: '2025-01-10',
              maturity_on: '2026-12-10',
              compounding: 'quarterly',
              bank_maturity_amount: null,
            },
          },
        ],
        funds: [
          { assetId: 'f', label: 'Sample Flexi Cap' },
          { assetId: 'tiny', label: 'Tiny Fund' },
        ],
      },
      today: TODAY,
    });
    expect(g!.proj.status).toBe('shortfall');
    const keys = g!.ideas!.map((x) => x.source.key).sort();
    expect(keys).toEqual(['fd-fd', 'fund-f']);
    const fund = g!.ideas!.find((x) => x.source.key === 'fund-f')!;
    expect(fund.source.amount).toBeCloseTo(1_000_000, 0);
    expect(fund.after.chance!).toBeGreaterThan(fund.before.chance!);
    const alert = g!.alerts!.find((a) => a.key === 'goal-idea-g-fd-fd')!;
    expect(alert.text).toMatch(
      /HDFC FD-1234, maturing 10 Dec 2026: ₹[\d.]+ L towards College would lift its chance from \d+% to \d+%/,
    );
    expect(g!.alerts!.some((a) => a.key.includes('fund-f'))).toBe(false);
  });
});
