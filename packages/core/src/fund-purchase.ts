/**
 * A purchase entered by hand (Investments → Update → Add a transaction, or a by-hand job while the site is down): the units it buys,
 * and the mark it carries while the price of its day is not out yet.
 *
 * Fund houses allot the units at the price of the day the money is in before the cut-off, published that evening. A purchase entered
 * earlier is recorded at once, its units estimated at the latest price, and its line says which day's price will set them. The morning
 * price job sets the units as soon as that price is on file (data: fund-price.ts, pricePendingPurchases) and removes the mark; the next
 * fund statement then replaces the line with its own, as it does every line entered by hand.
 */

/** Kinds that buy units, on which stamp duty is taken from the amount before the units are allotted. */
export const BUY_KINDS: ReadonlySet<string> = new Set(['purchase', 'sip', 'switch_in']);

/** The wording of a line entered by hand whose units are final. */
export const MANUAL_TXN_NOTE = 'Entered by hand';

/**
 * The units a purchase buys: the amount less stamp duty (a fraction, Settings → Tax harvesting), over the price, to three decimals
 * as the fund houses allot them.
 */
export function unitsBought(amount: number, price: number, stampDuty: number): number {
  if (!(amount > 0) || !(price > 0)) throw new Error('an amount and a price above zero are needed');
  return Math.round(((amount * (1 - stampDuty)) / price) * 1000) / 1000;
}

const PENDING = /^Entered by hand; units estimated until the price of (\d{4}-\d{2}-\d{2}) is out$/;

/** The wording of a line entered by hand whose units wait for the price of `day` (YYYY-MM-DD). */
export const pendingPriceNote = (day: string): string =>
  `Entered by hand; units estimated until the price of ${day} is out`;

/** The day whose price will set this line's units, when it is still waiting for it; else null. */
export function pendingPriceDay(description: string | null | undefined): string | null {
  return PENDING.exec(description ?? '')?.[1] ?? null;
}

/** For a search: the start every waiting line's wording has. */
export const PENDING_PRICE_PREFIX = 'Entered by hand; units estimated until the price of ';

/**
 * A waiting purchase once its price is known: its units, and what the fund's unit count gains or loses. The count changes only when
 * it already includes the line (counted on or after the line's day); otherwise the line is counted on top of it and carries the
 * change itself.
 */
export function pricedPurchase(
  line: { txnOn: string; amount: number; units: number },
  nav: number,
  stampDuty: number,
  count: { units: number | null; asOf: string | null },
): { units: number; countUnits: number | null } {
  const units = unitsBought(Math.abs(line.amount), nav, stampDuty);
  const inCount = count.units !== null && count.asOf !== null && count.asOf >= line.txnOn;
  return {
    units,
    countUnits: inCount ? Math.round((count.units! + units - line.units) * 10_000) / 10_000 : null,
  };
}
