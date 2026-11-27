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
  it('a short goal: the goal is its cost on the date, and left and achieved are measured against it', () => {
    const g = { ...plan, allocatedNow: 250_000, monthlyContribution: 2_000 };
    const proj = projectGoal(g);
    const r = goalProgress({ targetToday: g.targetToday, allocated: 250_000, proj });
    expect(r.targetIsThen).toBe(true);
    expect(r.targetToday).toBe(1_000_000);
    expect(r.target).toBeCloseTo(proj.futureCost!);
    expect(r.target!).toBeGreaterThan(1_300_000); // five years at 6% a year
    expect(r.collected).toBe(250_000);
    expect(r.left!).toBeCloseTo(r.target! - 250_000);
    expect(r.achievedPct!).toBeCloseTo((250_000 / r.target!) * 100);
    expect(r.verdict).toBe('miss');
    expect(r.margin!).toBeLessThan(0);
    expect(r.marginToday!).toBeLessThan(0);
    expect(r.projected! - r.costThen!).toBeCloseTo(r.margin!);
    expect(r.projectedPct!).toBeLessThan(100);
  });

  it('a goal ahead of its target: nothing left, over 100% achieved, a margin to spare', () => {
    const g = { ...plan, allocatedNow: 1_500_000, monthlyContribution: 0 };
    const r = goalProgress({
      targetToday: g.targetToday,
      allocated: 1_500_000,
      proj: projectGoal(g),
    });
    expect(r.left).toBe(0);
    expect(r.achievedPct!).toBeGreaterThan(100);
    expect(r.verdict).toBe('hit');
    expect(r.margin!).toBeGreaterThan(0);
  });

  it('a target with no date: the goal is the typed figure', () => {
    const g = { ...plan, targetDate: null, allocatedNow: 250_000, monthlyContribution: 0 };
    const r = goalProgress({ targetToday: 1_000_000, allocated: 250_000, proj: projectGoal(g) });
    expect(r).toMatchObject({ target: 1_000_000, targetIsThen: false, left: 750_000 });
    expect(r.achievedPct).toBeCloseTo(25);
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
    const plan = {
      targetToday: 1_000_000,
      targetDate: null,
      inflation: 0.06,
      annualReturn: 0.1,
      today: '2026-01-01',
    };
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
    expect(o).toMatchObject({ hit: 0, miss: 0, unset: 3 });
  });

  it('a dated goal adds its cost on the date to the total, not the typed figure', () => {
    const r = goalProgress({
      targetToday: 1_000_000,
      allocated: 0,
      proj: projectGoal({ ...plan, allocatedNow: 0, monthlyContribution: 0 }),
    });
    expect(goalsOverview([r]).target).toBeCloseTo(r.target!);
    expect(goalsOverview([r]).target).toBeGreaterThan(1_000_000);
    expect(goalsOverview([r]).miss).toBe(1);
  });

  it('no goal with a target: no share', () => {
    expect(goalsOverview([]).achievedPct).toBeNull();
  });
});
