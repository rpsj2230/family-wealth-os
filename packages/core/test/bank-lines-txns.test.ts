import { describe, expect, it } from 'vitest';
import { isInterestCredit, withBankLines } from '../src';

describe('withBankLines: the bank’s lines after the last balance move the estimate', () => {
  const last = { a: '2026-10-26' };
  it('a debit alert nobody has explained still leaves the account', () => {
    const out = withBankLines(
      {},
      [{ assetId: 'a', date: '2026-10-30', amount: -50_000, interest: false }],
      last,
    );
    expect(out.a).toEqual([{ date: '2026-10-30', amount: -50_000 }]);
  });
  it('a movement also known otherwise (a deposit paid back, its alert line) is counted once', () => {
    const out = withBankLines(
      { a: [{ date: '2026-11-01', amount: 1_380_000 }] },
      [{ assetId: 'a', date: '2026-11-01', amount: 1_380_000, interest: false }],
      last,
    );
    expect(out.a).toEqual([{ date: '2026-11-01', amount: 1_380_000 }]);
  });
  it('a movement after the bank’s last line still counts; one before the last balance is left as it was', () => {
    const out = withBankLines(
      {
        a: [
          { date: '2026-10-20', amount: 5 },
          { date: '2026-10-28', amount: -100 },
          { date: '2026-11-02', amount: -7 },
        ],
      },
      [{ assetId: 'a', date: '2026-10-29', amount: -100, interest: false }],
      last,
    );
    expect(out.a).toEqual([
      { date: '2026-10-20', amount: 5 },
      { date: '2026-10-29', amount: -100 },
      { date: '2026-11-02', amount: -7 },
    ]);
  });
  it('lines on or before the last balance change nothing; an account with no lines after it keeps its movements', () => {
    const txns = {
      a: [{ date: '2026-10-30', amount: -1 }],
      b: [{ date: '2026-10-30', amount: 2 }],
    };
    const out = withBankLines(
      txns,
      [
        { assetId: 'a', date: '2026-10-26', amount: -999, interest: false },
        { assetId: 'b', date: '2026-10-31', amount: 2, interest: false },
      ],
      last,
    );
    expect(out.a).toEqual(txns.a);
    // b has no last balance: its lines are not the estimate's
    expect(out.b).toEqual(txns.b);
  });
  it('the bank’s interest credit is left to the estimate’s own interest', () => {
    const out = withBankLines(
      {},
      [
        { assetId: 'a', date: '2026-10-31', amount: 812, interest: true },
        { assetId: 'a', date: '2026-10-30', amount: -10, interest: false },
      ],
      last,
    );
    expect(out.a).toEqual([{ date: '2026-10-30', amount: -10 }]);
  });
  it('interest credits are told apart by their words', () => {
    expect(isInterestCredit('Credit Interest Capitalised', 812)).toBe(true);
    expect(isInterestCredit('SB INT PD 01-07-2026 TO 30-09-2026', 99)).toBe(true);
    expect(isInterestCredit('INT.PD:30-09-2026', 99)).toBe(true);
    expect(isInterestCredit('NEFT FROM INTEREST INDIA PVT LTD', 99)).toBe(false);
    expect(isInterestCredit('MONTHLY INTEREST CREDIT', 99)).toBe(true);
    expect(isInterestCredit('1234567890:Int.Pd:01-10-2026 to 31-10-2026', 99)).toBe(true);
    expect(isInterestCredit('NEFT FROM ALPHA', 99)).toBe(false);
    expect(isInterestCredit('Interest', -5)).toBe(false);
  });
});
