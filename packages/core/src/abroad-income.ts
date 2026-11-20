/**
 * Money that arrives in, or leaves, the family's accounts abroad (Singapore) with no transfer on file to explain it: by its nature
 * the family's income (salary) when the balance rises, and money spent abroad when it falls. Those accounts have balances but no
 * statements, so without this rule every salary would stay "not yet explained" forever.
 *
 * Between two balances of an account abroad, in its own currency: the change, less the transfers on file into and out of it (Wise to
 * India, between the family's accounts), is money from outside, dated the later balance and valued at its exchange rate. Exchange
 * rate moves are left to earnings, as they are worked out in the account's currency. Pure: no I/O.
 */
import type { LedgerMove } from './capital';
import type { PosRecord, PositionInput } from './position';

export interface AbroadMove {
  movedOn: string;
  amount: number;
  currency: string;
  fromAssetId: string | null;
  toAssetId: string | null;
  status: string;
}

export function abroadIncomeMoves(
  position: PositionInput,
  moves: readonly AbroadMove[],
  /** Settings: a change smaller than this many rupees is left as it is */
  minimum = 1,
  /** Settings: a rise is shown as salary saved (on its own line in what was saved) */
  salary = false,
): LedgerMove[] {
  const out: LedgerMove[] = [];
  const confirmed = moves.filter((m) => m.status === 'confirmed');
  for (const a of position.assets) {
    if (a.type !== 'bank_account' || a.currency === 'INR' || a.status === 'gifted') continue;
    const recs = [
      ...new Map(a.records.filter((r) => !r.sheet).map((r) => [r.date, r])).values(),
    ].sort((x, y) => x.date.localeCompare(y.date));
    // the rate on the record, else the latest on file on or before its day
    const series = position.config.fx?.[a.currency] ?? [];
    const rate = (r: (typeof recs)[number]) =>
      r.fxRate ?? series.filter((x) => x.date <= r.date).pop()?.rate ?? series[0]?.rate ?? null;
    for (let i = 1; i < recs.length; i++) {
      const r1 = recs[i - 1]!;
      const r2 = recs[i]!;
      const fx = rate(r2);
      if (!fx || !(fx > 0)) continue;
      // the transfers on file in the stretch, in the account's own currency
      let moved = 0;
      for (const m of confirmed) {
        if (m.movedOn <= r1.date || m.movedOn > r2.date) continue;
        const sign = m.toAssetId === a.assetId ? 1 : m.fromAssetId === a.assetId ? -1 : 0;
        if (!sign) continue;
        moved += sign * (m.currency === a.currency ? m.amount : m.amount / fx);
      }
      const rest = r2.amount - r1.amount - moved;
      const inr = Math.round(rest * fx * 100) / 100;
      if (Math.abs(inr) < minimum) continue;
      // a rise is salary saved (Settings), a fall money spent abroad: both money saved, never earnings
      out.push({ date: r2.date, amount: inr, kind: inr > 0 && salary ? 'salary' : 'external' });
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------
// Gaps between two balances
// ------------------------------------------------------------------------------------------------
const DAY_MS = 86_400_000;
const daysBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / DAY_MS;

/** The last day of every calendar month that ends strictly after `from` and strictly before `to`. */
function monthEndsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  for (;;) {
    const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    if (end >= to) break;
    if (end > from) out.push(end);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

/**
 * The position with a balance estimated at every month end between two balances of an account abroad that are more than a month
 * apart (Settings: capital.spreadAbroadGaps). The balances abroad are entered by hand, sometimes two or three months apart; without
 * this the whole change between them (salary saved, money spent) lands in the month of the later balance, and a gap across 1 April
 * puts the months before it into the new financial year.
 *
 * Each estimate is the earlier balance, plus the transfers on file up to that day (they happened on their own dates), plus the rest
 * of the change in proportion to the days gone: money from outside taken to come in evenly across the gap. The balances entered are
 * never changed, nothing is added after the latest one (what came in since is not known yet), and the estimates are marked so a page
 * can say so. Totals over a whole gap are the same as without it; only how they split between months changes. Pure.
 */
export function spreadAbroadGaps(
  position: PositionInput,
  moves: readonly AbroadMove[],
  on = true,
): PositionInput {
  if (!on) return position;
  const confirmed = moves.filter((m) => m.status === 'confirmed');
  let changed = false;
  const assets = position.assets.map((a) => {
    if (a.type !== 'bank_account' || a.currency === 'INR' || a.status === 'gifted') return a;
    const recs = [
      ...new Map(
        a.records.filter((r) => !r.sheet && !r.spread).map((r) => [r.date, r] as const),
      ).values(),
    ].sort((x, y) => x.date.localeCompare(y.date));
    const series = position.config.fx?.[a.currency] ?? [];
    const rateOn = (d: string, own: number | null) =>
      own ?? series.filter((x) => x.date <= d).pop()?.rate ?? series[0]?.rate ?? null;
    // a transfer on file between the two days, in the account's own currency (+ in, - out)
    const movedIn = (from: string, to: string, fx: number) =>
      confirmed.reduce((t, m) => {
        if (m.movedOn <= from || m.movedOn > to) return t;
        const sign = m.toAssetId === a.assetId ? 1 : m.fromAssetId === a.assetId ? -1 : 0;
        return sign ? t + sign * (m.currency === a.currency ? m.amount : m.amount / fx) : t;
      }, 0);
    const added: PosRecord[] = [];
    for (let i = 1; i < recs.length; i++) {
      const r1 = recs[i - 1]!;
      const r2 = recs[i]!;
      const ends = monthEndsBetween(r1.date, r2.date);
      if (ends.length === 0) continue;
      const fx2 = rateOn(r2.date, r2.fxRate);
      if (!fx2 || !(fx2 > 0)) continue;
      const rest = r2.amount - r1.amount - movedIn(r1.date, r2.date, fx2);
      const span = daysBetween(r1.date, r2.date);
      for (const d of ends) {
        const amount =
          r1.amount + movedIn(r1.date, d, fx2) + rest * (daysBetween(r1.date, d) / span);
        added.push({
          date: d,
          amount: Math.round(amount * 100) / 100,
          currency: a.currency,
          // the day's rate from the series, else the rate of the balances either side, so the month is never left without one
          fxRate: rateOn(d, null) ?? r2.fxRate ?? r1.fxRate ?? null,
          spread: true,
        });
      }
    }
    if (added.length === 0) return a;
    changed = true;
    return {
      ...a,
      records: [...a.records, ...added].sort((x, y) => x.date.localeCompare(y.date)),
    };
  });
  return changed ? { ...position, assets } : position;
}
