'use client';

/**
 * What-if sliders on a goal: the SIP a month, its yearly raise, the return a year, the target in today's money and the date. Each
 * move works the goal out again in the browser with the same arithmetic as the card (core planChance: the glide into safer funds,
 * tax on the date and the chance from the funds' own swing), so the figures here and on the card agree at the starting point.
 * A new target or date can be saved to the goal; the SIP is changed on each fund's own Edit.
 */
import { useMemo, useState } from 'react';
import { formatInr, formatInrCompact, planChance, type GoalPlan } from '@fwos/core';

const pct1 = (x: number) => `${(Math.round(x * 1000) / 10).toFixed(1)}%`;
const addYears = (iso: string, years: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + Math.round(years * 12));
  return d.toISOString().slice(0, 10);
};
const monthYear = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

export function WhatIfSliders({
  goalId,
  plan,
  vol,
  spread,
  inflationPct,
  sim,
  save,
}: {
  goalId: string;
  plan: GoalPlan;
  vol: number | null;
  spread: number;
  /** the goal's own inflation as typed ('' = the default), sent back unchanged when the target or date is saved */
  inflationPct: string;
  /** the goal's simulation (its funds' real monthly returns), so the chance here is worked out as on the card */
  sim?: { monthly: number[]; runs: number; seed: number } | null;
  /** absent on the public sample */
  save?: ((f: FormData) => Promise<void>) | undefined;
}) {
  const baseSip = Math.round(plan.monthlyContribution);
  const baseTarget = plan.targetToday ?? 0;
  const [sip, setSip] = useState(baseSip);
  const [stepUp, setStepUp] = useState(Math.round((plan.sipStepUp ?? 0) * 100));
  const [ret, setRet] = useState(Math.round(plan.annualReturn * 1000) / 10);
  const [shift, setShift] = useState(0);
  const [target, setTarget] = useState(baseTarget);

  const base = useMemo(() => planChance(plan, vol, spread, sim), [plan, vol, spread, sim]);
  const date = plan.targetDate ? addYears(plan.targetDate, shift) : null;
  const now = useMemo(
    () =>
      planChance(
        {
          ...plan,
          monthlyContribution: sip,
          sipStepUp: stepUp / 100,
          annualReturn: ret / 100,
          targetToday: target,
          targetDate: date,
        },
        vol,
        spread,
        sim,
      ),
    [plan, vol, spread, sim, sip, stepUp, ret, target, date],
  );
  if (!plan.targetDate || !plan.targetToday) return null;

  const changed =
    sip !== baseSip ||
    stepUp !== Math.round((plan.sipStepUp ?? 0) * 100) ||
    ret !== Math.round(plan.annualReturn * 1000) / 10 ||
    shift !== 0 ||
    target !== baseTarget;
  const reset = () => {
    setSip(baseSip);
    setStepUp(Math.round((plan.sipStepUp ?? 0) * 100));
    setRet(Math.round(plan.annualReturn * 1000) / 10);
    setShift(0);
    setTarget(baseTarget);
  };
  const hits = (now.gap ?? 0) <= 0;
  const sipMax = Math.max(50_000, Math.ceil((baseSip * 3) / 5_000) * 5_000);
  const tMax = Math.max(baseTarget * 2, 100_000);
  const id = (k: string) => `wi-${goalId}-${k}`;

  return (
    <details className="gl-whatif" data-testid="goal-whatif">
      <summary>Try changes: SIP, yearly raise, return, target and date</summary>
      <div className="gl-wi-grid">
        <label htmlFor={id('sip')}>
          <span>SIP a month</span>
          <b>{formatInr(sip)}</b>
        </label>
        <input
          id={id('sip')}
          type="range"
          min={0}
          max={sipMax}
          step={1_000}
          value={sip}
          onChange={(e) => setSip(Number(e.target.value))}
        />
        <label htmlFor={id('step')}>
          <span>Raise the SIP each year by</span>
          <b>{stepUp}%</b>
        </label>
        <input
          id={id('step')}
          type="range"
          min={0}
          max={25}
          step={1}
          value={stepUp}
          onChange={(e) => setStepUp(Number(e.target.value))}
        />
        <label htmlFor={id('ret')}>
          <span>Return a year</span>
          <b>{ret.toFixed(1)}%</b>
        </label>
        <input
          id={id('ret')}
          type="range"
          min={2}
          max={20}
          step={0.5}
          value={ret}
          onChange={(e) => setRet(Number(e.target.value))}
        />
        <label htmlFor={id('target')}>
          <span>Target in today’s money</span>
          <b>{formatInrCompact(target)}</b>
        </label>
        <input
          id={id('target')}
          type="range"
          min={Math.round(baseTarget / 4 / 10_000) * 10_000}
          max={tMax}
          step={Math.max(10_000, Math.round(baseTarget / 100 / 10_000) * 10_000)}
          value={target}
          onChange={(e) => setTarget(Number(e.target.value))}
        />
        <label htmlFor={id('date')}>
          <span>Date</span>
          <b>
            {date ? monthYear(date) : '–'}
            {shift !== 0 ? ` (${shift > 0 ? '+' : ''}${shift} yr)` : ''}
          </b>
        </label>
        <input
          id={id('date')}
          type="range"
          min={-5}
          max={10}
          step={1}
          value={shift}
          onChange={(e) => setShift(Number(e.target.value))}
        />
      </div>
      <div
        className={`gl-wi-out ${hits ? 'ok' : 'bad'}`}
        aria-live="polite"
        data-testid="goal-whatif-result"
      >
        <span className="gl-wi-verdict">{hits ? '✓ Hits the goal' : '✕ Falls short'}</span>
        <span>
          {formatInrCompact(now.projected ?? 0)} of {formatInrCompact(now.futureCost ?? 0)} ·{' '}
          {hits
            ? `${formatInrCompact(-(now.gap ?? 0))} to spare`
            : `short by ${formatInrCompact(now.gap ?? 0)}`}
        </span>
        {now.chance !== null && (
          <span>
            Chance <b>{Math.round(now.chance * 100)}%</b>
            {base.chance !== null && changed && (
              <span className="muted"> (now {Math.round(base.chance * 100)}%)</span>
            )}
          </span>
        )}
        {now.needed !== null && <span className="muted">Needs {pct1(now.needed)} a year</span>}
      </div>
      <div className="gl-wi-actions">
        <button type="button" className="btn ghost" onClick={reset} disabled={!changed}>
          Reset
        </button>
        {save && (shift !== 0 || target !== baseTarget) && date && (
          <form action={save}>
            <input type="hidden" name="id" value={goalId} />
            <input type="hidden" name="target" value={String(target)} />
            <input type="hidden" name="date" value={date} />
            <input type="hidden" name="inflation" value={inflationPct} />
            <button type="submit" className="btn">
              Save this target and date
            </button>
          </form>
        )}
      </div>
      <p className="muted small">
        A trial only: nothing changes until you save. The SIP itself is changed on each fund’s Edit.
      </p>
    </details>
  );
}
