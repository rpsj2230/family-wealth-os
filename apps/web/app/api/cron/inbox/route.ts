/* eslint-disable no-console */
import { after } from 'next/server';
import { loadCpuGuard, refreshBankFundSales, repairFunds } from '@fwos/data';
import { flushCpu } from '@/lib/cpu-meter';
import { RUN_HOURS_UTC } from '@/lib/gmail-statements';
import { runInboxJob } from '@/lib/jobs/inbox';
import { retryStatementsNow } from '@/lib/jobs/inbox-seen';
import { runStatementsJob } from '@/lib/jobs/statements';
import {
  claimJob,
  jobCaller,
  jobDb,
  ranWithin,
  releaseJob,
  startedByButton,
} from '@/lib/jobs/caller';

/**
 * Reads the bank e-mails, then the fund statements (the two jobs that ran on GitHub): started by the database's scheduler every 4 hours,
 * by "Check bank mail now" and by "Scan now", with the key the database made (or by Vercel's scheduler with CRON_SECRET, as a fallback
 * only: it does nothing when the database's run has just happened). It answers at once (202) and reads the mail in the background, so
 * the caller never waits; one run at a time. The statement job does its work only when it is due (Settings: not more often than every
 * N hours) or asked for ("Scan now"). The fund follow-ups run only after something was taken in, and once a day. The log carries
 * counts only.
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
  // The server-time guard. At its stop level there is no background work on the site until the month's total starts again: the
  // database's timer no longer calls (only "Check bank mail now" does, a person's own press), and the host's own scheduler is
  // refused here. At its slow level the mail is read at most once in the gap set in Settings (the database's timer already waits
  // that long; this holds the host's own scheduler to it too). A guard that cannot be read holds nothing back.
  const guard = await loadCpuGuard(db);
  if (guard?.stage === 3 && caller === 'vercel')
    return Response.json(
      { ok: true, started: false, reason: 'server-time guard' },
      { status: 202 },
    );
  if (
    guard?.stage === 2 &&
    caller === 'vercel' &&
    (await ranWithin(db, 'inbox', guard.slowGapHours * 60 - 30))
  )
    return Response.json({ ok: true, started: false, reason: 'slow mode' }, { status: 202 });
  // Vercel's scheduler is the fallback: the database's scheduler starts this every 4 hours
  if (caller === 'vercel' && (await ranWithin(db, 'inbox', 3 * 60)))
    return Response.json({ ok: true, started: false, reason: 'ran recently' }, { status: 202 });
  if (!(await claimJob(db, 'inbox', 6)))
    return Response.json({ ok: true, started: false, reason: 'already running' }, { status: 202 });
  after(async () => {
    try {
      // Check bank mail now (or Scan now) also tries again the bank statements that were not read; the timer does so once a day,
      // in its first run (inbox-seen.ts), because opening one tries every saved password
      const byHand = caller === 'database' && (await startedByButton(db).catch(() => false));
      const firstOfDay = retryStatementsNow({
        byHand: false,
        now: new Date(),
        firstRunHourUtc: RUN_HOURS_UTC[0],
        nextRunHourUtc: RUN_HOURS_UTC[1],
      });
      // whether this run took anything in that the fund follow-ups below read; a job that fails counts as yes
      let changed = false;
      try {
        const r = await runInboxJob({
          db,
          gmail: { user, pass },
          retryStatements: byHand || firstOfDay,
          log: (line) => console.log(line),
        });
        changed ||= r.changed;
        console.log(
          `bank mail (${caller}${byHand ? ', by hand' : ''}): done; ${r.seen} read, ${r.applied} applied, ${r.errors} errors`,
        );
      } catch (e) {
        changed = true;
        console.error(`bank mail: the job failed: ${(e as Error).message}`);
      }
      // the fund statements: on their own, so a failure in one never stops the other
      try {
        const s = await runStatementsJob({
          db,
          gmail: { user, pass },
          log: (line) => console.log(line),
        });
        changed ||= s.imported > 0;
      } catch (e) {
        changed = true;
        console.error(`fund statements: the job failed: ${(e as Error).message}`);
      }
      // The fund follow-ups read every fund line and bank credit, so they run only when this run took something in. Every fund
      // statement import already runs them itself (packages/data/src/cas.ts) and the morning job refreshes the bank's fund sales;
      // this run's are the safety net, kept once a day and whenever someone asks for a check.
      if (!changed && !firstOfDay && !byHand) {
        console.log('fund follow-ups: nothing new in this run, so nothing to put right.');
        return;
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
          const fs = await refreshBankFundSales(db, h.id as string);
          if (fs.changed || fs.errors.length)
            console.log(
              `fund sales from bank credits: ${fs.recorded} recorded, ${fs.setAside} set aside, ${fs.undone} undone${fs.errors.length ? `, ${fs.errors.length} errors` : ''}`,
            );
        }
      } catch (e) {
        console.error(`fund sales from bank credits failed: ${(e as Error).message}`);
      }
    } finally {
      await releaseJob(db, 'inbox');
      // the processor time this run used goes onto the month's total at once (the host may retire this process next)
      await flushCpu(db, { force: true });
    }
  });
  return Response.json({ ok: true, started: true }, { status: 202 });
}
