import { timingSafeEqual } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { supabaseEnv } from '../supabase/env';

/**
 * Who may start a site job: Vercel's own scheduler (it sends `Authorization: Bearer <CRON_SECRET>` when that setting exists) or the
 * database's scheduler, with the key the database made for itself (mail_job_timer.site_token, migration 20261110000100). Nobody
 * else: a call without either gets 401 and starts nothing.
 */
export type JobCaller = 'vercel' | 'database';

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** The service-role client, or null when the site lacks the key. */
export function jobDb(): SupabaseClient | null {
  const env = supabaseEnv();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return env && key ? createClient(env.url, key, { auth: { persistSession: false } }) : null;
}

export async function jobCaller(request: Request, db: SupabaseClient): Promise<JobCaller | null> {
  const given = request.headers.get('authorization') ?? '';
  const m = /^Bearer ([^\s]+)$/.exec(given);
  if (!m) return null;
  const token = m[1]!;
  const secret = process.env.CRON_SECRET;
  if (secret && same(token, secret)) return 'vercel';
  // the database's key: 64 hex characters, compared by the database (the site never holds a copy)
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  const r = await db
    .from('mail_job_timer')
    .select('household_id', { count: 'exact', head: true })
    .eq('site_token', token);
  return !r.error && (r.count ?? 0) > 0 ? 'database' : null;
}

/** One run of a job at a time; the lease ends by itself after `minutes` should a run die. */
export async function claimJob(
  db: SupabaseClient,
  kind: 'inbox' | 'daily',
  minutes: number,
): Promise<boolean> {
  const r = await db.rpc('claim_site_job', { p_kind: kind, p_minutes: minutes });
  // before the database update that adds the lease, a run goes ahead (the jobs skip what is already done)
  if (r.error) return /claim_site_job|function/i.test(r.error.message);
  return r.data === true;
}

export async function releaseJob(db: SupabaseClient, kind: 'inbox' | 'daily'): Promise<void> {
  await db.rpc('release_site_job', { p_kind: kind }).then(
    () => undefined,
    () => undefined,
  );
}

/**
 * Whether a run of the job ended within the last `minutes` (its lease is set to the time it ended). Vercel's own scheduler is only a
 * fallback for the database's: when the database's run has just happened, Vercel's call does nothing. On any doubt it says no, so
 * the fallback still runs.
 */
export async function ranWithin(
  db: SupabaseClient,
  kind: 'inbox' | 'daily',
  minutes: number,
  now = Date.now(),
): Promise<boolean> {
  const r = await db.from('site_job_lease').select('until').eq('kind', kind).maybeSingle();
  const until = Date.parse((r.data as { until?: string } | null)?.until ?? '');
  return !r.error && Number.isFinite(until) && until <= now && now - until < minutes * 60_000;
}

/**
 * Whether this bank-mail run was asked for by a person (Check bank mail now, or Scan now), not by the 4-hour timer: the database
 * notes who started the job just before it calls the site (start_mail_job_for, migration 20261110000100).
 */
export async function startedByButton(db: SupabaseClient, now = Date.now()): Promise<boolean> {
  const r = await db
    .from('mail_job_timer')
    .select('last_how, last_started_at')
    .not('last_started_at', 'is', null)
    .order('last_started_at', { ascending: false })
    .limit(1);
  const row = (r.data ?? [])[0] as { last_how: string | null; last_started_at: string } | undefined;
  return (
    !r.error && row?.last_how === 'button' && now - Date.parse(row.last_started_at) < 10 * 60_000
  );
}
