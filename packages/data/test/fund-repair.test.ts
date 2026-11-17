import { describe, expect, it } from 'vitest';
import { planFundRepair, type RepairLine } from '../src/fund-repair';

// Invented figures shaped like the cases found: a fund in two folios with one sold in full, a statement line read with the price as
// its units next to the same instalment from a transactions file, and a fund whose figures prove nothing.
const ref = (date: string, units: number, folio: string, n = 1) =>
  `${date}|sip|10000|${units}|${folio}|${n}`;
const cas = (
  id: string,
  assetId: string,
  date: string,
  units: number,
  balance: number | null,
  folio: string,
  nav: number | null = 100,
): RepairLine => ({
  id,
  assetId,
  date,
  units,
  nav,
  balance,
  source: 'cas',
  ref: ref(date, units, folio),
});

describe('fund repair', () => {
  it('takes the count the statement balances prove when one folio was sold in full', () => {
    const plan = planFundRepair(
      [
        cas('a1', 'F', '2026-01-05', 100, 100, 'A'),
        cas('a2', 'F', '2026-02-05', 50, 150, 'A'),
        cas('b1', 'F', '2025-06-01', 80, 80, 'B'),
        cas('b2', 'F', '2026-11-03', -80, 0, 'B'),
      ],
      // the count still holds folio B's units from before the sale
      [{ assetId: 'F', units: 230, detailTo: '2026-11-17' }],
    );
    expect(plan.counts).toEqual([{ assetId: 'F', before: 230, units: 150, asOf: '2026-11-17' }]);
    expect(plan.swaps).toEqual([]);
  });

  it('swaps back units read as the price and sets aside the file line the statement repeats', () => {
    const csv: RepairLine[] = [
      {
        id: 'c1',
        assetId: 'G',
        date: '2026-09-05',
        units: 18,
        nav: 550,
        balance: 434.421,
        source: 'csv',
        ref: 'k1',
      },
      {
        id: 'c2',
        assetId: 'G',
        date: '2026-10-05',
        units: 18.245,
        nav: 548.058,
        balance: 452.666,
        source: 'csv',
        ref: 'k2',
      },
    ];
    const plan = planFundRepair(
      [...csv, cas('s1', 'G', '2026-10-05', 548.058, 18.245, 'N', 18.245)],
      [{ assetId: 'G', units: 452.666, detailTo: '2026-10-27' }],
    );
    expect(plan.swaps).toEqual([{ id: 's1', assetId: 'G', units: 18.245, nav: 548.058 }]);
    expect(plan.duplicates).toEqual([{ assetId: 'G', ref: 'k2', date: '2026-10-05' }]);
  });

  it('changes nothing when the balances do not add up to the transactions', () => {
    const plan = planFundRepair(
      [cas('a1', 'H', '2026-01-05', 100, 100, 'A'), cas('a2', 'H', '2026-02-05', 50, 170, 'A')],
      [{ assetId: 'H', units: 999, detailTo: null }],
    );
    expect(plan).toEqual({ swaps: [], duplicates: [], counts: [], invested: [] });
  });

  it('leaves a count that already agrees', () => {
    const plan = planFundRepair(
      [cas('a1', 'J', '2026-01-05', 100, 100, 'A')],
      [{ assetId: 'J', units: 100, detailTo: null }],
    );
    expect(plan.counts).toEqual([]);
  });

  it('swaps back units read as the price by the same-day file line when the folio is not known', () => {
    const plan = planFundRepair(
      [
        {
          id: 'c1',
          assetId: 'K',
          date: '2026-09-05',
          units: 17.322,
          nav: 577,
          balance: 434.421,
          source: 'csv',
          ref: 'k1',
        },
        {
          id: 'c2',
          assetId: 'K',
          date: '2026-10-05',
          units: 18.245,
          nav: 548.058,
          balance: 452.666,
          source: 'csv',
          ref: 'k2',
        },
        // a statement line with a reference in another shape (no folio) and its price read as units
        {
          id: 's1',
          assetId: 'K',
          date: '2026-10-05',
          units: 548.058,
          amount: 9999.5,
          nav: null,
          balance: 18.245,
          source: 'cas',
          ref: 'other-shape',
        },
      ],
      [{ assetId: 'K', units: 452.666, detailTo: '2026-10-27' }],
    );
    expect(plan.swaps).toEqual([{ id: 's1', assetId: 'K', units: 18.245, nav: 548.058 }]);
    expect(plan.duplicates).toEqual([{ assetId: 'K', ref: 'k2', date: '2026-10-05' }]);
  });

  it('does not touch a statement line that agrees with the file line', () => {
    const plan = planFundRepair(
      [
        {
          id: 'c1',
          assetId: 'L',
          date: '2026-10-05',
          units: 18.245,
          nav: 548.058,
          balance: 18.245,
          source: 'csv',
          ref: 'k1',
        },
        {
          id: 's1',
          assetId: 'L',
          date: '2026-10-05',
          units: 18.245,
          amount: 9999.5,
          nav: 548.058,
          balance: 18.245,
          source: 'cas',
          ref: 'x',
        },
      ],
      [{ assetId: 'L', units: 18.245, detailTo: null }],
    );
    expect(plan.swaps).toEqual([]);
  });

  it('takes the cost of units sold out of the amount invested (first in, first out)', () => {
    const buy = (id: string, date: string, units: number, amount: number): RepairLine => ({
      ...cas(id, 'P', date, units, null, 'A'),
      amount,
    });
    const plan = planFundRepair(
      [
        buy('b1', '2024-01-05', 100, 10_000),
        buy('b2', '2025-01-05', 100, 15_000),
        // 150 units sold: all of the first lot (₹10,000) and half the second (₹7,500)
        { ...buy('s1', '2026-11-03', -150, 30_000), amount: -30_000 },
      ],
      // the amount invested still holds everything ever put in
      [{ assetId: 'P', units: 50, invested: 25_000, detailTo: null }],
    );
    expect(plan.invested).toEqual([{ assetId: 'P', before: 25_000, after: 7_500 }]);
  });

  it('leaves an amount invested that already counts only what is held', () => {
    const plan = planFundRepair(
      [
        { ...cas('b1', 'Q', '2024-01-05', 100, null, 'A'), amount: 10_000 },
        { ...cas('s1', 'Q', '2026-11-03', -50, null, 'A'), amount: -6_000 },
      ],
      [{ assetId: 'Q', units: 50, invested: 5_000, detailTo: null }],
    );
    expect(plan.invested).toEqual([]);
  });

  it('also corrects an amount invested still at the cost held before the last sale', () => {
    const buy = (id: string, date: string, units: number, amount: number): RepairLine => ({
      ...cas(id, 'R', date, units, null, 'A'),
      amount,
    });
    const plan = planFundRepair(
      [
        buy('b1', '2023-01-05', 100, 10_000),
        { ...buy('s0', '2024-06-01', -50, 6_000), amount: -6_000 },
        buy('b2', '2025-01-05', 100, 15_000),
        { ...buy('s1', '2026-11-03', -20, 3_000), amount: -3_000 },
      ],
      // held before the last sale: 50 units at ₹100 + 100 at ₹150 = ₹20,000; after it: 30 at ₹100 + 100 at ₹150 = ₹18,000
      [{ assetId: 'R', units: 130, invested: 20_000, detailTo: null }],
    );
    expect(plan.invested).toEqual([{ assetId: 'R', before: 20_000, after: 18_000 }]);
  });
});
