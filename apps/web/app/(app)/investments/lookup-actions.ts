'use server';

import { revalidatePath } from 'next/cache';
import { suggestSchemes } from '@fwos/ingest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadContext } from '@/lib/data';
import {
  lookupFund,
  txnNav,
  type FundLookup,
  type LookupInput,
  type TxnNav,
} from '@/lib/fund-lookup';
import { dbLookupIo, fetchJson } from '@/lib/fund-lookup-io';
import { approveMatch, type ApproveDeps } from '@/lib/scheme-approve';
import { schemesForFund } from '@/lib/scheme-pool';

const UUID = /^[0-9a-f-]{36}$/;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const today = () => new Date().toISOString().slice(0, 10);

/** What the official list and prices say about a fund being added, as the person types (nothing is saved). */
export async function lookupNewFund(v: Omit<LookupInput, 'today'>): Promise<FundLookup | null> {
  const { supabase, householdId } = await loadContext();
  if (!householdId || typeof v?.name !== 'string') return null;
  const t = today();
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : null);
  return lookupFund(dbLookupIo(supabase as unknown as SupabaseClient), {
    name: v.name.slice(0, 120),
    plan: v.plan === 'direct' || v.plan === 'regular' ? v.plan : 'unknown',
    code: typeof v.code === 'string' && /^\d{3,8}$/.test(v.code) ? v.code : undefined,
    startedOn: typeof v.startedOn === 'string' && ISO.test(v.startedOn) ? v.startedOn : undefined,
    sipMonthly: num(v.sipMonthly),
    units: num(v.units),
    today: t,
  });
}

/**
 * The official price a transaction on a day is at. A fund with no scheme yet is matched first when the official list points to exactly
 * one scheme for its name (the same rule as the Match tab: never across Direct / Regular or Growth / IDCW), so entering a transaction
 * on a fund that was never matched still shows its price. The result says when it matched the fund just now.
 */
export async function fundNavOn(assetId: string, date: string): Promise<TxnNav> {
  const none = (note: string): TxnNav => ({
    state: 'unmatched',
    nav: null,
    navDate: null,
    scheme: null,
    matched: null,
    note,
  });
  const { supabase, householdId } = await loadContext();
  if (!householdId) return none('Create your household first.');
  if (!UUID.test(String(assetId)) || !ISO.test(String(date)))
    return none('Choose the fund and the date.');
  const db = supabase as unknown as SupabaseClient;
  const io = dbLookupIo(db);
  const pos = await db
    .from('mf_positions')
    .select('fund_name, amfi_code, plan_type, isin')
    .eq('asset_id', assetId)
    .eq('household_id', householdId)
    .limit(1);
  const row = (
    (pos.data ?? []) as unknown as {
      fund_name: string;
      amfi_code: string | null;
      plan_type: string | null;
      isin: string | null;
    }[]
  )[0];
  if (!row) return none('That fund could not be found.');
  if (row.amfi_code) return txnNav(io, row.amfi_code, date);

  if (!(await io.haveList()))
    return none(
      'The official scheme list is loaded by tonight’s update. Until then, type the price.',
    );
  const pool = await schemesForFund(db as never, {
    name: row.fund_name,
    isins: row.isin ? [row.isin] : [],
  });
  const s = suggestSchemes(
    {
      assetId,
      name: row.fund_name,
      isins: row.isin ? [{ isin: row.isin, source: 'fund' as const }] : [],
      planType: row.plan_type === 'direct' || row.plan_type === 'regular' ? row.plan_type : null,
    },
    pool,
    { maxChoices: 3 },
  );
  if (!s.recommended)
    return none(
      `This fund is not matched to its official scheme yet, and the name fits more than one (${s.note || 'choose one on the Match tab'}). Type the price, or match the fund first.`,
    );
  const deps: ApproveDeps = { db, household: householdId, fetchJson };
  const out = await approveMatch(deps, assetId, s.recommended.scheme.code);
  if (!out.ok) return none(out.message);
  revalidatePath('/investments');
  revalidatePath(`/asset/${assetId}`);
  revalidatePath('/', 'layout');
  const priced = await txnNav(io, s.recommended.scheme.code, date);
  return { ...priced, matched: priced.scheme ?? s.recommended.scheme.name };
}

/** Matches one fund to its official scheme now (what the Match tab's approve does), when the list points to exactly one. */
export async function matchFundNow(assetId: string): Promise<{ ok: boolean; message: string }> {
  const r = await fundNavOn(assetId, today());
  if (r.matched)
    return { ok: true, message: `Matched to ${r.matched}. Its price now follows the market.` };
  if (r.state === 'ok')
    return { ok: true, message: `Already matched to ${r.scheme ?? 'its scheme'}.` };
  return { ok: false, message: r.note };
}
