import { describe, expect, it } from 'vitest';
import { statementAnchors, statementPeriods, workedBalances } from './worked-balance';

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

  it("works from a statement's printed opening and closing when its lines lost their balances", () => {
    const anchors = statementAnchors([
      {
        asset_id: 'x',
        from_on: '2026-08-01',
        to_on: '2026-10-31',
        opening: '8494968.93',
        closing: 4710487.93,
      },
    ]);
    const w = workedBalances(
      [
        { id: 'n', date: '2026-11-16', amount: 9_32_742, balance: null, acct: 'x' },
        { id: 'm', date: '2026-11-03', amount: -7_50_000, balance: null, acct: 'x' },
        { id: 'o', date: '2026-10-31', amount: 24_899, balance: null, acct: 'x' },
        { id: 'a', date: '2026-08-31', amount: 45_878, balance: null, acct: 'x' },
      ],
      (l) => l.acct,
      35,
      anchors,
    );
    // from the opening on 1 Aug
    expect(w.get('a')).toBe(85_40_846.93);
    // the closing on 31 Oct counts after that day's lines
    expect(w.get('m')).toBe(39_60_487.93);
    expect(w.get('n')).toBe(48_93_229.93);
  });

  it('stops at a gap longer than the window and does not start again from an old balance', () => {
    const w = workedBalances([
      { id: 'a', date: '2026-01-31', amount: 0, balance: 100 },
      { id: 'b', date: '2026-02-10', amount: 5, balance: null },
      { id: 'c', date: '2026-04-30', amount: 5, balance: null },
      { id: 'd', date: '2026-05-02', amount: 5, balance: null },
    ]);
    expect(w.get('b')).toBe(105);
    expect(w.has('c')).toBe(false);
    expect(w.has('d')).toBe(false);
  });

  it('works out every line of a statement period whose opening and lines come to its closing, however long', () => {
    const st = [
      { asset_id: 'x', from_on: '2026-01-01', to_on: '2026-09-30', opening: 1000, closing: 1300 },
    ];
    const lines = [
      { id: 'a', date: '2026-02-01', amount: 100, balance: null, acct: 'x' },
      { id: 'b', date: '2026-06-01', amount: 100, balance: null, acct: 'x' },
      { id: 'c', date: '2026-09-15', amount: 100, balance: null, acct: 'x' },
    ];
    const w = workedBalances(lines, (l) => l.acct, 35, statementAnchors(st), statementPeriods(st));
    expect([w.get('a'), w.get('b'), w.get('c')]).toEqual([1100, 1200, 1300]);
    // a line missing from the period: nothing proves the middle, so the long gap stays empty
    const short = workedBalances(
      lines.filter((l) => l.id !== 'b'),
      (l) => l.acct,
      35,
      statementAnchors(st),
      statementPeriods(st),
    );
    expect(short.has('c')).toBe(false);
  });
});
