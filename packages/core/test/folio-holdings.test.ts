import { describe, expect, it } from 'vitest';
import { folioHoldings } from '../src/folio-holdings';
import type { LedgerLine } from '../src/ledger-check';

describe('folioHoldings', () => {
  it('gives each folio its units, cost, value and profit', () => {
    const lines: LedgerLine[] = [
      // two purchases on one day, one in each folio (a statement's lines)
      {
        date: '2026-11-04',
        units: 1_888.019,
        amount: 75_000,
        balance: 1_888.019,
        source: 'cas',
        folio: '8050',
      },
      {
        date: '2026-11-04',
        units: 18_880.185,
        amount: 7_50_000,
        balance: 18_880.185,
        source: 'cas',
        folio: '8450',
      },
    ];
    const out = folioHoldings(lines, 41.15, 0.001);
    expect(out.map((f) => f.folio)).toEqual(['8450', '8050']);
    expect(out[1]).toMatchObject({
      units: 1_888.019,
      invested: 75_000,
      firstOn: '2026-11-04',
      lines: 1,
    });
    expect(out[1]!.value).toBeCloseTo(1_888.019 * 41.15, 2);
    expect(out[1]!.gain).toBeCloseTo(1_888.019 * 41.15 - 75_000, 2);
  });

  it('takes sales from the oldest units of their own folio, and keeps a folio sold in full', () => {
    const lines: LedgerLine[] = [
      { date: '2025-01-05', units: 100, amount: 10_000, source: 'cas', folio: 'A', balance: 100 },
      { date: '2025-06-05', units: 100, amount: 15_000, source: 'cas', folio: 'A', balance: 200 },
      { date: '2026-01-05', units: -150, amount: 30_000, source: 'cas', folio: 'A', balance: 50 },
      { date: '2025-02-01', units: 80, amount: 8_000, source: 'cas', folio: 'B', balance: 80 },
      { date: '2026-02-01', units: -80, amount: 9_000, source: 'cas', folio: 'B', balance: 0 },
    ];
    const out = folioHoldings(lines, 200, 0.001);
    const a = out.find((f) => f.folio === 'A')!;
    expect(a.units).toBe(50);
    expect(a.invested).toBe(7_500);
    const b = out.find((f) => f.folio === 'B')!;
    expect(b).toMatchObject({ units: 0, invested: 0, lastOn: '2026-02-01' });
  });

  it('lists assumed instalments apart, as not on a statement yet', () => {
    const out = folioHoldings(
      [
        { date: '2026-10-04', units: 10, amount: 1_000, source: 'cas', folio: 'A', balance: 10 },
        { date: '2026-11-04', units: 9.5, amount: 1_000, source: 'estimate' },
      ],
      100,
      0.001,
    );
    expect(out.map((f) => [f.folio, f.estimated, f.units])).toEqual([
      ['A', false, 10],
      [null, true, 9.5],
    ]);
  });
});
