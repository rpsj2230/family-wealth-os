import { toCpuGuardState, type CpuGuardState } from '@fwos/core';
import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * The server-time guard's state (migration 20261207000200), read with one small call. Null when it cannot be read (the database
 * update has not been applied yet, or the call failed): the guard then holds nothing back, so a broken guard never stops the app.
 */
export async function loadCpuGuard(db: SupabaseClient): Promise<CpuGuardState | null> {
  try {
    const r = await db.rpc('cpu_guard_state');
    return r.error ? null : toCpuGuardState(r.data);
  } catch {
    return null;
  }
}

/**
 * Whether this process runs on the host whose processor time is counted (Vercel sets VERCEL=1). The same code also runs on GitHub
 * (the jobs while the site is down) and in a Codespace, where the time is not the host's: there nothing is counted and nothing is
 * held back. CPU_GUARD=on switches it on elsewhere, for a test.
 */
export const onMeteredHost = (env: Record<string, string | undefined> = process.env): boolean =>
  env.VERCEL === '1' || env.CPU_GUARD === 'on';
