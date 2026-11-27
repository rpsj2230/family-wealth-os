import { describe, expect, it } from 'vitest';
import { abroadIncomeMoves, spreadAbroadGaps } from '../src/abroad-income';
import { capitalLedger } from '../src/capital';
import type { PositionInput } from '../src/position';

const position = (records: { date: string; amount: number }[]): PositionInput =>
  ({
    assets: [
      {
        assetId: 'sg',
        ownerId: 'r',
        type: 'bank_account',
        status: 'active',
        name: 'DBS',
        currency: 'SGD',
        rate: { own: 0, listed: null, tds: null },
        records: records.map((r) => ({ ...r, currency: 'SGD', fxRate: 65 })),
        fd: null,
        fund: null,
      },
    ],
    config: { today: '2026-11-20', fx: {} },
  }) as unknown as PositionInput;

const sum = (xs: { amount: number }[]) => xs.reduce((a, x) => a + x.amount, 0);

describe('balances abroad entered months apart', () => {
  // 31 Jan and 30 Apr: 89 days, S$9,000 more, nothing sent
  const gap = position([
    { date: '2026-01-31', amount: 10_000 },
    { date: '2026-04-30', amount: 19_000 },
  ]);

  it('estimates a balance at each month end between, evenly by days; the entered balances stay as they are', () => {
    const p = spreadAbroadGaps(gap, []);
    const recs = p.assets[0]!.records;
    expect(recs.map((r) => r.date)).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
    ]);
    expect(recs[0]).toMatchObject({ amount: 10_000 });
    expect(recs[3]).toMatchObject({ amount: 19_000 });
    expect(recs[1]!.spread).toBe(true);
    expect(recs[1]!.amount).toBeCloseTo(10_000 + 9_000 * (28 / 89), 1);
    expect(recs[2]!.amount).toBeCloseTo(10_000 + 9_000 * (59 / 89), 1);
    // the month ends carry the rate, so no month is left without one
    expect(recs[1]!.fxRate).toBe(65);
  });

  it('salary saved over the gap is the same in total, now split by month, and the part before 1 April stays in the old year', () => {
    const before = abroadIncomeMoves(gap, [], 1, true);
    const after = abroadIncomeMoves(spreadAbroadGaps(gap, []), [], 1, true);
    expect(before).toEqual([{ date: '2026-04-30', amount: 9_000 * 65, kind: 'salary' }]);
    expect(after.map((m) => m.date)).toEqual(['2026-02-28', '2026-03-31', '2026-04-30']);
    expect(sum(after)).toBeCloseTo(sum(before), 0);
    // 1 April to 30 April is 30 of the 89 days: only that share is in the new financial year
    const newYear = sum(after.filter((m) => m.date >= '2026-04-01'));
    expect(newYear).toBeCloseTo(9_000 * 65 * (30 / 89), 0);
  });

  it('a transfer on file stays on its own date: the salary is the change less the transfer, spread; the balance drops on the day', () => {
    const p = position([
      { date: '2026-05-31', amount: 10_000 },
      { date: '2026-08-31', amount: 12_000 }, // S$10,000 came in, S$8,000 sent to India on 10 Jul
    ]);
    const wise = [
      {
        movedOn: '2026-07-10',
        amount: 8_000,
        currency: 'SGD',
        fromAssetId: 'sg',
        toAssetId: 'nre',
        status: 'confirmed',
      },
    ];
    const s = spreadAbroadGaps(p, wise);
    const [, jun, jul] = s.assets[0]!.records;
    // 30 Jun: 30 of 92 days of the S$10,000; 31 Jul: 61 days of it, less the S$8,000 sent
    expect(jun!.amount).toBeCloseTo(10_000 + 10_000 * (30 / 92), 1);
    expect(jul!.amount).toBeCloseTo(10_000 - 8_000 + 10_000 * (61 / 92), 1);
    const moves = abroadIncomeMoves(s, wise, 1, true);
    expect(moves.every((m) => m.kind === 'salary')).toBe(true);
    expect(sum(moves)).toBeCloseTo(10_000 * 65, 0);
  });

  it('adds nothing after the latest balance, nothing within a month, and nothing when switched off', () => {
    const near = position([
      { date: '2026-03-02', amount: 10_000 },
      { date: '2026-03-28', amount: 11_000 },
    ]);
    expect(spreadAbroadGaps(near, [])).toBe(near);
    expect(spreadAbroadGaps(gap, [], false)).toBe(gap);
    const p = spreadAbroadGaps(gap, []);
    expect(p.assets[0]!.records.at(-1)!.date).toBe('2026-04-30');
  });

  it('rupee accounts are left alone', () => {
    const inr = position([
      { date: '2026-01-31', amount: 10_000 },
      { date: '2026-04-30', amount: 19_000 },
    ]);
    (inr.assets[0] as { currency: string }).currency = 'INR';
    expect(spreadAbroadGaps(inr, [])).toBe(inr);
  });
});

describe('the family ledger with a gap across 1 April', () => {
  // S$10,000 on 31 Jan, S$19,000 on 30 Apr, at ₹65; nothing else held
  const c = {
    today: '2026-05-15',
    savingsRate: 0,
    tdsRate: 0,
    navGapDays: 10,
    rateGap: 0.02,
    growth: { property: 0, retirement: 0, other: 0 },
    fx: { SGD: [{ date: '2025-01-01', rate: 65 }] },
    hideMaturedAfterDays: 60,
  };
  const sg = {
    assetId: 'sg',
    ownerId: 'r',
    type: 'bank_account' as const,
    status: 'active',
    name: 'DBS',
    currency: 'SGD',
    rate: { own: 0, listed: null, tds: null },
    records: [
      { date: '2026-01-31', amount: 10_000, currency: 'SGD', fxRate: 65 },
      { date: '2026-04-30', amount: 19_000, currency: 'SGD', fxRate: 65 },
    ],
    fd: null,
    fund: null,
  };
  const ledgerOf = (spread: boolean) => {
    const raw = { assets: [sg], config: c } as unknown as PositionInput;
    const p = spreadAbroadGaps(raw, [], spread);
    return capitalLedger({
      position: p,
      moves: abroadIncomeMoves(p, [], 1, true),
      openingDate: '2026-02-01',
    });
  };

  it('counts salary in the months it came in, each month fully explained, the total unchanged', () => {
    const on = ledgerOf(true);
    const off = ledgerOf(false);
    const total = (l: ReturnType<typeof ledgerOf>) => l.months.reduce((a, m) => a + m.salary, 0);
    expect(total(on)).toBeCloseTo(total(off), 0);
    // nothing is left "not yet explained" in any month: the estimated balances and the salary agree
    for (const m of on.months) expect(Math.abs(m.unexplained)).toBeLessThan(1);
    // before: the whole S$9,000 in April; now April holds only its 30 of the 89 days
    const april = (l: ReturnType<typeof ledgerOf>) =>
      l.months.find((m) => m.from.startsWith('2026-04'))!.salary;
    expect(april(off)).toBeCloseTo(9_000 * 65, 0);
    expect(april(on)).toBeCloseTo(9_000 * 65 * (30 / 89), 0);
  });
});
