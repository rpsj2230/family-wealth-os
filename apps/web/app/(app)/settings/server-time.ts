'use server';

import { revalidatePath } from 'next/cache';
import { parseHostUsed } from '@fwos/core';
import { loadContext } from '@/lib/data';
import type { FormResult } from './actions';

const text = (f: FormData, name: string) => String(f.get(name) ?? '').trim();

/**
 * Saves the server-time guard's numbers (Settings → Connections → Server time): the host's monthly allowance, this site's part of
 * it, the three levels, when the host's cycle starts, and optionally the figure read on the host's own usage page just now. The
 * database checks every number again (set_cpu_guard); any member of the household can change them.
 */
export async function saveServerTime(_p: FormResult | null, f: FormData): Promise<FormResult> {
  const { supabase, householdId, role } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  if (role !== 'admin' && role !== 'member')
    return { ok: false, message: 'Only a member of the household can change these numbers.' };
  const fields: [name: string, key: string, label: string][] = [
    ['allowance', 'allowance_minutes', 'The allowance'],
    ['share', 'share_pct', 'This site’s part'],
    ['alert', 'alert_pct', 'The alert level'],
    ['slow', 'slow_pct', 'The slow level'],
    ['stop', 'stop_pct', 'The stop level'],
    ['cycleDay', 'cycle_day', 'The day the month starts'],
    ['slowGap', 'slow_gap_hours', 'The gap in slow mode'],
    ['flushMin', 'flush_min_ms', 'The smallest amount to report'],
    ['flushMax', 'flush_max_seconds', 'The longest wait before reporting'],
  ];
  const p: Record<string, string | number> = {};
  for (const [name, key, label] of fields) {
    const v = text(f, name).replace(/,/g, '');
    if (v === '') continue;
    if (!/^\d+(\.\d+)?$/.test(v)) return { ok: false, message: `${label}: type a number.` };
    p[key] = Number(v);
  }
  const time = text(f, 'cycleTime');
  if (time !== '') {
    if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(time))
      return { ok: false, message: 'The time the month starts looks like 07:30.' };
    p.cycle_time = time;
  }
  const host = text(f, 'hostUsed');
  if (f.get('forgetHost') === 'on') p.host_used_minutes = '';
  else if (host !== '') {
    const minutes = parseHostUsed(host);
    if (minutes === null)
      return {
        ok: false,
        message:
          'The figure from the host’s page: type it as it is shown there, for example 2h 15m, or in minutes.',
      };
    p.host_used_minutes = minutes;
  }
  if (Object.keys(p).length === 0) return { ok: false, message: 'Nothing to save.' };
  const { error } = await supabase.rpc('set_cpu_guard', { p_household: householdId, p });
  if (error)
    return {
      ok: false,
      message: /levels must rise/.test(error.message)
        ? 'The three levels must rise: alert, then slow, then stop, none above 100%.'
        : /out of range|allowance must/.test(error.message)
          ? 'A number is out of range. Check the allowance, this site’s part (up to 100%), the day (1 to 31) and the waits.'
          : 'That could not be saved. Try again.',
    };
  revalidatePath('/', 'layout');
  return {
    ok: true,
    message:
      host !== '' && f.get('forgetHost') !== 'on'
        ? 'Saved. The host’s figure counts from now, with this site’s use since added to it.'
        : 'Saved. The guard uses these numbers from now.',
  };
}
