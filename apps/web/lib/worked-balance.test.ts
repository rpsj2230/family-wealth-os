import { describe, expect, it } from 'vitest';
import { workedBalances } from './worked-balance';

describe('a balance worked out for a line that came without one', () => {
  it('is the balance before it plus its amount, account by account, in date order', () => {
    const w = workedBalances(
      [
        { id: 'c', date: '2026-11-05', amount: 2_45_376.8, balance: null, acct: 'x' },
        { id: 'a', date: '2026-10-31', amount: 24_899, balance: 47_10_487.93, acct: 'x' },
        { id: 'b', date: '2026-11-03', amount: -7_50_000, balance: null, acct: 'x' },
        { id: 'z', date: '2026-11-04', amount: 100, balance: null, acct: 'y' },
      ],
      (l) => l.acct,
    );
    expect(w.get('b')).toBe(39_60_487.93);
    expect(w.get('c')).toBe(42_05_864.73);
    // nothing on file before it in its own account
    expect(w.has('z')).toBe(false);
    expect(w.has('a')).toBe(false);
  });

  it('is not worked out more than 35 days after the last balance the bank printed', () => {
    const w = workedBalances([
      { id: 'a', date: '2026-07-31', amount: 0, balance: 85_00_000 },
      // August to October are not on file: the November lines get no balance rather than a wrong one
      { id: 'b', date: '2026-11-03', amount: -7_50_000, balance: null },
      { id: 'c', date: '2026-11-05', amount: 2_45_376.8, balance: null },
    ]);
    expect(w.size).toBe(0);
  });
});
