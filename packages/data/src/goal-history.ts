/**
 * The monthly record of each goal's chance and projected share (goal-tools.ts), kept in the household's settings document
 * (config goalHistory). The daily job calls it with the goals as Home shows them; one reading a month per goal, the latest of the
 * month winning. The settings document is read just before it is written, so nothing else in it is touched.
 */
import { goalHistoryFrom, recordGoalHistory, configFromJson } from '@fwos/core';
import type { FdRow } from '@fwos/core';
import type { SupabaseClient } from '@supabase/supabase-js';

export async function saveGoalHistory(
  db: SupabaseClient,
  householdId: string,
  goals: readonly { id: string; chance: number | null; pct: number | null; saved: number }[],
  today: string,
): Promise<{ saved: boolean; goals: number }> {
  const r = await db
    .from('household_config')
    .select('config')
    .eq('household_id', householdId)
    .maybeSingle();
  if (r.error) throw new Error(r.error.message);
  const prior = ((r.data as { config?: unknown } | null)?.config ?? {}) as Record<string, unknown>;
  const keep = configFromJson(prior).goals.historyMonths;
  const { history, changed } = recordGoalHistory(
    goalHistoryFrom(prior.goalHistory),
    goals,
    today,
    keep,
  );
  if (!changed) return { saved: false, goals: goals.length };
  const { error } = await db.from('household_config').upsert({
    household_id: householdId,
    config: { ...prior, goalHistory: history },
    updated_at: new Date().toISOString(),
  });
  if (error) throw new Error(error.message);
  return { saved: true, goals: goals.length };
}

/**
 * What the goal summary may suggest for a goal that is behind (core summariseGoals `spare`): the deposits still running and the
 * funds held, by asset. Their unclaimed value is worked out there from the goals' own allocations.
 */
export function goalSpareOf(
  assets: readonly { id: string; nickname: string; type: string; status: string }[],
  deposits: readonly FdRow[],
): {
  deposits: { assetId: string; label: string; deposit: FdRow }[];
  funds: { assetId: string; label: string }[];
} {
  const live = new Map(
    assets.filter((a) => a.status === 'active').map((a) => [a.id, a] as const),
  );
  return {
    deposits: deposits
      .filter((d) => !d.ended_on && live.get(d.asset_id)?.type === 'fixed_deposit')
      .map((d) => ({ assetId: d.asset_id, label: live.get(d.asset_id)!.nickname, deposit: d })),
    funds: [...live.values()]
      .filter((a) => a.type === 'mutual_fund')
      .map((a) => ({ assetId: a.id, label: a.nickname })),
  };
}
