'use server';

import { revalidatePath } from 'next/cache';
import { BUY_KINDS, unitsBought } from '@fwos/core';
import {
  loadSettings,
  markPendingPurchase,
  needsHeldUnits,
  publishedPrice,
  purchasePrice,
} from '@fwos/data';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadContext } from '@/lib/data';
import { loadPortfolio, todayDate } from '@/lib/portfolio-data';

const uuid = /^[0-9a-f-]{36}$/;
const num = (v: unknown): number | null => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(String(v).replace(/[,\s₹]/g, ''));
  return Number.isFinite(n) ? n : NaN;
};

export interface FundUpdateRow {
  assetId: string;
  units: string;
  nav: string;
  value: string;
  invested: string;
  sipMonthly: string;
}

/** Saves the monthly fund figures in one go: units, price, value (units × price unless typed), amount invested and the SIP. */
export async function saveFundUpdate(
  asOf: string,
  rows: FundUpdateRow[],
): Promise<{ ok: boolean; message: string }> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf))
    return { ok: false, message: 'Choose the date of these figures.' };
  const out: Record<string, unknown>[] = [];
  for (const r of rows) {
    if (!uuid.test(r.assetId)) return { ok: false, message: 'A fund in the list is not valid.' };
    const units = num(r.units);
    const nav = num(r.nav);
    let value = num(r.value);
    const invested = num(r.invested);
    const sip = num(r.sipMonthly);
    if ([units, nav, value, invested, sip].some((x) => x !== null && Number.isNaN(x)))
      return { ok: false, message: 'Some figures are not numbers.' };
    if (value === null && units !== null && nav !== null)
      value = Math.round(units * nav * 100) / 100;
    // an untouched row (no value at all) is skipped
    if (value === null) continue;
    out.push({
      assetId: r.assetId,
      asOf,
      units,
      nav,
      value,
      invested,
      ...(r.sipMonthly.trim() !== '' || sip === null ? { sipMonthly: sip } : {}),
    });
  }
  if (out.length === 0)
    return {
      ok: false,
      message: 'Nothing to save: enter units and a price (or a value) for at least one fund.',
    };
  const res = await supabase.rpc('save_fund_update', { p_household: householdId, p_rows: out });
  if (res.error) return { ok: false, message: res.error.message };
  revalidatePath('/investments');
  revalidatePath('/');
  return { ok: true, message: `Saved ${out.length} fund${out.length === 1 ? '' : 's'}.` };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const longDay = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

/**
 * One purchase, SIP instalment, switch or sale entered by hand. With neither the units nor the price typed, the fund's published price
 * is used. A purchase whose price is not out yet (today's, or a later day named as its price day) is recorded at once at the latest
 * price, and the morning price job sets its units when that price is published (core: fund-purchase.ts).
 */
export async function addFundTransaction(
  _prev: { ok: boolean; message: string } | null,
  f: FormData,
): Promise<{ ok: boolean; message: string }> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const asset = String(f.get('asset') ?? '');
  if (!uuid.test(asset)) return { ok: false, message: 'Choose the fund.' };
  const amount = num(f.get('amount'));
  const units = num(f.get('units'));
  const nav = num(f.get('nav'));
  if (amount === null || Number.isNaN(amount) || amount <= 0)
    return { ok: false, message: 'Enter the amount.' };
  const all = String(f.get('all') ?? '') === '1' || f.get('all') === 'on';
  const date = String(f.get('date') ?? '');
  const kind = String(f.get('kind') ?? '');
  const buy = BUY_KINDS.has(kind);
  // the day whose price the fund house allots at, when it is not the payment day (a payment after the cut-off, or before a holiday)
  const priceOn = String(f.get('price_on') ?? '').trim();
  if (priceOn !== '') {
    if (!buy)
      return { ok: false, message: 'A price day applies to a purchase only: leave it empty.' };
    if (!DAY.test(priceOn) || !DAY.test(date) || priceOn < date)
      return { ok: false, message: 'The price day must be the payment day or a later one.' };
  }
  const db = supabase as unknown as SupabaseClient;
  let config: Awaited<ReturnType<typeof loadSettings>>['config'] | null = null;
  const settings = async () => (config ??= (await loadSettings(db)).config);
  let price = nav === null || Number.isNaN(nav) ? null : nav;
  let priced = false;
  let pendingFor: string | null = null;
  if (!all && (units === null || Number.isNaN(units)) && price === null) {
    // neither the units nor the price typed: the fund's published price, so a date and an amount are enough. A purchase takes the
    // price of its price day, and is recorded at the latest price while that one is not out; anything else takes the price of its
    // date (the next one out within the Settings gap, else the last before it). The fund statement brings the exact units later.
    const gap = (await settings()).funds.navGapDays;
    if (buy) {
      const today = todayDate().toISOString().slice(0, 10);
      const p = await purchasePrice(db, asset, priceOn || date, gap, today);
      price = p?.nav ?? null;
      pendingFor = p?.pendingFor ?? null;
    } else price = (await publishedPrice(db, asset, date, gap))?.nav ?? null;
    if (price === null)
      return {
        ok: false,
        message:
          'No published price is on file for this fund near that day: enter the units or the price per unit.',
      };
    priced = true;
  }
  // a purchase's units are bought with the amount less stamp duty (Settings > Tax harvesting): worked out here when only the price
  // is known, so the units are what the fund house allots, not the amount over the price
  let unitsToSave = all || units === null || Number.isNaN(units) ? null : units;
  let stamp = 0;
  if (unitsToSave === null && !all && price !== null && price > 0 && buy) {
    stamp = (await settings()).harvest.stampDutyPct;
    unitsToSave = unitsBought(amount, price, stamp);
  }
  // a fund with no unit count and no line yet holds the units rebuilt from its plan: the first line carries them, so they are not lost
  let held: number | null = null;
  if (!all && (await needsHeldUnits(db, asset))) {
    const known = (await loadPortfolio(supabase)).fundInfo[asset]?.units;
    held = typeof known === 'number' && known > 0 ? known : null;
  }
  const res = await supabase.rpc('add_fund_transaction', {
    p_household: householdId,
    p_asset: asset,
    p: {
      date,
      kind,
      amount,
      units: unitsToSave,
      nav: price,
      all,
      ...(pendingFor ? { price_on: pendingFor } : {}),
      ...(held !== null ? { held } : {}),
    },
  });
  if (res.error) return { ok: false, message: res.error.message };
  const saved = (res.data ?? {}) as { lineId?: string; kept?: number };
  // a database that does not take the price day yet (its update arrives with the next deploy) answers with no line id: mark the line here
  if (pendingFor && !saved.lineId)
    await markPendingPurchase(db, { assetId: asset, date, amount, priceDay: pendingFor });
  revalidatePath('/investments');
  revalidatePath(`/asset/${asset}`);
  revalidatePath('/');
  const kept =
    (saved.kept ?? 0) > 0
      ? ` ${saved.kept} assumed SIP instalment${saved.kept === 1 ? ' is' : 's are'} kept until the fund statement.`
      : '';
  return {
    ok: true,
    message: all
      ? 'Sale of every unit added: the fund is closed and its SIP stopped from that day. The profit is booked profit in the fund’s sales.'
      : pendingFor
        ? `Purchase recorded now with ${unitsToSave} units estimated at the latest price (${price}). The price of ${longDay(pendingFor)} is not out yet: the units are corrected by themselves on the morning after it is published.${kept}`
        : priced
          ? `Transaction added at the published price of ${price}${stamp > 0 ? `, ${unitsToSave} units after stamp duty` : ''} (estimated until the fund statement); units and amount invested updated.${kept}`
          : stamp > 0
            ? `Transaction added: ${unitsToSave} units, after stamp duty; units and amount invested updated.${kept}`
            : `Transaction added; units and amount invested updated.${kept}`,
  };
}
