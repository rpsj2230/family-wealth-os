/* eslint-disable no-console */
import { after } from 'next/server';
import { refreshBankFundSales, repairFunds } from '@fwos/data';
import { runInboxJob } from '@/lib/jobs/inbox';
import { runStatementsJob } from '@/lib/jobs/statements';
import { claimJob, jobCaller, jobDb, releaseJob } from '@/lib/jobs/caller';

/**
 * Reads the bank e-mails, then the fund statements (the two jobs that ran on GitHub): started by the database's scheduler every 4 hours,
 * by "Check bank mail now" and by "Scan now", with the key the database made (or by Vercel's scheduler with CRON_SECRET). It answers at
 * once (202) and reads the mail in the background, so the caller never waits; one run at a time. The statement job does its work only
 * when it is due (Settings: not more often than every N hours) or asked for ("Scan now"). The log carries counts only.
 */
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
// a normal run takes about a minute; a day's backlog a little more
export const maxDuration = 300;

export async function GET(request: Request) {
  const db = jobDb();
  if (!db) return new Response('Unauthorized', { status: 401 });
  const caller = await jobCaller(request, db);
  if (!caller) return new Response('Unauthorized', { status: 401 });
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_APP_PASSWORD;
  if (!user || !pass) {
    console.error('bank mail: the site is missing its Gmail settings');
    return Response.json({ ok: false, error: 'missing settings' }, { status: 500 });
  }
  if (!(await claimJob(db, 'inbox', 6)))
    return Response.json({ ok: true, started: false, reason: 'already running' }, { status: 202 });
  after(async () => {
    try {
      const r = await runInboxJob({
        db,
        gmail: { user, pass },
        log: (line) => console.log(line),
      });
      console.log(
        `bank mail (${caller}): done; ${r.seen} seen, ${r.applied} applied, ${r.errors} errors`,
      );
    } catch (e) {
      console.error(`bank mail: the job failed: ${(e as Error).message}`);
    }
    // the fund statements: on their own, so a failure in one never stops the other
    try {
      await runStatementsJob({ db, gmail: { user, pass }, log: (line) => console.log(line) });
    } catch (e) {
      console.error(`fund statements: the job failed: ${(e as Error).message}`);
    }
    // fund sales estimated from bank credits: set aside once a fund statement has the exact sale (else it counts twice)
    try {
      const hh = await db.from('households').select('id');
      for (const h of hh.data ?? []) {
        // fund lines and counts the statements' own figures prove wrong (units read as the price, a file line a statement
        // repeats, a count the folio balances do not reach)
        const rp = await repairFunds(db, h.id as string, true);
        if (
          rp.plan.swaps.length ||
          rp.plan.duplicates.length ||
          rp.plan.counts.length ||
          rp.plan.invested.length ||
          rp.errors.length
        )
          console.log(
            `fund repair: ${rp.swapped} lines with units and price swapped back, ${rp.duplicatesSetAside} file lines a statement repeats set aside, ${rp.countsSet} unit counts set from the statement balances, ${rp.investedSet} amounts invested cut to the cost of the units still held${rp.errors.length ? `; errors: ${rp.errors.join('; ')}` : ''}`,
          );
        // temporary: the funds still out after the repair, with the lines that look like the cause (no amounts, no names)
        for (const u of rp.plan.unexplained)
          console.log(
            `fund check: ${u.assetId.slice(0, 6)} lines minus count ${u.diff}; lines of that size: ${u.suspects.join('; ') || 'none'}`,
          );
        const fs = await refreshBankFundSales(db, h.id as string);
        if (fs.changed || fs.errors.length)
          console.log(
            `fund sales from bank credits: ${fs.recorded} recorded, ${fs.setAside} set aside, ${fs.undone} undone${fs.errors.length ? `, ${fs.errors.length} errors` : ''}`,
          );
      }
    } catch (e) {
      console.error(`fund sales from bank credits failed: ${(e as Error).message}`);
    } finally {
      await releaseJob(db, 'inbox');
    }
  });
  return Response.json({ ok: true, started: true }, { status: 202 });
}
