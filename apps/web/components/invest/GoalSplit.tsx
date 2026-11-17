'use client';

import type { GoalShareDraft } from '@/lib/fund-goals';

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
}: {
  rows: GoalShareDraft[];
  goals: { id: string; name: string }[];
  onChange: (rows: GoalShareDraft[]) => void;
  hasSip: boolean;
}) {
  const set = (i: number, patch: Partial<GoalShareDraft>) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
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
                  <input
                    aria-label="This goal's part of the SIP"
                    value={r.sip}
                    onChange={(e) => set(i, { sip: e.target.value })}
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="₹ a month"
                  />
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
      {rows.length < goals.length && (
        <button type="button" className="btn small" onClick={add} data-testid="goal-split-add">
          + Add a goal
        </button>
      )}
      <small className="muted">
        Each goal&apos;s share of this fund, as a percentage or a fixed amount.
        {hasSip
          ? ' The SIP a month says how much of each instalment goes to that goal; left empty, a goal with a percentage gets that share of the SIP.'
          : ''}
      </small>
    </fieldset>
  );
}
