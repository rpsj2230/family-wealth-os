/* eslint-disable no-console */
import { after } from 'next/server';
import { liveAppUrl } from '@fwos/core';
import { runDailyJob } from '@/lib/jobs/daily';
import { runMarketJob } from '@/lib/jobs/market';
import { loadCpuGuard } from '@fwos/data';
import { flushCpu } from '@/lib/cpu-meter';
import { claimJob, jobCaller, jobDb, ranWithin, releaseJob } from '@/lib/jobs/caller';

/**
 * The morning job, run by the site so it never depends on GitHub Actions minutes: first the day's fund prices, exchange rates and
 * valuation, then the summary e-mail (and Telegram, the inactivity alert and the housekeeping before them). Started by the database's
 * scheduler at 3:53 AM Singapore with the key the database made, or by Vercel's scheduler (vercel.json) with CRON_SECRET, as a fallback
 * only: it does nothing when the database's run happened in the last 12 hours.
 *
 * It answers at once (202) and works in the background, one run at a time. Safe to run twice: every send is claimed in the
 * delivery log first, so a second run on the same day sends nothing again. The log carries counts only.
 */
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
// the prices take about 40 seconds and the summary about 90 on a normal day
export const maxDuration = 300;

export async function GET(request: Request) {
  const db = jobDb();
  if (!db) return new Response('Unauthorized', { status: 401 });
  const caller = await jobCaller(request, db);
  if (!caller) return new Response('Unauthorized', { status: 401 });
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  const smtpUser = process.env.SMTP_USER;
  const smtpPass = process.env.SMTP_APP_PASSWORD;
  if (!smtpUser || !smtpPass) {
    console.error('daily job: the site is missing its Gmail settings');
    return Response.json({ ok: false, error: 'missing settings' }, { status: 500 });
  }
  // the server-time guard at its stop level: no background work on the site until the month's total starts again. The database
  // no longer calls then; this answers the host's own scheduler (and anything else) without doing the work. A guard that cannot
  // be read holds nothing back.
  if ((await loadCpuGuard(db))?.stage === 3)
    return Response.json(
      { ok: true, started: false, reason: 'server-time guard' },
      { status: 202 },
    );
  // Vercel's scheduler is the fallback: when the database's morning run has happened, its call does nothing (the prices would be
  // fetched and the day's values worked out again for nothing)
  if (caller === 'vercel' && (await ranWithin(db, 'daily', 12 * 60)))
    return Response.json({ ok: true, started: false, reason: 'ran recently' }, { status: 202 });
  if (!(await claimJob(db, 'daily', 6)))
    return Response.json({ ok: true, started: false, reason: 'already running' }, { status: 202 });
  const origin = new URL(request.url).origin;
  after(async () => {
    const log = (line: string) => console.log(line);
    try {
      // the report date is the date in Singapore, where the family lives
      const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Singapore' }).format(
        new Date(),
      );
      // the newest fund prices first, so "Today's change" uses the latest the fund houses have published; a failure here never
      // stops the summary
      try {
        await runMarketJob(db, new Date().toISOString().slice(0, 10), log);
      } catch (e) {
        log(`::warning::fund prices not refreshed: ${(e as Error).message}`);
      }
      // links go to the custom domain while it is still this site, else to the project's own Vercel address
      const live = await liveAppUrl(process.env.APP_URL ?? origin);
      const r = await runDailyJob({
        db,
        serviceKey,
        smtp: { user: smtpUser, pass: smtpPass },
        appUrl: live.url,
        date,
        log,
      });
      log(
        `daily job (${caller}): ${r.ok ? 'done' : 'finished with a problem'}; ${r.results.map((x) => x.outcome).join(', ') || 'nothing to send'}`,
      );
    } catch (e) {
      console.error(`daily job failed: ${(e as Error).message}`);
    } finally {
      await releaseJob(db, 'daily');
      // the processor time this run used goes onto the month's total at once (the host may retire this process next)
      await flushCpu(db, { force: true });
    }
  });
  return Response.json({ ok: true, started: true }, { status: 202 });
}
