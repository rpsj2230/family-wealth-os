/* eslint-disable no-console */
import { timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { liveAppUrl } from '@fwos/core';
import { runDailyJob } from '@/lib/jobs/daily';
import { runMarketJob } from '@/lib/jobs/market';
import { supabaseEnv } from '@/lib/supabase/env';

/**
 * The morning job, run by the site's own scheduler (vercel.json "crons", once a day) so it never depends on GitHub Actions minutes:
 * first the day's fund prices, exchange rates and valuation, then the summary e-mail (and Telegram, the inactivity alert and the
 * housekeeping before them). Only the scheduler can start it: it carries `Authorization: Bearer <CRON_SECRET>`.
 *
 * Safe to run twice: every send is claimed in the delivery log first, so a second run on the same day (this one and the GitHub job,
 * say) sends nothing again. The response and the log carry counts only.
 */
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
// the prices take about 40 seconds and the summary about 90 on a normal day
export const maxDuration = 300;

const sameSecret = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const given = request.headers.get('authorization') ?? '';
  if (!secret || !sameSecret(given, `Bearer ${secret}`))
    return new Response('Unauthorized', { status: 401 });

  const env = supabaseEnv();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const smtpUser = process.env.SMTP_USER;
  const smtpPass = process.env.SMTP_APP_PASSWORD;
  if (!env || !serviceKey || !smtpUser || !smtpPass) {
    console.error('daily job: the site is missing a Supabase or Gmail setting');
    return Response.json({ ok: false, error: 'missing settings' }, { status: 500 });
  }
  const db = createClient(env.url, serviceKey, { auth: { persistSession: false } });
  const lines: string[] = [];
  const log = (line: string) => {
    lines.push(line);
    console.log(line);
  };

  // the report date is the date in Singapore, where the family lives
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Singapore' }).format(new Date());

  // the newest fund prices first, so "Today's change" uses the latest the fund houses have published; a failure here never stops
  // the summary
  let prices = false;
  try {
    prices = (await runMarketJob(db, new Date().toISOString().slice(0, 10), log)).ok;
  } catch (e) {
    log(`::warning::fund prices not refreshed: ${(e as Error).message}`);
  }

  // links go to the custom domain while it is still this site, else to the project's own Vercel address
  const live = await liveAppUrl(process.env.APP_URL ?? new URL(request.url).origin);
  try {
    const r = await runDailyJob({
      db,
      serviceKey,
      smtp: { user: smtpUser, pass: smtpPass },
      appUrl: live.url,
      date,
      log,
    });
    return Response.json(
      { ok: r.ok, date, prices, sent: r.results.map((x) => x.outcome) },
      { status: r.ok ? 200 : 500 },
    );
  } catch (e) {
    console.error(`daily job failed: ${(e as Error).message}`);
    return Response.json(
      { ok: false, date, prices, error: 'the summary step failed' },
      { status: 500 },
    );
  }
}
