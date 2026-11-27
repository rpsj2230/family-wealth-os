'use client';

import { goalTotals, sipFromShare, type GoalShareDraft } from '@/lib/fund-goals';

/**
 * The goals a fund is for, in its edit panel: one row per goal with its share of the fund (a percentage, or a fixed amount in
 * rupees) and, when the fund has a SIP, how much of the SIP goes to that goal each month. "Add a goal" adds a row; a row cleared of
 * everything is left out. A single goal with no share given takes the whole fund.
 */
export function GoalSplit({
  rows,
  goals,
  onChange,
  hasSip,
  sipMonthly = null,
}: {
  rows: GoalShareDraft[];
  goals: { id: string; name: string }[];
  onChange: (rows: GoalShareDraft[]) => void;
  hasSip: boolean;
  /** the fund's SIP a month as typed above: a percentage share fills in the goal's part of it */
  sipMonthly?: number | null;
}) {
  const set = (i: number, patch: Partial<GoalShareDraft>) =>
    onChange(
      rows.map((r, j) => {
        if (j !== i) return r;
        const next = { ...r, ...patch };
        // a goal is a percentage of the fund (its SIP is that share of the SIP, not typed) or rupees (its SIP is typed)
        if (next.method === 'percent') {
          const auto = hasSip ? sipFromShare(sipMonthly, next.value) : null;
          next.sip = auto === null ? '' : String(auto);
        } else if (patch.method === 'amount' && r.method === 'percent') next.sip = '';
        return next;
      }),
    );
  const totals = goalTotals(rows);
  const sipNow = hasSip && sipMonthly && sipMonthly > 0 ? sipMonthly : null;
  const overPct = totals.pct > 100.0001;
  const overSip = sipNow !== null && totals.sip > sipNow + 0.5;
  const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
  const add = () =>
    onChange([
      ...rows,
      { goalId: '', method: 'percent', value: rows.length === 0 ? '100' : '', sip: '' },
    ]);
  const remove = (i: number) => onChange(rows.filter((_, j) => j !== i));
  const taken = new Set(rows.map((r) => r.goalId));
  return (
    <fieldset className="qe-f qe-wide gsp" data-testid="goal-split">
      <legend>Goals</legend>
      {rows.length === 0 ? (
        <p className="small muted">Not set aside for any goal.</p>
      ) : (
        <div className="gsp-rows">
          <div className="gsp-head" aria-hidden="true">
            <span>Goal</span>
            <span>Share of this fund</span>
            <span>{hasSip ? 'SIP ₹ a month' : ''}</span>
            <span />
          </div>
          {rows.map((r, i) => (
            <div className="gsp-row" key={i} data-testid="goal-split-row">
              <select
                aria-label="Goal"
                value={r.goalId}
                onChange={(e) => set(i, { goalId: e.target.value })}
              >
                <option value="">Choose a goal</option>
                {goals.map((g) => (
                  <option key={g.id} value={g.id} disabled={g.id !== r.goalId && taken.has(g.id)}>
                    {g.name}
                  </option>
                ))}
              </select>
              <span className="gsp-share">
                <span className="gsp-mini" aria-hidden="true">
                  Share of this fund
                </span>
                <input
                  aria-label="Share of the fund"
                  value={r.value}
                  onChange={(e) => set(i, { value: e.target.value })}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder={r.method === 'percent' ? '%' : '₹'}
                />
                <select
                  aria-label="Share as"
                  value={r.method}
                  onChange={(e) => set(i, { method: e.target.value as 'percent' | 'amount' })}
                >
                  <option value="percent">%</option>
                  <option value="amount">₹</option>
                </select>
              </span>
              {hasSip && (
                <span className="gsp-sip">
                  <span className="gsp-mini" aria-hidden="true">
                    SIP ₹ a month for this goal
                  </span>
                  {r.method === 'percent' ? (
                    <span
                      className="gsp-auto"
                      data-testid="goal-split-sip-auto"
                      title="This share of the fund's SIP: it follows the SIP when it is raised or lowered"
                    >
                      <span className="sr-only">This goal&apos;s part of the SIP: </span>
                      {r.sip === '' ? '–' : inr(Number(r.sip))}
                      <small>{r.value.trim() === '' ? '' : `${r.value.trim()}% of the SIP`}</small>
                    </span>
                  ) : (
                    <input
                      aria-label="This goal's part of the SIP"
                      value={r.sip}
                      onChange={(e) => set(i, { sip: e.target.value })}
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="₹ a month"
                    />
                  )}
                </span>
              )}
              <button
                type="button"
                className="btn small gsp-remove"
                onClick={() => remove(i)}
                aria-label="Remove this goal"
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      {rows.length > 0 && (totals.pct > 0 || totals.amount > 0 || totals.sip > 0) && (
        <p
          className={`gsp-total small${overPct || overSip ? ' bad' : ''}`}
          data-testid="goal-split-total"
          role={overPct || overSip ? 'alert' : undefined}
        >
          Total: {Number(totals.pct.toFixed(2))}% of the fund
          {totals.amount > 0 ? ` + ${inr(totals.amount)}` : ''}
          {overPct
            ? ' — more than 100%: lower the shares to save'
            : totals.pct > 0 && totals.pct < 100
              ? ` (${Number((100 - totals.pct).toFixed(2))}% not set aside for a goal)`
              : ''}
          {sipNow !== null && totals.sip > 0
            ? ` · SIP ${inr(totals.sip)} of ${inr(sipNow)} a month${overSip ? ' — more than the SIP: lower it to save' : ''}`
            : ''}
        </p>
      )}
      {rows.length < goals.length && (
        <button type="button" className="btn small" onClick={add} data-testid="goal-split-add">
          + Add a goal
        </button>
      )}
      <small className="muted">
        Each goal&apos;s share of this fund, as a percentage or a fixed amount.
        {hasSip
          ? ' A goal is either a percentage or rupees. With a percentage, its SIP is that share of the fund’s SIP and follows it when the SIP is raised or lowered; with rupees, type its SIP a month in rupees.'
          : ''}
      </small>
    </fieldset>
  );
}
