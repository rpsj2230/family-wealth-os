import { describe, expect, it } from 'vitest';
import {
  BUY_KINDS,
  MANUAL_TXN_NOTE,
  PENDING_PRICE_PREFIX,
  pendingPriceDay,
  pendingPriceNote,
  pricedPurchase,
  unitsBought,
} from '../src/fund-purchase';

describe('unitsBought', () => {
  it('takes stamp duty off the amount first and keeps three decimals, as fund houses allot', () => {
    // 5,00,000 less 0.005% = 4,99,975 at 41.25 = 12,120.606… units
    expect(unitsBought(500_000, 41.25, 0.00005)).toBe(12120.606);
    expect(unitsBought(5_000, 100, 0)).toBe(50);
  });

  it('refuses a zero amount or price', () => {
    expect(() => unitsBought(0, 41.25, 0.00005)).toThrow();
    expect(() => unitsBought(1000, 0, 0.00005)).toThrow();
  });

  it('applies to the kinds that buy units only', () => {
    expect([...BUY_KINDS].sort()).toEqual(['purchase', 'sip', 'switch_in']);
  });
});

describe('a purchase waiting for the price of its day', () => {
  it('says which day it waits for, and only a waiting line says so', () => {
    const note = pendingPriceNote('2026-12-08');
    expect(note.startsWith(PENDING_PRICE_PREFIX)).toBe(true);
    expect(note.length).toBeLessThanOrEqual(200);
    expect(pendingPriceDay(note)).toBe('2026-12-08');
    expect(pendingPriceDay(MANUAL_TXN_NOTE)).toBeNull();
    expect(pendingPriceDay('Estimated SIP instalment, not yet on a statement')).toBeNull();
    expect(pendingPriceDay(null)).toBeNull();
  });

  it("sets the units at the day's price and moves the count by the difference when the count includes the line", () => {
    // recorded at an older price (40): 12,499.375 units; the day's price is 41.25
    const line = { txnOn: '2026-12-07', amount: 500_000, units: 12499.375 };
    const r = pricedPurchase(line, 41.25, 0.00005, { units: 20_000, asOf: '2026-12-07' });
    expect(r.units).toBe(12120.606);
    expect(r.countUnits).toBe(Math.round((20_000 + 12120.606 - 12499.375) * 10_000) / 10_000);
  });

  it('leaves the count alone when the line is counted on top of it (or there is no count)', () => {
    const line = { txnOn: '2026-12-07', amount: 500_000, units: 12499.375 };
    expect(
      pricedPurchase(line, 41.25, 0.00005, { units: 20_000, asOf: '2026-11-17' }).countUnits,
    ).toBeNull();
    expect(pricedPurchase(line, 41.25, 0.00005, { units: null, asOf: null }).countUnits).toBeNull();
  });
});
