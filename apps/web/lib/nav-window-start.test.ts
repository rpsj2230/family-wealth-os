import { describe, expect, it } from 'vitest';
import { navWindowStart } from './investments';

describe('navWindowStart', () => {
  it('starts before the longest trailing period when the funds are younger', () => {
    // 5 years before today, less the price gap allowed (at least 12 days) and a 40-day margin: 52 days
    expect(navWindowStart('2026-11-17', ['2023-04-10', null, undefined], 7)).toBe('2021-09-26');
  });

  it("starts before a fund's first record when that is older", () => {
    expect(navWindowStart('2026-11-17', ['2018-02-01', '2020-01-01'], 7)).toBe('2017-12-11');
  });
});
