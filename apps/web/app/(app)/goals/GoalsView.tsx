import Link from '@/components/Link';
import {
  formatInr,
  goalCardFigures,
  goalProgress,
  goalsOverview,
  type BudgetSplit,
  type GoalPriority,
} from '@fwos/core';
import { BudgetPanel } from './BudgetPanel';
import { PageHead } from '@/components/PageHead';
import { Tabs } from '@/components/Tabs';
import { cardLength, orderCardsByLength } from '@/lib/goal-card-order';
import {
  Amt,
  GoalCard,
  KIND_OPTIONS,
  VerdictBadge,
  monthYear,
  pctWords,
  type GoalActions,
  type GoalModel,
  type HoldingChoice,
} from './Parts';
import './goals.css';

export const GOAL_TABS = ['goals', 'free'] as const;
export type GoalTab = (typeof GOAL_TABS)[number];
export const parseGoalTab = (s: string | undefined): GoalTab =>
  (GOAL_TABS as readonly string[]).includes(s ?? '') ? (s as GoalTab) : 'goals';

/** What a holding is worth and how much of it no goal claims yet. */
export interface FreeHolding extends HoldingChoice {
  freeValue: number;
}

/**
 * Goals: a progress card per goal, and the money that no goal has claimed yet. Used by the signed-in page and the public sample
 * (which passes no actions).
 */
export interface SipCheck {
  /** every running SIP a month */
  total: number;
  /** the part that flows to a goal */
  toGoals: number;
  /** the funds with SIP money that serves no goal, and how much a month */
  untagged: { assetId: string; name: string; monthly: number }[];
}

export function GoalsView({
  goals,
  choices,
  tab,
  base,
  error,
  actions,
  addGoal,
  setAllocation,
  title = 'Goals',
  sipCheck,
  budget,
}: {
  goals: GoalModel[];
  choices: FreeHolding[];
  tab: GoalTab;
  base: string;
  error?: string | undefined;
  actions?: GoalActions | undefined;
  addGoal?: ((f: FormData) => Promise<void>) | undefined;
  setAllocation?: ((f: FormData) => Promise<void>) | undefined;
  title?: string;
  /** every running SIP against the part of it that flows to a goal; the funds whose SIP (or part of it) serves no goal */
  sipCheck?: SipCheck | undefined;
  /** the monthly SIP budget split across the goals, with the saved priorities */
  budget?:
    | {
        split: BudgetSplit;
        saved: boolean;
        priorities: Readonly<Record<string, GoalPriority>>;
        save?: ((f: FormData) => Promise<void>) | undefined;
      }
    | undefined;
}) {
  const figs = goals.map((g) => goalCardFigures({ proj: g.proj, allocated: g.allocated }));
  const progress = goals.map((g) =>
    goalProgress({ targetToday: g.targetToday, allocated: g.allocated, proj: g.proj }),
  );
  const all = goalsOverview(progress);
  // the outlook of each goal with a target, graded from its chance as on its card (on track, likely, close call, likely short)
  const graded = { ok: 0, likely: 0, close: 0, short: 0 };
  goals.forEach((g, i) => {
    const pr = progress[i]!;
    if (pr.verdict === 'none' || pr.verdict === 'past') return;
    const key =
      g.verdict && g.verdict.key !== 'none' ? g.verdict.key : pr.verdict === 'hit' ? 'ok' : 'short';
    graded[key] += 1;
  });
  const gradedParts = [
    graded.ok > 0 ? `${graded.ok} on track` : null,
    graded.likely > 0 ? `${graded.likely} likely` : null,
    graded.close > 0 ? `${graded.close} close call${graded.close === 1 ? '' : 's'}` : null,
    graded.short > 0 ? `${graded.short} likely short` : null,
  ].filter((x): x is string => x !== null);
  const topUp = figs.reduce((s, f) => s + f.topUp, 0);
  const earmarked = goals.reduce((s, g) => s + g.allocated, 0);
  const free = choices.reduce((s, c) => s + c.freeValue, 0);
  const freeRows = choices
    .filter((c) => c.freePct > 0 && c.value > 0)
    .sort((a, b) => b.freeValue - a.freeValue);

  return (
    <>
      <PageHead
        title={title}
        subtitle="Each goal’s amount on its date (its target in today’s prices, grown at its cost inflation), how much is collected for it, how much is left, and whether the current pace hits it on time. A holding can serve several goals; its value is counted once."
        pills={[
          { label: `${goals.length} goal${goals.length === 1 ? '' : 's'}`, tone: 'info' },
          ...(graded.ok + graded.likely > 0
            ? [{ label: `${graded.ok + graded.likely} on track or likely`, tone: 'ok' as const }]
            : []),
          ...(graded.close > 0
            ? [
                {
                  label: `${graded.close} close call${graded.close === 1 ? '' : 's'}`,
                  tone: 'warn' as const,
                },
              ]
            : []),
          ...(graded.short > 0
            ? [{ label: `${graded.short} likely short`, tone: 'warn' as const }]
            : []),
          ...(all.unset > 0
            ? [{ label: `${all.unset} need a target`, tone: 'warn' as const }]
            : []),
        ]}
        actions={
          addGoal ? (
            <a className="btn primary" href="#add">
              Add a goal
            </a>
          ) : undefined
        }
      />
      {error && (
        <p className="notice warn" role="alert">
          {error === 'over'
            ? 'That would set aside more than 100% of this holding across goals.'
            : 'Enter a percentage between 1 and 100.'}
        </p>
      )}

      {sipCheck && sipCheck.total - sipCheck.toGoals >= 1 && (
        <p className="notice gl-sipcheck" data-testid="goal-sip-check">
          You invest <b>{formatInr(Math.round(sipCheck.total))}</b> a month in SIPs;{' '}
          <b>{formatInr(Math.round(sipCheck.toGoals))}</b> of it is tagged to goals and counts
          towards them. The other <b>{formatInr(Math.round(sipCheck.total - sipCheck.toGoals))}</b>{' '}
          serves no goal
          {sipCheck.untagged.length > 0 && (
            <>
              {' '}
              (
              {sipCheck.untagged.map((u, i) => (
                <span key={u.assetId}>
                  {i > 0 ? ', ' : ''}
                  <Link href={`/asset/${u.assetId}`}>{u.name}</Link>{' '}
                  {formatInr(Math.round(u.monthly))}
                </span>
              ))}
              )
            </>
          )}
          . Tag it to a goal on the fund’s Edit to count it.
        </p>
      )}

      {budget && (
        <BudgetPanel
          split={budget.split}
          saved={budget.saved}
          priorities={budget.priorities}
          save={budget.save}
        />
      )}

      <section className="kpis gl-kpis" aria-label="All goals together">
        <article className="kpi">
          <div className="kpi-label">All goals</div>
          <div className="kpi-value">
            <Amt v={all.target} />
          </div>
          <div className="kpi-sub muted">needed, each goal on its own date</div>
        </article>
        <article className="kpi">
          <div className="kpi-label">Collected</div>
          <div className="kpi-value">
            <Amt v={all.collected} />
          </div>
          <div className="kpi-sub muted">
            {all.achievedPct === null
              ? 'no goal has a target yet'
              : `${pctWords(all.achievedPct)} achieved`}
          </div>
          {all.achievedPct !== null && (
            <div className="gl-meter now" aria-hidden="true">
              <span style={{ width: `${Math.min(100, all.achievedPct)}%` }} />
            </div>
          )}
        </article>
        <article className="kpi">
          <div className="kpi-label">Left to collect</div>
          <div className="kpi-value">
            <Amt v={all.left} />
          </div>
          <div className="kpi-sub muted">to reach every goal</div>
        </article>
        <article
          className={`kpi ${graded.short + graded.close > 0 ? 'gl-kpi-miss' : gradedParts.length > 0 ? 'gl-kpi-hit' : ''}`}
          data-testid="goal-outlook-kpi"
        >
          <div className="kpi-label">At this pace</div>
          <div className="kpi-value gl-kpi-graded">
            {gradedParts.length > 0 ? gradedParts.join(' · ') : '—'}
          </div>
          <div className="kpi-sub muted">
            {all.miss > 0
              ? `${formatInr(topUp)} more a month brings every goal’s likely outcome up to its full cost`
              : all.hit > 0
                ? 'every goal with a target is hit on time'
                : 'set a target and a date to see this'}
          </div>
        </article>
      </section>
      {earmarked > all.collected + 0.5 || free > 0 ? (
        <p className="muted small gl-note">
          {formatInr(Math.round(free))} is not set aside for any goal yet
          {earmarked > all.collected + 0.5
            ? `; ${formatInr(Math.round(earmarked - all.collected))} set aside is beyond a target or on goals without one`
            : ''}
          .
        </p>
      ) : null}

      <Tabs
        base={base}
        current={tab}
        tabs={[
          { key: 'goals', label: 'Goals', badge: goals.length },
          { key: 'free', label: 'Money not set aside', badge: freeRows.length || null },
        ]}
      />

      {tab === 'goals' && (
        <>
          {goals.length === 0 && (
            <p className="empty">
              No goals yet. Add one below: a name is enough, and you can set a target and a date any
              time.
            </p>
          )}
          {goals.length > 0 && (
            <section className="card gl-overview" aria-labelledby="gl-ov-h">
              <h2 id="gl-ov-h">Every goal at a glance</h2>
              <div className="gl-tablewrap">
                <table className="tbl gl-table">
                  <thead>
                    <tr>
                      <th scope="col">Goal</th>
                      <th scope="col" className="num">
                        Needed
                      </th>
                      <th scope="col" className="num">
                        Collected
                      </th>
                      <th scope="col" className="num">
                        Left
                      </th>
                      <th scope="col">Achieved</th>
                      <th scope="col" className="num">
                        At this pace
                      </th>
                      <th scope="col">Outlook</th>
                      <th scope="col" className="num">
                        To hit: a month
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {goals.map((g, i) => {
                      const pr = progress[i]!;
                      const f = figs[i]!;
                      return (
                        <tr key={g.id}>
                          <th scope="row">
                            <a href={`#goal-${g.id}`}>{g.name}</a>
                            <div className="muted small">
                              {g.targetDate ? `by ${monthYear(g.targetDate)}` : 'no date set'}
                            </div>
                          </th>
                          <td className="num" data-label="Needed">
                            {pr.target === null ? '—' : <Amt v={pr.target} />}
                          </td>
                          <td className="num" data-label="Collected">
                            <Amt v={pr.collected} />
                          </td>
                          <td className="num" data-label="Left">
                            {pr.left === null ? '—' : <Amt v={pr.left} />}
                          </td>
                          <td data-label="Achieved">
                            {pr.achievedPct === null ? (
                              '—'
                            ) : (
                              <span className="gl-mini">
                                <span className="gl-meter now" aria-hidden="true">
                                  <span style={{ width: `${Math.min(100, pr.achievedPct)}%` }} />
                                </span>
                                {pctWords(pr.achievedPct)}
                              </span>
                            )}
                          </td>
                          <td className="num" data-label="At this pace">
                            {pr.projected === null ? (
                              '—'
                            ) : (
                              <>
                                <Amt v={pr.projected} />
                                <div className="muted small">
                                  {pctWords(pr.projectedPct ?? 0)} of the goal
                                </div>
                              </>
                            )}
                          </td>
                          <td data-label="Outlook">
                            <VerdictBadge verdict={g.verdict} fallback={pr.verdict} />
                            {pr.margin !== null && (
                              <div className="muted small">
                                {pr.margin >= 0 ? 'spare ' : 'short '}
                                <Amt v={Math.abs(pr.margin)} />
                              </div>
                            )}
                          </td>
                          <td className="num" data-label="To hit: a month">
                            {pr.verdict === 'miss'
                              ? formatInr(f.topUp)
                              : pr.verdict === 'hit'
                                ? 'None'
                                : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          <div className="gl-grid">
            {orderCardsByLength(
              goals.map((g, i) => ({ g, pr: progress[i]! })),
              ({ g, pr }) => cardLength(pr.verdict, g.funds.length),
            ).map(({ g }) => (
              <GoalCard key={g.id} g={g} choices={choices} actions={actions} />
            ))}
          </div>
          {addGoal && (
            <section className="card" id="add" aria-labelledby="add-h" style={{ marginTop: 14 }}>
              <h2 id="add-h">Add a goal</h2>
              <form action={addGoal} className="form">
                <div className="gl-edit">
                  <label>
                    Name
                    <input
                      name="name"
                      placeholder="For example: Advika overseas education"
                      required
                    />
                  </label>
                  <label>
                    Kind
                    <select name="kind" defaultValue="education">
                      {KIND_OPTIONS.map(([v, l]) => (
                        <option key={v} value={v}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Target in today’s prices, ₹ (optional)
                    <input name="target" inputMode="decimal" placeholder="for example 5000000" />
                  </label>
                  <label>
                    Needed by (optional)
                    <input name="date" type="date" />
                  </label>
                </div>
                <div className="gl-actions">
                  <button className="btn primary">Add goal</button>
                  <span className="muted small">
                    Cost inflation and the return assumed on the money are set for you; change them
                    under Edit.
                  </span>
                </div>
              </form>
            </section>
          )}
        </>
      )}

      {tab === 'free' && (
        <section className="card" aria-labelledby="free-h">
          <h2 id="free-h">Money not set aside for any goal</h2>
          <p className="muted small">
            Funds, deposits, savings and shares, with the part no goal claims yet. Choose a goal and
            a share to set it aside. Retirement is planned on{' '}
            <Link href="/retire">Can I retire now?</Link>.
          </p>
          {freeRows.length === 0 ? (
            <p className="empty">Every holding is fully set aside, or nothing is recorded yet.</p>
          ) : (
            <div role="list">
              {freeRows.map((c) => (
                <div key={c.id} className="gl-free" role="listitem">
                  <div>
                    <Link href={`/asset/${c.id}`}>
                      <b>{c.name}</b>
                    </Link>
                    <div className="muted small">
                      {formatInr(Math.round(c.value))} · {c.freePct}% free (
                      {formatInr(Math.round(c.freeValue))})
                    </div>
                  </div>
                  {setAllocation && goals.length > 0 ? (
                    <form action={setAllocation} className="gl-earmark">
                      <input type="hidden" name="asset" value={c.id} />
                      <label className="sr-only" htmlFor={`fg-${c.id}`}>
                        Goal for {c.name}
                      </label>
                      <select id={`fg-${c.id}`} name="goal" required defaultValue="">
                        <option value="" disabled>
                          Goal…
                        </option>
                        {goals.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name}
                          </option>
                        ))}
                      </select>
                      <label className="sr-only" htmlFor={`fp-${c.id}`}>
                        Percent of {c.name}
                      </label>
                      <input
                        id={`fp-${c.id}`}
                        name="percent"
                        inputMode="decimal"
                        defaultValue={c.freePct}
                        required
                      />
                      <span aria-hidden="true">%</span>
                      <button className="btn compact">Set aside</button>
                    </form>
                  ) : (
                    <span className="muted small">
                      {goals.length === 0 ? 'Add a goal first' : ''}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </>
  );
}
