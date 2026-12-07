/**
 * A fund's published price for a day, and the units a purchase buys at it. Used by Investments → Update → Add a transaction
 * (apps/web/app/(app)/investments/update/actions.ts) and by the by-hand jobs that record a purchase the same way while the site is
 * down (workers/src). No Next.js imports, so the workers can use it as it is.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

/** Kinds that buy units, on which stamp duty is taken from the amount before the units are allotted. */
export const BUY_KINDS: ReadonlySet<string> = new Set(['purchase', 'sip', 'switch_in']);

/**
 * The units a purchase buys: the amount less stamp duty (a fraction, Settings → Tax harvesting), over the price, to three decimals
 * as the fund houses allot them.
 */
export function unitsBought(amount: number, price: number, stampDuty: number): number {
  if (!(amount > 0) || !(price > 0)) throw new Error('an amount and a price above zero are needed');
  return Math.round(((amount * (1 - stampDuty)) / price) * 1000) / 1000;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const shift = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * The fund's published price for a day: the first one on or after it within `gapDays` (Settings → Funds), else the last one before it
 * within the gap; with the day it is for. Null when the fund has no AMFI code or no price is that near. The code is on the fund's
 * position (mf_positions), not on the holding itself.
 */
export async function publishedPrice(
  db: SupabaseClient,
  assetId: string,
  date: string,
  gapDays: number,
): Promise<{ nav: number; date: string } | null> {
  if (!DATE.test(date)) return null;
  const pos = await db
    .from('mf_positions')
    .select('amfi_code')
    .eq('asset_id', assetId)
    .maybeSingle();
  const code = (pos.data as { amfi_code?: string | null } | null)?.amfi_code;
  if (!code) return null;
  const [after, before] = await Promise.all([
    db
      .from('mf_navs')
      .select('nav, nav_date')
      .eq('amfi_code', code)
      .gte('nav_date', date)
      .lte('nav_date', shift(date, gapDays))
      .order('nav_date', { ascending: true })
      .limit(1),
    db
      .from('mf_navs')
      .select('nav, nav_date')
      .eq('amfi_code', code)
      .lt('nav_date', date)
      .gte('nav_date', shift(date, -gapDays))
      .order('nav_date', { ascending: false })
      .limit(1),
  ]);
  const row = (after.data?.[0] ?? before.data?.[0]) as
    { nav?: number | string; nav_date?: string } | undefined;
  const nav = row?.nav === undefined ? NaN : Number(row.nav);
  return nav > 0 && row?.nav_date ? { nav, date: row.nav_date } : null;
}
