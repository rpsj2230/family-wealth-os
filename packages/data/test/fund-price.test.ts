import { MANUAL_TXN_NOTE, pendingPriceNote } from '@fwos/core';
import { describe, expect, it } from 'vitest';
import {
  latestPrice,
  markPendingPurchase,
  needsHeldUnits,
  pricePendingPurchases,
  publishedPrice,
  purchasePrice,
} from '../src/fund-price';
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

describe('purchasePrice', () => {
  const seed = (n: ReturnType<typeof navs>) => ({
    mf_positions: [{ asset_id: FUND, amfi_code: CODE }],
    mf_navs: n,
  });

  it("is final when the day's price is on file, or the next one after a holiday", async () => {
    const { db } = fakeDb(seed(navs(['2026-12-04', 40], ['2026-12-08', 41.25])));
    expect(await purchasePrice(db, FUND, '2026-12-08', 4, '2026-12-09')).toEqual({
      nav: 41.25,
      date: '2026-12-08',
      pendingFor: null,
    });
    expect(await purchasePrice(db, FUND, '2026-12-05', 4, '2026-12-09')).toEqual({
      nav: 41.25,
      date: '2026-12-08',
      pendingFor: null,
    });
  });

  it('records at the latest price and waits for the day while its price is not out', async () => {
    const { db } = fakeDb(seed(navs(['2026-11-20', 38], ['2026-12-04', 40])));
    // paid today, the price day is tomorrow
    expect(await purchasePrice(db, FUND, '2026-12-08', 4, '2026-12-07')).toEqual({
      nav: 40,
      date: '2026-12-04',
      pendingFor: '2026-12-08',
    });
    // today's own price comes out tonight
    expect(await purchasePrice(db, FUND, '2026-12-07', 4, '2026-12-07')).toMatchObject({
      nav: 40,
      pendingFor: '2026-12-07',
    });
  });

  it('after the gap with no price, takes the last one before the day as final; nothing without a price or a code', async () => {
    const { db } = fakeDb(seed(navs(['2026-12-04', 40])));
    expect(await purchasePrice(db, FUND, '2026-12-07', 4, '2026-12-20')).toEqual({
      nav: 40,
      date: '2026-12-04',
      pendingFor: null,
    });
    expect(await purchasePrice(db, FUND, '2026-12-17', 4, '2026-12-30')).toBeNull();
    expect(
      await purchasePrice(fakeDb(seed([])).db, FUND, '2026-12-08', 4, '2026-12-07'),
    ).toBeNull();
    const noCode = fakeDb({ mf_positions: [{ asset_id: FUND, amfi_code: null }] }).db;
    expect(await purchasePrice(noCode, FUND, '2026-12-08', 4, '2026-12-07')).toBeNull();
  });
});

describe('a first line typed in', () => {
  it('needs the units held from the app only when the fund has no count and no real line', async () => {
    const line = (source: string) => ({ asset_id: FUND, source, superseded_on: null });
    const db = (units: number | null, lines: Record<string, unknown>[]) =>
      fakeDb({ mf_positions: [{ asset_id: FUND, units }], mf_transactions: lines }).db;
    expect(await needsHeldUnits(db(null, []), FUND)).toBe(true);
    expect(await needsHeldUnits(db(null, [line('estimate')]), FUND)).toBe(true);
    expect(await needsHeldUnits(db(null, [line('cas')]), FUND)).toBe(false);
    expect(await needsHeldUnits(db(250, []), FUND)).toBe(false);
    expect(await needsHeldUnits(fakeDb({ mf_positions: [] }).db, FUND)).toBe(false);
  });

  it('marks the newest matching line as waiting, for a database that does not take the price day yet', async () => {
    const row = (id: string, created_at: string, over: Record<string, unknown> = {}) => ({
      id,
      asset_id: FUND,
      txn_on: '2026-12-07',
      source: 'manual',
      description: MANUAL_TXN_NOTE,
      amount: 500_000,
      superseded_on: null,
      created_at,
      ...over,
    });
    const { db, tables } = fakeDb({
      mf_transactions: [
        row('old', '2026-12-07T08:00:00Z'),
        row('new', '2026-12-07T09:00:00Z'),
        row('other', '2026-12-07T10:00:00Z', { amount: 1000 }),
      ],
    });
    const line = { assetId: FUND, date: '2026-12-07', amount: 500_000, priceDay: '2026-12-08' };
    expect(await markPendingPurchase(db, line)).toBe(true);
    expect(tables.mf_transactions!.map((l) => l.description)).toEqual([
      MANUAL_TXN_NOTE,
      pendingPriceNote('2026-12-08'),
      MANUAL_TXN_NOTE,
    ]);
    expect(await markPendingPurchase(db, { ...line, amount: 7 })).toBe(false);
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

  it("moves a first line's balance with its units, so the units held before it stay", async () => {
    // the fund's first line: 7,500.625 units held before it, 12,499.375 estimated on top
    const first = { ...waiting(), balance_units: 20_000 };
    const { db, tables } = fakeDb(base([first], navs(['2026-12-08', 41.25])));
    await pricePendingPurchases(db, { today: '2026-12-09' });
    const line = tables.mf_transactions![0]!;
    expect(line.units).toBe(12120.606);
    expect(Math.round((Number(line.balance_units) - Number(line.units)) * 1000) / 1000).toBe(
      7500.625,
    );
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
