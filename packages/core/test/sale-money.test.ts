import { describe, expect, it } from 'vitest';
import { salesAwaitingMoney, type CreditForMoney, type SaleForMoney } from '../src/sale-money';

const settings = { today: '2026-11-17', days: 45, settleDays: 3, graceDays: 5, minShare: 0.7 };
const sale = (over: Partial<SaleForMoney> = {}): SaleForMoney => ({
  assetId: 'axis',
  ownerId: 'r',
  date: '2026-11-03',
  amount: 142_624,
  ...over,
});
const credit = (over: Partial<CreditForMoney> = {}): CreditForMoney => ({
  id: 'c1',
  date: '2026-11-06',
  amount: 142_624,
  cls: 'fund_sell',
  fundId: null,
  ...over,
});

describe('salesAwaitingMoney', () => {
  it('lists a sale with no credit on file, late once the expected day and the grace days are over', () => {
    const [x] = salesAwaitingMoney({ sales: [sale()], credits: [], settings });
    // 3 working days after Tue 3 Nov is Fri 6 Nov; 5 days' grace runs to 11 Nov
    expect(x).toMatchObject({ assetId: 'axis', expectedBy: '2026-11-06', late: true });
  });

  it('calls it on its way while the expected day and the grace days last', () => {
    const [x] = salesAwaitingMoney({
      sales: [sale()],
      credits: [],
      settings: { ...settings, today: '2026-11-09' },
    });
    expect(x!.late).toBe(false);
  });

  it('a credit from a fund house for the sale, less the tax withheld, settles it', () => {
    expect(
      salesAwaitingMoney({ sales: [sale()], credits: [credit({ amount: 128_000 })], settings }),
    ).toEqual([]);
  });

  it('a credit the rules tied to the fund settles it', () => {
    expect(
      salesAwaitingMoney({ sales: [sale()], credits: [credit({ fundId: 'axis' })], settings }),
    ).toEqual([]);
  });

  it('a credit that is not from a fund house, too small, too big or before the sale does not', () => {
    for (const c of [
      credit({ cls: 'transfer_in' }),
      credit({ amount: 90_000 }),
      credit({ amount: 150_000 }),
      credit({ date: '2026-10-30' }),
      credit({ fundId: 'another-fund' }),
    ])
      expect(salesAwaitingMoney({ sales: [sale()], credits: [c], settings })).toHaveLength(1);
  });

  it('one credit pays one sale only', () => {
    const out = salesAwaitingMoney({
      sales: [sale(), sale({ assetId: 'ppfas', amount: 142_000 })],
      credits: [credit()],
      settings,
    });
    expect(out).toHaveLength(1);
  });

  it("one person's sales of one day paid as one credit count together", () => {
    expect(
      salesAwaitingMoney({
        sales: [sale({ amount: 60_000 }), sale({ assetId: 'ppfas', amount: 40_000 })],
        credits: [credit({ amount: 99_000 })],
        settings,
      }),
    ).toEqual([]);
  });

  it('leaves out sales older than the window, and everything when the window is 0', () => {
    expect(
      salesAwaitingMoney({ sales: [sale({ date: '2026-09-01' })], credits: [], settings }),
    ).toEqual([]);
    expect(
      salesAwaitingMoney({ sales: [sale()], credits: [], settings: { ...settings, days: 0 } }),
    ).toEqual([]);
  });
});
