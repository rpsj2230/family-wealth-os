import { describe, expect, it } from 'vitest';
import { configFromJson, goalSipsFrom, sipToGoal, summariseGoals } from '../src';

const F = '11111111-1111-1111-1111-111111111111';
const A = '22222222-2222-2222-2222-222222222222';
const B = '33333333-3333-3333-3333-333333333333';

describe('a fund SIP split between goals', () => {
  it('a percentage goal gets its share of the SIP as it is now; a rupee goal the rupees set for it', () => {
    const splits = { [F]: { [A]: 45_000, [B]: 30_000 } };
    // a percentage goal follows the SIP: rupees saved for it earlier do not fix it
    expect(sipToGoal({ goalId: A, assetId: F, method: 'percent', value: 50 }, 75_000, splits)).toBe(
      37_500,
    );
    expect(
      sipToGoal({ goalId: A, assetId: F, method: 'percent', value: 50 }, 1_00_000, splits),
    ).toBe(50_000);
    expect(sipToGoal({ goalId: B, assetId: F, method: 'amount', value: 1 }, 75_000, splits)).toBe(
      30_000,
    );
    const C = '44444444-4444-4444-4444-444444444444';
    expect(sipToGoal({ goalId: C, assetId: F, method: 'percent', value: 10 }, 75_000, splits)).toBe(
      7_500,
    );
    // a rupee goal with no SIP set gets none, and never more than the SIP
    expect(sipToGoal({ goalId: C, assetId: F, method: 'amount', value: 1 }, 75_000, splits)).toBe(
      0,
    );
    expect(sipToGoal({ goalId: B, assetId: F, method: 'amount', value: 1 }, 20_000, splits)).toBe(
      20_000,
    );
  });

  it('falls back to the percentage share, and a stopped SIP sends nothing', () => {
    expect(sipToGoal({ goalId: A, assetId: F, method: 'percent', value: 40 }, 10_000)).toBe(4_000);
    expect(sipToGoal({ goalId: A, assetId: F, method: 'amount', value: 5_000 }, 10_000)).toBe(0);
    expect(
      sipToGoal({ goalId: A, assetId: F, method: 'percent', value: 40 }, 0, { [F]: { [A]: 1 } }),
    ).toBe(0);
  });

  it('feeds the goal projections', () => {
    const [a] = summariseGoals({
      goals: [
        {
          id: A,
          name: 'Education',
          kind: 'education',
          targetAmount: null,
          targetDate: null,
          inflationRate: null,
        },
      ],
      allocations: [{ goalId: A, assetId: F, method: 'amount', value: 100_000 }],
      values: new Map([[F, 500_000]]),
      sips: new Map([[F, 75_000]]),
      sipSplits: { [F]: { [A]: 45_000 } },
      today: '2026-11-17',
    });
    expect(a!.monthly).toBe(45_000);
    expect(a!.allocated).toBe(100_000);
  });

  it('keeps only well-formed splits in the settings', () => {
    expect(goalSipsFrom({ [F]: { [A]: '45000', bad: 1, [B]: -5 }, nope: { [A]: 1 } })).toEqual({
      [F]: { [A]: 45_000 },
    });
    expect(configFromJson({}).goalSips).toEqual({});
  });
});
