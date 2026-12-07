/**
 * Fund prices for purchases entered by hand: the published price of a day (Add a transaction, the by-hand jobs), and the morning step
 * that sets the units of the purchases recorded before the price of their day was out (core: fund-purchase.ts). Works with a user
 * client (row-level security) or the service role.
 */
import {
  BUY_KINDS,
  MANUAL_TXN_NOTE,
  PENDING_PRICE_PREFIX,
  pendingPriceDay,
  pendingPriceNote,
  pricedPurchase,
} from '@fwos/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadSettings } from './settings';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const shift = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

type NavRow = { nav_date: string; nav: number | string };
const first = (rows: NavRow[], newest: boolean) =>
  [...rows]
    .filter((r) => Number(r.nav) > 0)
    .sort((a, b) => (a.nav_date < b.nav_date ? -1 : 1) * (newest ? -1 : 1))[0];

/**
 * The fund's published price for a day: the first one on or after it within `gapDays` (Settings → Funds), else the last one before
 * it within the gap; with the day it is for. Null when the fund has no AMFI code or no price is that near. The code is on the fund's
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
  const rows = await db
    .from('mf_navs')
    .select('nav_date, nav')
    .eq('amfi_code', code)
    .gte('nav_date', shift(date, -gapDays))
    .lte('nav_date', shift(date, gapDays));
  const all = (rows.data ?? []) as NavRow[];
  const row =
    first(
      all.filter((r) => r.nav_date >= date),
      false,
    ) ??
    first(
      all.filter((r) => r.nav_date < date),
      true,
    );
  return row ? { nav: Number(row.nav), date: row.nav_date } : null;
}

/** The latest published price of a scheme on or before a day, whatever its age (an estimate's stand-in). */
export async function latestPrice(
  db: SupabaseClient,
  code: string,
  onOrBefore: string,
): Promise<{ nav: number; date: string } | null> {
  const rows = await db
    .from('mf_navs')
    .select('nav_date, nav')
    .eq('amfi_code', code)
    .lte('nav_date', onOrBefore)
    .order('nav_date', { ascending: false })
    .limit(1);
  const row = first((rows.data ?? []) as NavRow[], true);
  return row ? { nav: Number(row.nav), date: row.nav_date } : null;
}

/**
 * The price that sets a waiting purchase's units: the day's own, or the first one after it within the gap (a holiday). Once the gap
 * has passed with none (the scheme published nothing), the last one before the day within the gap, as the form takes it. Else null:
 * the purchase keeps waiting.
 */
async function priceThatSets(
  db: SupabaseClient,
  code: string,
  day: string,
  gapDays: number,
  today: string,
): Promise<{ nav: number; date: string } | null> {
  const rows = await db
    .from('mf_navs')
    .select('nav_date, nav')
    .eq('amfi_code', code)
    .gte('nav_date', shift(day, -gapDays))
    .lte('nav_date', shift(day, gapDays));
  const all = (rows.data ?? []) as NavRow[];
  const on =
    first(
      all.filter((r) => r.nav_date >= day),
      false,
    ) ??
    (today > shift(day, gapDays)
      ? first(
          all.filter((r) => r.nav_date < day),
          true,
        )
      : undefined);
  return on ? { nav: Number(on.nav), date: on.nav_date } : null;
}

/**
 * The price a purchase typed in is recorded at, when neither its units nor its price were given. `priceDay` is the day whose price the
 * fund house allots at: the payment day, or a later one the person names. When that price is on file (or the next one after a
 * holiday), it is final. While it is not out yet, the purchase is recorded at the latest price on file and `pendingFor` names the day
 * it waits for: the morning price job then sets its units (pricePendingPurchases). Null when the fund has no code or no price at all.
 */
export async function purchasePrice(
  db: SupabaseClient,
  assetId: string,
  priceDay: string,
  gapDays: number,
  today: string,
): Promise<{ nav: number; date: string; pendingFor: string | null } | null> {
  if (!DATE.test(priceDay) || !DATE.test(today)) return null;
  const pos = await db
    .from('mf_positions')
    .select('amfi_code')
    .eq('asset_id', assetId)
    .maybeSingle();
  const code = (pos.data as { amfi_code?: string | null } | null)?.amfi_code;
  if (!code) return null;
  const set = await priceThatSets(db, code, priceDay, gapDays, today);
  if (set) return { ...set, pendingFor: null };
  if (today > shift(priceDay, gapDays)) return null;
  const latest = await latestPrice(db, code, today);
  return latest ? { ...latest, pendingFor: priceDay } : null;
}

/**
 * Whether the app must say what a fund holds before its first line is typed in: the fund has no unit count and no statement or
 * hand-entered line, so its units are the ones rebuilt from its plan, which only the app knows (the database function takes them as
 * `held` and keeps them as the line's opening balance).
 */
export async function needsHeldUnits(db: SupabaseClient, assetId: string): Promise<boolean> {
  const pos = await db.from('mf_positions').select('units').eq('asset_id', assetId).maybeSingle();
  const units = (pos.data as { units?: number | string | null } | null)?.units;
  if (!pos.data || (units !== null && units !== undefined)) return false;
  const lines = await db
    .from('mf_transactions')
    .select('id, source')
    .eq('asset_id', assetId)
    .is('superseded_on', null);
  return !((lines.data ?? []) as { source: string }[]).some(
    (l) => l.source !== 'estimate' && l.source !== 'bank',
  );
}

/**
 * Marks the purchase just typed in as waiting for the price of `priceDay`, for a database whose add_fund_transaction does not take the
 * price day yet (it answers with no line id): the newest line entered by hand for that fund, day and amount. True when a line was marked.
 */
export async function markPendingPurchase(
  db: SupabaseClient,
  line: { assetId: string; date: string; amount: number; priceDay: string },
): Promise<boolean> {
  const found = await db
    .from('mf_transactions')
    .select('id, created_at')
    .eq('asset_id', line.assetId)
    .eq('txn_on', line.date)
    .eq('source', 'manual')
    .eq('description', MANUAL_TXN_NOTE)
    .eq('amount', line.amount)
    .is('superseded_on', null)
    .order('created_at', { ascending: false })
    .limit(1);
  const id = ((found.data ?? []) as { id: string }[])[0]?.id;
  if (!id) return false;
  const up = await db
    .from('mf_transactions')
    .update({ description: pendingPriceNote(line.priceDay) })
    .eq('id', id)
    .select('id');
  return !up.error && (up.data ?? []).length > 0;
}

export interface PendingPriceReport {
  /** purchases waiting for their day's price before this run */
  waiting: number;
  /** of them, priced now */
  priced: number;
}

interface Waiting {
  id: string;
  household_id: string;
  asset_id: string;
  txn_on: string;
  kind: string;
  amount: number | string;
  units: number | string;
  /** the units held after the line, on a fund's first line (it carries what was held before it) */
  balance_units: number | string | null;
  description: string;
}

/**
 * The morning step after the prices are loaded: each purchase entered before the price of its day was out gets the units that price
 * buys (after stamp duty), its line loses the mark, and the fund's unit count follows when it includes the line. A purchase a statement
 * has replaced is not touched. Safe to run again: a line is priced once.
 */
export async function pricePendingPurchases(
  db: SupabaseClient,
  opts: { householdId?: string; today: string },
): Promise<PendingPriceReport> {
  let q = db
    .from('mf_transactions')
    .select('id, household_id, asset_id, txn_on, kind, amount, units, balance_units, description')
    .eq('source', 'manual')
    .is('superseded_on', null)
    .like('description', `${PENDING_PRICE_PREFIX}%`);
  if (opts.householdId) q = q.eq('household_id', opts.householdId);
  const res = await q;
  if (res.error) throw new Error(`waiting purchases: ${res.error.message}`);
  const lines = ((res.data ?? []) as Waiting[])
    .filter((l) => pendingPriceDay(l.description) && BUY_KINDS.has(l.kind) && Number(l.amount) > 0)
    .sort((a, b) => (a.txn_on < b.txn_on ? -1 : a.txn_on > b.txn_on ? 1 : 0));
  const report: PendingPriceReport = { waiting: lines.length, priced: 0 };
  if (lines.length === 0) return report;

  const pos = await db
    .from('mf_positions')
    .select('asset_id, amfi_code, units, units_as_of')
    .in('asset_id', [...new Set(lines.map((l) => l.asset_id))]);
  if (pos.error) throw new Error(`positions: ${pos.error.message}`);
  const posOf = new Map(
    (
      (pos.data ?? []) as {
        asset_id: string;
        amfi_code: string | null;
        units: number | string | null;
        units_as_of: string | null;
      }[]
    ).map((p) => [p.asset_id, p]),
  );
  const settings = new Map<string, { stamp: number; gap: number }>();
  for (const hh of new Set(lines.map((l) => l.household_id))) {
    const { config } = await loadSettings(db, hh);
    settings.set(hh, { stamp: config.harvest.stampDutyPct, gap: config.funds.navGapDays });
  }

  for (const l of lines) {
    const p = posOf.get(l.asset_id);
    if (!p?.amfi_code) continue;
    const s = settings.get(l.household_id)!;
    const price = await priceThatSets(
      db,
      p.amfi_code,
      pendingPriceDay(l.description)!,
      s.gap,
      opts.today,
    );
    if (!price) continue;
    const plan = pricedPurchase(
      { txnOn: l.txn_on, amount: Number(l.amount), units: Number(l.units) },
      price.nav,
      s.stamp,
      { units: p.units === null ? null : Number(p.units), asOf: p.units_as_of },
    );
    // only while the line still waits (the mark is part of the match), so a second run never prices it twice
    const up = await db
      .from('mf_transactions')
      .update({
        units: plan.units,
        nav: price.nav,
        description: MANUAL_TXN_NOTE,
        // a first line keeps the units held before it: its balance moves with its own units
        ...(l.balance_units === null || l.balance_units === undefined
          ? {}
          : {
              balance_units:
                Math.round((Number(l.balance_units) + plan.units - Number(l.units)) * 10_000) /
                10_000,
            }),
      })
      .eq('id', l.id)
      .eq('description', l.description)
      .select('id');
    if (up.error) throw new Error(`pricing a purchase: ${up.error.message}`);
    if ((up.data ?? []).length === 0) continue;
    if (plan.countUnits !== null) {
      const c = await db
        .from('mf_positions')
        .update({ units: plan.countUnits })
        .eq('asset_id', l.asset_id);
      if (c.error) throw new Error(`the fund's unit count: ${c.error.message}`);
      p.units = plan.countUnits;
    }
    report.priced++;
  }
  return report;
}
