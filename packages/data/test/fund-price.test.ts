import { MANUAL_TXN_NOTE, pendingPriceNote } from '@fwos/core';
import { describe, expect, it } from 'vitest';
import { latestPrice, pricePendingPurchases, publishedPrice } from '../src/fund-price';
import { fakeDb } from './fake-db';

const HH = 'h1';
const FUND = 'f1';
const CODE = '999999';
const navs = (...rows: [string, number][]) =>
  rows.map(([nav_date, nav]) => ({ amfi_code: CODE, nav_date, nav }));

describe('publishedPrice', () => {
  // the holding itself has no code: it is on the position (the form once read it from the holding and found none)
  const seed = (n: ReturnType<typeof navs>) => ({
    assets: [{ id: FUND, type: 'mutual_fund' }],
    mf_positions: [{ asset_id: FUND, amfi_code: CODE }],
    mf_navs: n,
  });

  it("reads the code from the fund's position and takes the day's own price", async () => {
    const { db } = fakeDb(
      seed(navs(['2026-12-04', 40.1], ['2026-12-08', 41.25], ['2026-12-09', 41.9])),
    );
    expect(await publishedPrice(db, FUND, '2026-12-08', 4)).toEqual({
      nav: 41.25,
      date: '2026-12-08',
    });
  });

  it('takes the next price within the gap when the day has none, else the last one before it', async () => {
    const { db } = fakeDb(seed(navs(['2026-12-04', 39.5], ['2026-12-07', 40])));
    expect(await publishedPrice(db, FUND, '2026-12-05', 4)).toEqual({
      nav: 40,
      date: '2026-12-07',
    });
    expect(await publishedPrice(db, FUND, '2026-12-08', 4)).toEqual({
      nav: 40,
      date: '2026-12-07',
    });
  });

  it('gives nothing when no price is within the gap, the fund has no code or the date is not a date', async () => {
    expect(
      await publishedPrice(fakeDb(seed(navs(['2026-11-20', 38]))).db, FUND, '2026-12-08', 4),
    ).toBeNull();
    const noCode = fakeDb({ mf_positions: [{ asset_id: FUND, amfi_code: null }] }).db;
    expect(await publishedPrice(noCode, FUND, '2026-12-08', 4)).toBeNull();
    expect(await publishedPrice(fakeDb(seed([])).db, FUND, '8 Dec', 4)).toBeNull();
  });

  it('latestPrice: the newest price on or before a day, whatever its age', async () => {
    const { db } = fakeDb({ mf_navs: navs(['2026-11-20', 38], ['2026-12-04', 40.1]) });
    expect(await latestPrice(db, CODE, '2026-12-07')).toEqual({ nav: 40.1, date: '2026-12-04' });
    expect(await latestPrice(db, CODE, '2026-11-01')).toBeNull();
  });
});

describe('pricePendingPurchases', () => {
  // recorded on 7 Dec at the 4 Dec price (40), waiting for the price of 8 Dec; the count (7 Dec) includes it
  const waiting = () => ({
    id: 't1',
    household_id: HH,
    asset_id: FUND,
    txn_on: '2026-12-07',
    kind: 'purchase',
    amount: 500_000,
    units: 12499.375,
    nav: 40,
    source: 'manual',
    superseded_on: null,
    description: pendingPriceNote('2026-12-08'),
  });
  const base = (lines: Record<string, unknown>[], n: ReturnType<typeof navs>) => ({
    mf_transactions: lines,
    mf_positions: [{ asset_id: FUND, amfi_code: CODE, units: 20_000, units_as_of: '2026-12-07' }],
    mf_navs: n,
  });

  it("waits while the day's price is not out", async () => {
    const { db, tables } = fakeDb(base([waiting()], navs(['2026-12-04', 40])));
    expect(await pricePendingPurchases(db, { today: '2026-12-08' })).toEqual({
      waiting: 1,
      priced: 0,
    });
    expect(tables.mf_transactions![0]!.units).toBe(12499.375);
  });

  it("sets the units at the day's price, clears the mark and moves the count; a second run changes nothing", async () => {
    const { db, tables } = fakeDb(
      base([waiting()], navs(['2026-12-04', 40], ['2026-12-08', 41.25])),
    );
    expect(await pricePendingPurchases(db, { today: '2026-12-09' })).toEqual({
      waiting: 1,
      priced: 1,
    });
    const line = tables.mf_transactions![0]!;
    expect(line).toMatchObject({ units: 12120.606, nav: 41.25, description: MANUAL_TXN_NOTE });
    const count = Math.round((20_000 + 12120.606 - 12499.375) * 10_000) / 10_000;
    expect(tables.mf_positions![0]!.units).toBe(count);
    expect(await pricePendingPurchases(db, { today: '2026-12-10' })).toEqual({
      waiting: 0,
      priced: 0,
    });
    expect(tables.mf_positions![0]!.units).toBe(count);
  });

  it('takes the next price after a holiday, and after the gap with none, the last one before the day', async () => {
    const holiday = fakeDb(base([waiting()], navs(['2026-12-04', 40], ['2026-12-09', 42])));
    await pricePendingPurchases(holiday.db, { today: '2026-12-10' });
    expect(holiday.tables.mf_transactions![0]!.nav).toBe(42);
    const silent = fakeDb(base([waiting()], navs(['2026-12-04', 40])));
    await pricePendingPurchases(silent.db, { today: '2026-12-30' });
    expect(silent.tables.mf_transactions![0]!).toMatchObject({ nav: 40, units: 12499.375 });
    expect(silent.tables.mf_transactions![0]!.description).toBe(MANUAL_TXN_NOTE);
  });

  it('leaves alone lines a statement replaced, lines entered with their units, and other households', async () => {
    const lines = [
      { ...waiting(), id: 't2', superseded_on: '2026-12-20' },
      { ...waiting(), id: 't3', description: MANUAL_TXN_NOTE },
      { ...waiting(), id: 't4', household_id: 'h2' },
    ];
    const { db, tables } = fakeDb(base(lines, navs(['2026-12-08', 41.25])));
    expect(await pricePendingPurchases(db, { householdId: HH, today: '2026-12-09' })).toEqual({
      waiting: 0,
      priced: 0,
    });
    expect(tables.mf_transactions!.map((l) => l.units)).toEqual([12499.375, 12499.375, 12499.375]);
  });
});
