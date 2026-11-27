import { formatInr, type BudgetSplit, type GoalPriority } from '@fwos/core';
import { Amt, monthYear } from './Parts';

const PRIORITY_LABEL: Record<GoalPriority, string> = {
  essential: 'Essential',
  important: 'Important',
  nice: 'Nice to have',
};

/**
 * A monthly SIP budget split across the goals: essential first, then important, then nice to have, nearest date first within each;
 * each gets the SIP that puts it on track, or what is left (core splitBudget, worked out as each card is). The budget and the
 * priorities are saved to Settings; until a budget is saved, today's SIPs are the budget.
 */
export function BudgetPanel({
  split,
  saved,
  priorities,
  save,
}: {
  split: BudgetSplit;
  /** a budget has been saved; false = today's SIPs are used */
  saved: boolean;
  priorities: Readonly<Record<string, GoalPriority>>;
  /** absent on the public sample */
  save?: ((f: FormData) => Promise<void>) | undefined;
}) {
  if (split.rows.length === 0) return null;
  const body = (
    <>
      <p className="gl-budget-sum">
        Putting every goal on track takes <b>{formatInr(split.needAll)}</b> a month.{' '}
        {split.short > 0 ? (
          <>
            {saved ? 'Your budget' : 'Your SIPs today'} of <b>{formatInr(split.budget)}</b> fall
            short by <b className="gl-bad">{formatInr(split.short)}</b>: the goals lower down get
            what is left.
          </>
        ) : (
          <>
            {saved ? 'Your budget' : 'Your SIPs today'} of <b>{formatInr(split.budget)}</b> cover
            it, with <b className="gl-ok">{formatInr(split.spare)}</b> to spare.
          </>
        )}
      </p>
      <label className="gl-budget-in">
        Monthly SIP budget for all goals (₹)
        <input
          name="budget"
          inputMode="numeric"
          defaultValue={String(Math.round(split.budget))}
          disabled={!save}
        />
      </label>
      <div className="tablewrap">
        <table className="tbl gl-budget-tbl" data-testid="goal-budget-table">
          <thead>
            <tr>
              <th scope="col">Goal and priority</th>
              <th scope="col" className="num">
                Needs
              </th>
              <th scope="col" className="num">
                Gets
              </th>
              <th scope="col">Then</th>
            </tr>
          </thead>
          <tbody>
            {split.rows.map((r) => {
              const hits = (r.result.gap ?? 0) <= 0;
              return (
                <tr key={r.id}>
                  <th scope="row">
                    {r.name}
                    <span className="gl-scen-k muted">
                      {r.date ? `${monthYear(r.date)} · ` : ''}SIP now {formatInr(r.now)}
                    </span>
                    <select
                      name={`priority-${r.id}`}
                      defaultValue={priorities[r.id] ?? 'important'}
                      aria-label={`Priority of ${r.name}`}
                      disabled={!save}
                    >
                      {(Object.keys(PRIORITY_LABEL) as GoalPriority[]).map((p) => (
                        <option key={p} value={p}>
                          {PRIORITY_LABEL[p]}
                        </option>
                      ))}
                    </select>
                  </th>
                  <td className="num">{formatInr(r.need)}</td>
                  <td className="num">
                    <b>{formatInr(r.suggested)}</b>
                  </td>
                  <td className={hits ? 'gl-ok' : 'gl-bad'}>
                    {hits ? (
                      '✓ On track'
                    ) : (
                      <>
                        ✕ Short <Amt v={r.result.gap ?? 0} />
                      </>
                    )}
                    {r.result.chance !== null && (
                      <span className="gl-scen-k muted">
                        {Math.round(r.result.chance * 100)}% chance
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {save && (
        <button type="submit" className="btn">
          Save budget and priorities
        </button>
      )}
      <p className="muted small">
        On track means the likely middle of the outcomes reaches the cost, about an even chance;
        more SIP raises it. A plan for the SIPs, not a change to them: change a fund’s SIP and its
        goal split on the fund’s Edit.
      </p>
    </>
  );
  return (
    <details className="gl-budget card" data-testid="goal-budget">
      <summary>
        <b>Split a monthly SIP budget across the goals</b>{' '}
        <span className="muted small">
          {split.short > 0
            ? `${formatInr(split.short)} a month short of putting every goal on track`
            : 'every goal on track within the budget'}
        </span>
      </summary>
      {save ? <form action={save}>{body}</form> : body}
    </details>
  );
}
