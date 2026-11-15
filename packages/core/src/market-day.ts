/**
 * Which fund price move is "today's". Indian fund prices (NAVs) are set once per Indian working day and come out that evening, so the
 * day that counts is the date in India, not the server's (UTC) date: the morning summary runs at 19:53 UTC, which is already the next
 * day in India and Singapore. Pure.
 *
 * A fund's last move (from its last two prices) belongs to today's change only while it is new: its later price is from yesterday or
 * today, Indian time. On a weekend or a market holiday no new price comes out, so the fund part of today's change is nil instead of
 * repeating the last working day's move; each move is reported in exactly one daily summary.
 */

/** India's offset from UTC (no daylight saving): 5 h 30 min. A fact of the market, not a setting. */
const INDIA_OFFSET_MS = 5.5 * 3_600_000;

/** Today's date in India, as YYYY-MM-DD. */
export function marketDay(now: Date = new Date()): string {
  return new Date(now.getTime() + INDIA_OFFSET_MS).toISOString().slice(0, 10);
}

/** The day before an ISO date. */
const dayBefore = (iso: string): string => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

/** Whether a price move ending on `to` is today's (its later price is from yesterday or today in India). */
export function isFreshMove(to: string | null | undefined, day: string): boolean {
  return !!to && to >= dayBefore(day);
}
