import { describe, expect, it } from 'vitest';
import { summariseGoals } from '../src';

const F = '11111111-1111-1111-1111-111111111111';
const A = '22222222-2222-2222-2222-222222222222';
const B = '33333333-3333-3333-3333-333333333333';
const goal = (id: string) => ({
  id,
  name: id === A ? 'Education' : 'Retirement',
  kind: 'education',
  targetAmount: null,
  targetDate: null,
  inflationRate: null,
});
const run = (
  allocs: { goalId: string; method: 'percent' | 'amount'; value: number }[],
  value: number,
) =>
  summariseGoals({
    goals: [goal(A), goal(B)],
    allocations: allocs.map((a) => ({ ...a, assetId: F })),
    values: new Map([[F, value]]),
    sips: new Map([[F, 0]]),
    today: '2026-11-18',
  }).map((g) => Math.round(g.allocated));

describe('a fund on goals after part of it is sold', () => {
  it('a percentage share follows the fund down', () => {
    const shares = [
      { goalId: A, method: 'percent' as const, value: 60 },
      { goalId: B, method: 'percent' as const, value: 40 },
    ];
    expect(run(shares, 5_00_000)).toEqual([3_00_000, 2_00_000]);
    expect(run(shares, 2_00_000)).toEqual([1_20_000, 80_000]);
    expect(run(shares, 0)).toEqual([0, 0]);
  });

  it('a fixed amount stays while the fund still holds it', () => {
    const shares = [{ goalId: A, method: 'amount' as const, value: 2_00_000 }];
    expect(run(shares, 5_00_000)).toEqual([2_00_000, 0]);
    expect(run(shares, 3_00_000)).toEqual([2_00_000, 0]);
    expect(run(shares, 1_50_000)).toEqual([1_50_000, 0]);
  });

  it('goals never claim more than the fund holds: their claims are cut in proportion', () => {
    const shares = [
      { goalId: A, method: 'amount' as const, value: 3_00_000 },
      { goalId: B, method: 'amount' as const, value: 2_00_000 },
    ];
    // ₹5 lakh claimed, ₹2.5 lakh left after a sale: each goal keeps half of its amount
    expect(run(shares, 2_50_000)).toEqual([1_50_000, 1_00_000]);
    expect(run(shares, 6_00_000)).toEqual([3_00_000, 2_00_000]);
    expect(run(shares, 0)).toEqual([0, 0]);
  });
});
