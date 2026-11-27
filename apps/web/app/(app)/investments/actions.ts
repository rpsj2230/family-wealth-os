'use server';

import { revalidatePath } from 'next/cache';
import { goalSipsFrom, sipDaysFrom } from '@fwos/core';
import { syncSipEstimates } from '@fwos/data';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadContext } from '@/lib/data';
import type { GoalShare } from '@/lib/fund-goals';

const uuid = /^[0-9a-f-]{36}$/;

/**
 * Tags a fund with one goal: all of it counts towards that goal. Any earlier split of this fund between goals is replaced, so the
 * Goals page and this page always agree. An empty goal removes the tag.
 */
export async function tagFundGoal(
  assetId: string,
  goalId: string,
): Promise<{ ok: boolean; message: string }> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  if (!uuid.test(assetId) || (goalId !== '' && !uuid.test(goalId)))
    return { ok: false, message: 'Not a valid choice.' };
  const del = await supabase
    .from('goal_allocations')
    .delete()
    .eq('asset_id', assetId)
    .eq('household_id', householdId);
  if (del.error) return { ok: false, message: 'That could not be saved.' };
  await writeGoalSips(assetId, null);
  if (goalId !== '') {
    const ins = await supabase.from('goal_allocations').insert({
      goal_id: goalId,
      asset_id: assetId,
      household_id: householdId,
      method: 'percent',
      value: 100,
    });
    if (ins.error) return { ok: false, message: 'That could not be saved.' };
  }
  revalidatePath('/investments');
  revalidatePath('/goals');
  revalidatePath('/');
  return { ok: true, message: 'Saved' };
}

type Ctx = Awaited<ReturnType<typeof loadContext>>;

/**
 * Sets (or, with null, clears) the day of the month a fund's SIP is debited, kept in Settings (config sipDays): its instalments, the
 * next one shown and the units added for them fall on that day.
 */
export async function saveSipDay(assetId: string, day: number | null): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(assetId)) return false;
  if (day !== null && !(Number.isInteger(day) && day >= 1 && day <= 31)) return false;
  const { supabase, householdId } = await loadContext();
  if (!householdId) return false;
  const r = await supabase.from('household_config').select('config').maybeSingle();
  const prior = ((r.data as { config?: unknown } | null)?.config ?? {}) as Record<string, unknown>;
  const all = sipDaysFrom(prior.sipDays);
  if (day === null) delete all[assetId];
  else all[assetId] = day;
  const { error } = await supabase.from('household_config').upsert({
    household_id: householdId,
    config: { ...prior, sipDays: all },
    updated_at: new Date().toISOString(),
  });
  if (error) return false;
  // the assumed instalments move to the new day straight away
  await syncSipEstimates(supabase as unknown as SupabaseClient, {
    householdId,
    today: new Date(),
  }).catch(() => null);
  revalidatePath('/investments');
  revalidatePath(`/asset/${assetId}`);
  revalidatePath('/');
  return true;
}

/** Sets (or, with null, clears) how the fund's SIP is split between goals, kept in Settings (config goalSips). */
async function writeGoalSips(
  assetId: string,
  split: Record<string, number> | null,
  ctx?: Ctx,
): Promise<boolean> {
  const { supabase, householdId } = ctx ?? (await loadContext());
  if (!householdId) return false;
  const r = await supabase.from('household_config').select('config').maybeSingle();
  const prior = ((r.data as { config?: unknown } | null)?.config ?? {}) as Record<string, unknown>;
  const all = goalSipsFrom(prior.goalSips);
  if (split && Object.keys(split).length) all[assetId] = split;
  else if (all[assetId]) delete all[assetId];
  else if (!split) return true;
  const { error } = await supabase.from('household_config').upsert({
    household_id: householdId,
    config: { ...prior, goalSips: all },
    updated_at: new Date().toISOString(),
  });
  return !error;
}

/**
 * Splits a fund between goals: each goal's share of the fund (a percentage or a fixed amount) and, optionally, how much of its
 * monthly SIP goes to that goal. Replaces whatever split the fund had, so the Goals page and the fund always agree. An empty list
 * takes the fund off every goal.
 */
export async function saveFundGoals(
  assetId: string,
  shares: GoalShare[],
): Promise<{ ok: boolean; message: string }> {
  const ctx = await loadContext();
  const { supabase, householdId } = ctx;
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  if (!uuid.test(assetId) || !Array.isArray(shares) || shares.length > 20)
    return { ok: false, message: 'Not a valid choice.' };
  const goals = new Set<string>();
  let pct = 0;
  for (const s of shares) {
    if (
      !s ||
      !uuid.test(String(s.goalId)) ||
      goals.has(s.goalId) ||
      (s.method !== 'percent' && s.method !== 'amount') ||
      !Number.isFinite(s.value) ||
      s.value <= 0 ||
      (s.method === 'percent' && s.value > 100) ||
      (s.sip !== null && (!Number.isFinite(s.sip) || s.sip < 0 || s.sip > 1e7))
    )
      return { ok: false, message: 'A goal share is not valid.' };
    goals.add(s.goalId);
    if (s.method === 'percent') pct += s.value;
  }
  if (pct > 100.0001) return { ok: false, message: 'The percentages add up to more than 100%.' };
  const sipTotal = shares.reduce((a, s) => a + (s.sip ?? 0), 0);
  if (sipTotal > 0) {
    const pos = await supabase
      .from('mf_positions')
      .select('sip_monthly, sip_stopped')
      .eq('asset_id', assetId)
      .maybeSingle();
    const row = pos.data as { sip_monthly: number | null; sip_stopped: boolean } | null;
    const sip = row && !row.sip_stopped ? Number(row.sip_monthly ?? 0) : 0;
    if (sipTotal > sip + 0.5)
      return { ok: false, message: "The SIP split adds up to more than the fund's SIP." };
  }
  const del = await supabase
    .from('goal_allocations')
    .delete()
    .eq('asset_id', assetId)
    .eq('household_id', householdId);
  if (del.error) return { ok: false, message: 'That could not be saved.' };
  if (shares.length) {
    const ins = await supabase.from('goal_allocations').insert(
      shares.map((s) => ({
        goal_id: s.goalId,
        asset_id: assetId,
        household_id: householdId,
        method: s.method,
        value: s.value,
      })),
    );
    if (ins.error) return { ok: false, message: 'That could not be saved.' };
  }
  const split = Object.fromEntries(
    shares.filter((s) => (s.sip ?? 0) > 0).map((s) => [s.goalId, s.sip as number]),
  );
  if (!(await writeGoalSips(assetId, Object.keys(split).length ? split : null, ctx)))
    return { ok: false, message: 'The goals were saved, but not the SIP split.' };
  revalidatePath('/investments');
  revalidatePath('/goals');
  revalidatePath('/');
  return { ok: true, message: 'Saved' };
}
