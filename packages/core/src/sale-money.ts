/**
 * Money from a fund sale that has not reached a bank account yet. A fund statement records the sale on the day it is priced; the
 * fund house pays a few working days later, and an NRI's sale arrives short by the tax withheld. Until a bank credit for it is on
 * file the money is neither in the fund nor in a bank, so the sale is listed as awaited, and as late once the usual wait is over.
 *
 * A sale counts as paid when a credit on file, in any of the household's accounts, from the sale day on:
 *  - is the line the statement rules already tied to this fund (a fund sale of this amount in the CAS), or
 *  - is a credit from a fund house or clearing house (the rules' "fund sale") no other sale has taken, for between `minShare` of the
 *    sale and the sale itself (tax withheld and charges come off, nothing is added). Sales of one person on one day paid as one
 *    credit count together.
 *
 * Pure: no I/O.
 */
import { addWorkingDays } from './liquidity';

export interface SaleForMoney {
  /** the fund */
  assetId: string;
  ownerId: string;
  /** the day the statement prices the sale */
  date: string;
  /** rupees the statement says the sale paid (before tax withheld) */
  amount: number;
}

export interface CreditForMoney {
  id: string;
  date: string;
  /** + money in */
  amount: number;
  /** the statement rules' verdict: 'fund_sell' for a credit from a fund house or clearing house */
  cls: string;
  /** the fund the rules tied it to, when they did */
  fundId: string | null;
}

export interface SaleMoneySettings {
  today: string;
  /** sales older than this many days are not looked at (0 = never) */
  days: number;
  /** working days from the sale to the money in the bank */
  settleDays: number;
  /** days past the expected day before an awaited sale is called late */
  graceDays: number;
  /** the smallest share of the sale a credit for it can be (the rest is tax withheld and charges) */
  minShare: number;
}

export interface AwaitedSale extends SaleForMoney {
  /** the working day the money should have arrived by */
  expectedBy: string;
  /** past the expected day and the grace days with no credit on file */
  late: boolean;
}

const addDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export function salesAwaitingMoney(input: {
  sales: readonly SaleForMoney[];
  credits: readonly CreditForMoney[];
  settings: SaleMoneySettings;
}): AwaitedSale[] {
  const s = input.settings;
  if (s.days <= 0) return [];
  const from = addDays(s.today, -s.days);
  const recent = input.sales
    .filter((x) => x.amount > 0 && x.date >= from && x.date <= s.today)
    .sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
  if (recent.length === 0) return [];
  const credits = input.credits
    .filter((c) => c.amount > 0 && c.cls === 'fund_sell' && c.date >= addDays(from, -1))
    .sort((a, b) => a.date.localeCompare(b.date));
  const used = new Set<string>();
  const paid = new Set<SaleForMoney>();
  // the latest a credit can come and still be for a sale: well past the expected day (a credit is never matched before the sale)
  const until = (x: SaleForMoney) =>
    addDays(addWorkingDays(x.date, s.settleDays), s.graceDays + s.days);
  const fits = (c: CreditForMoney, date: string, amount: number, last: string) =>
    !used.has(c.id) &&
    c.date >= addDays(date, -1) &&
    c.date <= last &&
    c.amount <= amount + 1 &&
    c.amount >= amount * s.minShare;
  // 1. the credits the rules tied to the fund itself
  for (const x of recent) {
    const c = credits.find((k) => k.fundId === x.assetId && fits(k, x.date, x.amount, until(x)));
    if (c) {
      used.add(c.id);
      paid.add(x);
    }
  }
  // 2. a fund-house credit tied to no fund: one sale, else the sales of one person on one day together
  for (const x of recent) {
    if (paid.has(x)) continue;
    const c = credits.find((k) => k.fundId === null && fits(k, x.date, x.amount, until(x)));
    if (c) {
      used.add(c.id);
      paid.add(x);
    }
  }
  const groups = new Map<string, SaleForMoney[]>();
  for (const x of recent)
    if (!paid.has(x)) {
      const k = `${x.ownerId}|${x.date}`;
      const g = groups.get(k);
      if (g) g.push(x);
      else groups.set(k, [x]);
    }
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const total = g.reduce((a, x) => a + x.amount, 0);
    const c = credits.find((k) => k.fundId === null && fits(k, g[0]!.date, total, until(g[0]!)));
    if (c) {
      used.add(c.id);
      for (const x of g) paid.add(x);
    }
  }
  return recent
    .filter((x) => !paid.has(x))
    .map((x) => {
      const expectedBy = addWorkingDays(x.date, s.settleDays);
      return { ...x, expectedBy, late: s.today > addDays(expectedBy, s.graceDays) };
    });
}
