import { describe, expect, it } from 'vitest';
import { goalProgress, goalsOverview } from '../src/goal-card';
import { projectGoal } from '../src/goals';

const plan = {
  targetToday: 1_000_000,
  targetDate: '2031-01-01',
  inflation: 0.06,
  annualReturn: 0.1,
  today: '2026-01-01',
};

describe('goalProgress', () => {
  it('a short goal: collected, left, achieved share and the shortfall at this pace', () => {
    const g = { ...plan, allocatedNow: 250_000, monthlyContribution: 2_000 };
    const r = goalProgress({
      targetToday: g.targetToday,
      allocated: 250_000,
      proj: projectGoal(g),
    });
    expect(r.collected).toBe(250_000);
    expect(r.left).toBe(750_000);
    expect(r.achievedPct).toBeCloseTo(25);
    expect(r.verdict).toBe('miss');
    expect(r.margin!).toBeLessThan(0);
    expect(r.marginToday!).toBeLessThan(0);
    expect(r.projected! - r.costThen!).toBeCloseTo(r.margin!);
    expect(r.projectedPct!).toBeLessThan(100);
  });

  it('a goal ahead of its target: nothing left, over 100% achieved, a margin to spare', () => {
    const g = { ...plan, allocatedNow: 1_200_000, monthlyContribution: 0 };
    const r = goalProgress({
      targetToday: g.targetToday,
      allocated: 1_200_000,
      proj: projectGoal(g),
    });
    expect(r.left).toBe(0);
    expect(r.achievedPct).toBeCloseTo(120);
    expect(r.verdict).toBe('hit');
    expect(r.margin!).toBeGreaterThan(0);
  });

  it('no target: nothing to compare, and no verdict', () => {
    const g = { ...plan, targetToday: null, allocatedNow: 50_000, monthlyContribution: 0 };
    const r = goalProgress({ targetToday: null, allocated: 50_000, proj: projectGoal(g) });
    expect(r).toMatchObject({ target: null, left: null, achievedPct: null, verdict: 'none' });
    expect(r.margin).toBeNull();
  });
});

describe('goalsOverview', () => {
  it('adds up goals with a target, counts hits and misses, and caps a goal collected past its target', () => {
    const a = goalProgress({
      targetToday: 1_000_000,
      allocated: 1_500_000,
      proj: projectGoal({ ...plan, allocatedNow: 1_500_000, monthlyContribution: 0 }),
    });
    const b = goalProgress({
      targetToday: 1_000_000,
      allocated: 200_000,
      proj: projectGoal({ ...plan, allocatedNow: 200_000, monthlyContribution: 0 }),
    });
    const c = goalProgress({
      targetToday: null,
      allocated: 90_000,
      proj: projectGoal({
        ...plan,
        targetToday: null,
        allocatedNow: 90_000,
        monthlyContribution: 0,
      }),
    });
    const o = goalsOverview([a, b, c]);
    expect(o.target).toBe(2_000_000);
    expect(o.collected).toBe(1_200_000);
    expect(o.left).toBe(800_000);
    expect(o.achievedPct).toBeCloseTo(60);
    expect(o).toMatchObject({ hit: 1, miss: 1, unset: 1 });
  });

  it('no goal with a target: no share', () => {
    expect(goalsOverview([]).achievedPct).toBeNull();
  });
});
