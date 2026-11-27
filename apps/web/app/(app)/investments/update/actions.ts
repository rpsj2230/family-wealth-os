'use server';

import { revalidatePath } from 'next/cache';
import { loadSettings } from '@fwos/data';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadContext } from '@/lib/data';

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

/** One purchase, SIP instalment, switch or sale entered by hand. */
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
  let price = nav === null || Number.isNaN(nav) ? null : nav;
  let priced = false;
  if (!all && (units === null || Number.isNaN(units)) && price === null) {
    // neither the units nor the price typed: the fund's published price for the day (the next one out within the Settings gap, else
    // the last before it), so a date and an amount are enough; the fund statement brings the exact units later
    price = await publishedPrice(supabase as unknown as SupabaseClient, asset, date);
    if (price === null)
      return {
        ok: false,
        message:
          'No published price is on file for this fund near that day: enter the units or the price per unit.',
      };
    priced = true;
  }
  const kind = String(f.get('kind') ?? '');
  // a purchase's units are bought with the amount less stamp duty (Settings > Tax harvesting): worked out here when only the price
  // is known, so the units are what the fund house allots, not the amount over the price
  let unitsToSave = all || units === null || Number.isNaN(units) ? null : units;
  let stamp = 0;
  if (unitsToSave === null && !all && price !== null && price > 0 && BUY_KINDS.has(kind)) {
    stamp = (await loadSettings(supabase as unknown as SupabaseClient)).config.harvest.stampDutyPct;
    unitsToSave = Math.round(((amount * (1 - stamp)) / price) * 1000) / 1000;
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
    },
  });
  if (res.error) return { ok: false, message: res.error.message };
  revalidatePath('/investments');
  revalidatePath(`/asset/${asset}`);
  revalidatePath('/');
  return {
    ok: true,
    message: all
      ? 'Sale of every unit added: the fund is closed and its SIP stopped from that day. The profit is booked profit in the fund’s sales.'
      : priced
        ? `Transaction added at the published price of ${price}${stamp > 0 ? `, ${unitsToSave} units after stamp duty` : ''} (estimated until the fund statement); units and amount invested updated.`
        : stamp > 0
          ? `Transaction added: ${unitsToSave} units, after stamp duty; units and amount invested updated.`
          : 'Transaction added; units and amount invested updated.',
  };
}

/** Kinds that buy units, on which stamp duty is taken from the amount before the units are allotted. */
const BUY_KINDS = new Set(['purchase', 'sip', 'switch_in']);

/** The fund's published price for a day: the first within the Settings gap from it, else the last before it within the gap. */
async function publishedPrice(
  db: SupabaseClient,
  assetId: string,
  date: string,
): Promise<number | null> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const [asset, settings] = await Promise.all([
    db.from('assets').select('amfi_code').eq('id', assetId).maybeSingle(),
    loadSettings(db),
  ]);
  const code = (asset.data as { amfi_code?: string | null } | null)?.amfi_code;
  if (!code) return null;
  const gap = settings.config.funds.navGapDays;
  const shift = (n: number) =>
    new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const [after, before] = await Promise.all([
    db
      .from('mf_navs')
      .select('nav')
      .eq('amfi_code', code)
      .gte('nav_date', date)
      .lte('nav_date', shift(gap))
      .order('nav_date', { ascending: true })
      .limit(1),
    db
      .from('mf_navs')
      .select('nav')
      .eq('amfi_code', code)
      .lt('nav_date', date)
      .gte('nav_date', shift(-gap))
      .order('nav_date', { ascending: false })
      .limit(1),
  ]);
  const row = (after.data?.[0] ?? before.data?.[0]) as { nav?: number | string } | undefined;
  const n = row?.nav === undefined ? NaN : Number(row.nav);
  return n > 0 ? n : null;
}
