'use client';

import { guardWords, hoursMinutes, resetText, type CpuGuardState } from '@fwos/core';
import { Field, SaveRow, Tick, useForm } from './fields';
import { saveServerTime } from './server-time';
// the status pill's colours
import '@/components/datain.css';

const pct = (n: number) => `${Math.floor(n)}%`;
const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

/**
 * Settings → Connections: the server-time guard. The host gives the site a monthly allowance of processor time and pauses the
 * whole site when it is used up; the site counts what it uses and holds its own background work back before that happens. Shows
 * the month's total, the level it stands at and when it starts again, and lets a member change the numbers.
 */
export function ServerTimeCard({
  state,
  canEdit,
}: {
  /** null when the database cannot say (its update is not applied yet) */
  state: CpuGuardState | null;
  /** absent on the public sample */
  canEdit: boolean;
}) {
  const { res, act, pending } = useForm(saveServerTime);
  if (!state)
    return (
      <section className="card" id="server-time" aria-labelledby="server-time-h">
        <div className="sectionhead">
          <h3 id="server-time-h">Server time</h3>
          <span className="statuspill warn">Not counting yet</span>
        </div>
        <p className="muted small">
          The host pauses the whole site when the month’s allowance of processor time is used up.
          This card shows how much is used once the database update that adds the count has been
          applied (it arrives with the next deploy). Until then nothing is held back.
        </p>
      </section>
    );
  const w = guardWords(state);
  const shared = state.sharePct < 100;
  const marks = [state.alertPct, state.slowPct, state.stopPct];
  return (
    <section className="card" id="server-time" aria-labelledby="server-time-h">
      <div className="sectionhead">
        <h3 id="server-time-h">Server time</h3>
        <span className={`statuspill ${w.tone}`} data-testid="server-time-pill">
          {w.pill}
        </span>
      </div>
      <p className="muted small">
        The host pauses the whole site when the month’s allowance of processor time is used up. The
        site counts the time it really uses and holds its own background work back before that can
        happen: a note at {pct(state.alertPct)}, slow mode at {pct(state.slowPct)}, no background
        work from {pct(state.stopPct)}. Pages, sign-in and buttons always keep working.
      </p>
      <div className="barhead">
        <span>
          Used this month: <b>{hoursMinutes(state.ownMs)}</b> of{' '}
          {hoursMinutes(state.ownAllowanceMs)}
          {shared ? ` (this site’s ${pct(state.sharePct)} of the account’s allowance)` : ''}
        </span>
        <span className="barval" data-testid="server-time-pct">
          {pct(state.pct)}
        </span>
      </div>
      <div
        className="bartrack"
        role="meter"
        aria-label="Server time used this month"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(100, Math.floor(state.pct))}
      >
        <div
          className="barfill"
          style={{
            width: `${Math.min(100, Math.max(0, state.pct))}%`,
            background:
              state.stage >= 2
                ? 'var(--bad, #b91c1c)'
                : state.stage === 1
                  ? 'var(--warn-fg, #8a4b00)'
                  : 'var(--ok, #15803d)',
          }}
        />
        {marks.map((m) => (
          <span key={m} className="barmark" style={{ left: `${Math.min(100, m)}%` }} />
        ))}
      </div>
      <p className="small" role="status" data-testid="server-time-line">
        {w.line}
      </p>
      {state.hostPct !== null && state.hostMs !== null && (
        <p className="small muted">
          By the host’s own page: {hoursMinutes(state.hostMs)} of {hoursMinutes(state.allowanceMs)}{' '}
          for the whole account ({pct(state.hostPct)}), from the figure entered on{' '}
          {state.hostAt ? day(state.hostAt) : 'an earlier day'} plus this site’s use since. The
          higher of the two readings decides.
        </p>
      )}
      <p className="small muted">
        This month runs from {day(state.cycleStart)} to {resetText(state.cycleEnd)}; then the total
        starts again and everything resumes by itself.
      </p>
      {canEdit && (
        <details className="disclose">
          <summary>Change the numbers</summary>
          <form action={act} aria-busy={pending}>
            <div className="formgrid">
              <Field
                label="The host’s allowance a month"
                unit="minutes"
                hint="For the whole account. Vercel’s free plan gives 240 minutes (4 hours)."
              >
                <input name="allowance" inputMode="numeric" defaultValue={state.allowanceMinutes} />
              </Field>
              <Field
                label="This site’s part of it"
                unit="%"
                hint="100 when this is the only site on the account. With several sites, give each a part: a site only sees its own use."
              >
                <input name="share" inputMode="decimal" defaultValue={state.sharePct} />
              </Field>
              <Field label="A note and a phone message at" unit="%">
                <input name="alert" inputMode="decimal" defaultValue={state.alertPct} />
              </Field>
              <Field label="Slow mode at" unit="%">
                <input name="slow" inputMode="decimal" defaultValue={state.slowPct} />
              </Field>
              <Field label="No background work from" unit="%">
                <input name="stop" inputMode="decimal" defaultValue={state.stopPct} />
              </Field>
              <Field
                label="In slow mode, read bank e-mails at most every"
                unit="hours"
                hint="Normally every 4 hours."
              >
                <input name="slowGap" inputMode="numeric" defaultValue={state.slowGapHours} />
              </Field>
              <Field
                label="The host’s month starts on day"
                hint="As the host’s usage page shows. A month without that day uses its last day."
              >
                <input name="cycleDay" inputMode="numeric" defaultValue={state.cycleDay} />
              </Field>
              <Field label="at this time" unit="UTC" hint="13:00 in India is 07:30 UTC.">
                <input name="cycleTime" defaultValue={state.cycleTime} placeholder="07:30" />
              </Field>
              <Field
                label="Used so far, as the host’s usage page shows it now"
                hint="Optional. For example 2h 15m. The guard then counts from this figure plus this site’s use since, when that is higher than its own count."
                wide
              >
                <input name="hostUsed" autoComplete="off" placeholder="2h 15m" />
              </Field>
              <Field
                label="Report the time used once this much has gathered"
                unit="ms"
                hint="How often the site adds to the total. Lower is more exact and costs a little more."
              >
                <input name="flushMin" inputMode="numeric" defaultValue={state.flushMinMs} />
              </Field>
              <Field label="or after" unit="seconds">
                <input name="flushMax" inputMode="numeric" defaultValue={state.flushMaxSeconds} />
              </Field>
            </div>
            {state.hostPct !== null && (
              <Tick
                name="forgetHost"
                label="Forget the host’s figure"
                hint="Go back to this site’s own count only."
              />
            )}
            <SaveRow label="Save the numbers" pending={pending} res={res} />
          </form>
        </details>
      )}
      <details className="disclose">
        <summary>What each level does, and its limits</summary>
        <ul className="list small">
          <li>
            <b>{pct(state.alertPct)}:</b> a line in Needs you on Home and one message on Telegram
            (when it is set up). Nothing else changes.
          </li>
          <li>
            <b>{pct(state.slowPct)}, slow mode:</b> the bank e-mails are read at most once every{' '}
            {state.slowGapHours} hours instead of every 4, and AI reading is paused (statements and
            unfamiliar e-mails wait; Check bank mail now still works). This app has no pages that
            refresh by themselves, so there is nothing else to slow.
          </li>
          <li>
            <b>{pct(state.stopPct)}:</b> the database stops waking the site: no bank e-mails, fund
            statements, morning prices or summary from the site by itself (Check bank mail now still
            reads once when you press it). The check runs in the database, so it uses no server
            time. Where the “jobs while the site is down” job on GitHub is set up, it takes this
            work over.
          </li>
          <li>
            The guard makes a pause by the host unlikely, not impossible. The site measures its own
            processor time; the host’s own figure is the truth and can be a little higher. On an
            account shared with other sites, this site sees only its own use: give each site a part
            of the allowance, and enter the figure from the host’s page now and then.
          </li>
          <li>If the guard itself cannot be read, nothing is held back.</li>
        </ul>
      </details>
    </section>
  );
}
