import Link from 'next/link';
import {
  formatInr,
  formatInrCompact,
  goalCardFigures,
  goalProgress,
  type GoalPace,
  type GoalProgress,
  type GoalProjection,
  type GoalScenario,
  type GoalWhatIf,
} from '@fwos/core';
import { ConfirmButton } from '@/components/ConfirmButton';
import './goals.css';

export const KIND_OPTIONS: [string, string][] = [
  ['education', 'Education'],
  ['marriage', 'Marriage'],
  ['retirement', 'Retirement'],
  ['property', 'Property'],
  ['emergency', 'Emergency reserve'],
  ['other', 'Other'],
];
const kindLabel = (k: string) => KIND_OPTIONS.find(([v]) => v === k)?.[1] ?? 'Other';

const niceDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

export interface GoalFund {
  assetId: string;
  name: string;
  /** share of the holding set aside, in percent; null for a fixed amount */
  pct: number | null;
  /** what that share is worth today */
  share: number;
}

export interface GoalModel {
  id: string;
  name: string;
  kind: string;
  targetToday: number | null;
  targetDate: string | null;
  /** the goal's own cost inflation as typed, in percent; '' when the default is used */
  inflationPct: string;
  defaultInflationPct: string;
  yearsLeft: number | null;
  returnPct: string;
  /** the yearly SIP raise assumed (Settings → Goal assumptions), in percent; 0 or absent = SIPs stay level */
  stepUpPct?: number;
  inflation: number;
  allocated: number;
  monthly: number;
  proj: GoalProjection;
  /** when the current pace reaches the goal, and the one amount today that closes its gap */
  pace: GoalPace;
  /** the return and SIP raise it needs, and the value on the date at several returns; null without a target */
  whatIf?: GoalWhatIf | null;
  /** the goal's funds' own yearly return so far, and whether the history is long enough to lean on */
  own?: { rate: number; months: number | null; reliable: boolean } | null;
  funds: GoalFund[];
}

export interface GoalActions {
  update: (f: FormData) => Promise<void>;
  remove: (f: FormData) => Promise<void>;
  removeAllocation: (f: FormData) => Promise<void>;
  setAllocation: (f: FormData) => Promise<void>;
}

export interface HoldingChoice {
  id: string;
  name: string;
  value: number;
  freePct: number;
}

/** 'Aug 2036' */
export const monthYear = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** 29 -> '2 yrs 5 mos'; 1 -> '1 mo' */
export const spanWords = (months: number) => {
  const m = Math.abs(Math.round(months));
  const y = Math.floor(m / 12);
  const r = m % 12;
  const parts = [y ? `${y} yr${y === 1 ? '' : 's'}` : '', r ? `${r} mo${r === 1 ? '' : 's'}` : ''];
  return parts.filter(Boolean).join(' ') || 'under a month';
};

/** A share in whole percent; very large shares read as '999%+'. */
export const pctWords = (v: number) => (v >= 999.5 ? '999%+' : `${Math.round(v)}%`);

/** Money in lakh/crore, with the exact figure on hover. */
export function Amt({ v, className }: { v: number; className?: string }) {
  return (
    <span className={className} title={formatInr(Math.round(v))}>
      {formatInrCompact(Math.round(v))}
    </span>
  );
}

export const VERDICT_LABEL: Record<GoalProgress['verdict'], string> = {
  hit: 'Will hit',
  miss: 'Will miss',
  none: 'No target yet',
  past: 'Date passed',
};

const pctOf = (x: number) => `${(Math.round(x * 1000) / 10).toFixed(1)}%`;

const SCENARIO_LABEL: Record<GoalScenario['kind'], string> = {
  cautious: 'Cautious',
  assumed: 'Expected',
  hopeful: 'Hopeful',
  actual: 'Your funds so far',
  needed: 'Needed to hit',
};

/** The goal's own funds: what they have returned so far and where that return takes the goal. */
function OwnReturn({ g, at }: { g: GoalModel; at: GoalScenario }) {
  const own = g.own!;
  return (
    <p className="gl-own" data-testid="goal-own-return">
      This goal’s funds have returned <b>{pctOf(own.rate)}</b> a year so far
      {own.months !== null && <> ({spanWords(own.months)})</>}
      {!own.reliable && <span className="muted"> — too short to rely on</span>}. At that return it{' '}
      {at.hits ? (
        <span className="gl-ok">
          hits the goal with <Amt v={at.projected - at.projected / at.share} /> to spare
        </span>
      ) : (
        <span className="gl-bad">
          falls short by <Amt v={at.projected / at.share - at.projected} />
        </span>
      )}
      .
    </p>
  );
}

/** What the money comes to on the date at the cautious, expected and hopeful returns, the funds' own and the one needed. */
function ReturnTable({ g, rows }: { g: GoalModel; rows: GoalScenario[] }) {
  return (
    <details className="gl-scen">
      <summary>What-if: the value by {monthYear(g.targetDate as string)} at other returns</summary>
      <div className="tablewrap">
        <table className="tbl gl-scen-tbl" data-testid="goal-scenarios">
          <thead>
            <tr>
              <th scope="col">Return a year</th>
              <th scope="col" className="num">
                Value then
              </th>
              <th scope="col" className="num">
                Of cost
              </th>
              <th scope="col">
                <span className="sr-only">Result</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.kind} className={r.kind === 'assumed' ? 'gl-scen-base' : undefined}>
                <th scope="row">
                  <b>{pctOf(r.rate)}</b>
                  <span className="gl-scen-k muted">{SCENARIO_LABEL[r.kind]}</span>
                </th>
                <td className="num">
                  <Amt v={r.projected} />
                </td>
                <td className="num">{pctWords(r.share * 100)}</td>
                <td className={r.hits ? 'gl-ok' : 'gl-bad'}>{r.hits ? '✓ Hits' : '✕ Short'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

/** The words for where the pace takes a goal: hit or miss, by how much, and when it is reached. */
function PaceBox({ g, pr }: { g: GoalModel; pr: GoalProgress }) {
  const f = goalCardFigures({ proj: g.proj, allocated: g.allocated });
  if (pr.verdict === 'none' || pr.verdict === 'past')
    return (
      <section className="gl-pace none" aria-label={`${g.name}: at this pace`}>
        <p className="gl-verdict">{f.headline}</p>
      </section>
    );
  const hit = pr.verdict === 'hit';
  const late = g.pace.monthsLate;
  return (
    <section className={`gl-pace ${pr.verdict}`} aria-label={`${g.name}: at this pace`}>
      <div className="gl-pace-top">
        <span className="gl-pace-h">At this pace, by {monthYear(g.targetDate as string)}</span>
        <span className="gl-pace-pct">{pctWords(pr.projectedPct ?? 0)} of the cost then</span>
      </div>
      <p className="gl-pace-big">
        <Amt v={pr.projected ?? 0} /> <span className="muted">of</span> <Amt v={pr.costThen ?? 0} />{' '}
        <span className="muted small">needed then</span>
      </p>
      <div
        className="gl-meter pace"
        role="img"
        aria-label={`At this pace ${pctWords(pr.projectedPct ?? 0)} of the cost on the target date`}
      >
        <span style={{ width: `${Math.min(100, pr.projectedPct ?? 0)}%` }} />
      </div>
      <p className="gl-verdict">
        <span aria-hidden="true">{hit ? '✓ ' : '✕ '}</span>
        {hit ? (
          <>
            <b>Hits the goal</b> with <Amt v={pr.margin ?? 0} /> to spare.
          </>
        ) : (
          <>
            <b>
              Falls short by <Amt v={-(pr.margin ?? 0)} />
            </b>
            .
          </>
        )}{' '}
        {g.pace.reachOn === null
          ? 'At this pace it is not reached within 50 years.'
          : late !== null && late <= 0
            ? `Reached around ${monthYear(g.pace.reachOn)}${late < 0 ? `, ${spanWords(late)} early` : ''}.`
            : `At this pace it is reached in ${monthYear(g.pace.reachOn)}, ${spanWords(late ?? 0)} late.`}
      </p>
      {!hit && (
        <div className="gl-fix" data-testid="goal-fix">
          <span className="gl-fix-h">To hit it on time, any one of</span>
          <ul className="gl-fix-list">
            <li>
              <b>{formatInr(f.topUp)}</b> more each month
            </li>
            {g.whatIf?.neededStepUp !== null && g.whatIf?.neededStepUp !== undefined && (
              <li>
                raise the SIP by <b>{pctOf(g.whatIf.neededStepUp)}</b> every year
              </li>
            )}
            <li>
              <b>
                <Amt v={g.pace.lumpToday ?? 0} />
              </b>{' '}
              set aside once, today
            </li>
            <li>
              {g.whatIf?.neededReturn !== null && g.whatIf?.neededReturn !== undefined ? (
                <>
                  a return of <b>{pctOf(g.whatIf.neededReturn)}</b> a year instead of {g.returnPct}%
                </>
              ) : (
                'no realistic return reaches it with this SIP'
              )}
            </li>
          </ul>
        </div>
      )}
      {g.own && g.whatIf?.atActual && <OwnReturn g={g} at={g.whatIf.atActual} />}
      {g.whatIf && g.whatIf.scenarios.length > 0 && <ReturnTable g={g} rows={g.whatIf.scenarios} />}
      <p className="gl-assume">
        Pace: <Amt v={g.allocated} /> set aside now
        {g.monthly > 0 ? (
          <>
            {' '}
            + {formatInr(Math.round(g.monthly))} a month (SIP share
            {g.stepUpPct ? `, raised ${g.stepUpPct}% each year` : ', kept level'})
          </>
        ) : (
          ' and nothing added each month'
        )}
        , growing at {g.returnPct}% a year (assumed). The cost grows at{' '}
        {(g.inflation * 100).toFixed(1)}% a year, so <Amt v={g.targetToday ?? 0} /> today is{' '}
        <Amt v={pr.costThen ?? 0} /> by then.{' '}
        <Link href="/settings?tab=rules#goal-assumptions">Change the assumptions</Link>
      </p>
    </section>
  );
}

/** One goal: the target, what is collected, what is left, and whether the current pace hits it. */
export function GoalCard({
  g,
  choices,
  actions,
}: {
  g: GoalModel;
  choices: HoldingChoice[];
  /** absent on the public sample */
  actions?: GoalActions | undefined;
}) {
  const pr = goalProgress({ targetToday: g.targetToday, allocated: g.allocated, proj: g.proj });
  return (
    <article
      id={`goal-${g.id}`}
      className={`gl-card v-${pr.verdict}`}
      aria-labelledby={`g-${g.id}`}
    >
      <div className="gl-head">
        <div className="gl-title">
          <h2 id={`g-${g.id}`}>{g.name}</h2>
          <div className="gl-meta">
            <span className="chip tiny">{kindLabel(g.kind)}</span>
            {g.targetDate ? (
              <span>
                needed by {niceDate(g.targetDate)}
                {g.yearsLeft !== null && g.yearsLeft > 0
                  ? ` · ${spanWords(g.yearsLeft * 12)} left`
                  : ''}
              </span>
            ) : (
              <span>no date set</span>
            )}
          </div>
        </div>
        <span className={`gl-badge ${pr.verdict}`}>{VERDICT_LABEL[pr.verdict]}</span>
      </div>

      <dl className="gl-figs">
        <div>
          <dt>Goal</dt>
          <dd>{pr.target === null ? '—' : <Amt v={pr.target} />}</dd>
          <span>
            {pr.target === null
              ? 'no target set'
              : pr.targetIsThen && g.targetDate
                ? `needed by ${monthYear(g.targetDate)}`
                : g.targetDate
                  ? 'the date has passed'
                  : 'no date set'}
          </span>
        </div>
        <div>
          <dt>Collected</dt>
          <dd>
            <Amt v={pr.collected} />
          </dd>
          <span>
            from {g.funds.length} holding{g.funds.length === 1 ? '' : 's'}
          </span>
        </div>
        <div>
          <dt>Left</dt>
          <dd>{pr.left === null ? '—' : <Amt v={pr.left} />}</dd>
          <span>still to collect</span>
        </div>
        <div className="pct">
          <dt>Achieved</dt>
          <dd>{pr.achievedPct === null ? '—' : pctWords(pr.achievedPct)}</dd>
          <span>of the goal</span>
        </div>
      </dl>
      {pr.achievedPct !== null && (
        <div
          className="gl-meter now"
          role="img"
          aria-label={`${pctWords(pr.achievedPct)} of the goal collected`}
        >
          <span style={{ width: `${Math.min(100, pr.achievedPct)}%` }} />
        </div>
      )}

      <PaceBox g={g} pr={pr} />

      <div>
        <p className="gl-sub">Where the collected money sits</p>
        {g.funds.length === 0 ? (
          <p className="muted small" style={{ margin: 0 }}>
            Nothing is set aside yet. Set aside a holding below, or from the “Money not set aside”
            tab.
          </p>
        ) : (
          <ul className="gl-funds">
            {g.funds.map((x) => (
              <li key={x.assetId}>
                <span className="nm">
                  <Link href={`/asset/${x.assetId}`}>{x.name}</Link>{' '}
                  <span className="muted small">
                    {x.pct !== null ? `${x.pct}% of it` : 'fixed amount'} ·{' '}
                    {formatInr(Math.round(x.share))}
                  </span>
                </span>
                {actions && (
                  <form action={actions.removeAllocation}>
                    <input type="hidden" name="goal" value={g.id} />
                    <input type="hidden" name="asset" value={x.assetId} />
                    <button
                      className="btn compact ghost"
                      aria-label={`Stop using ${x.name} for ${g.name}`}
                    >
                      Remove
                    </button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {actions && (
        <>
          <form action={actions.setAllocation} className="gl-actions gl-earmark">
            <input type="hidden" name="goal" value={g.id} />
            <label className="sr-only" htmlFor={`h-${g.id}`}>
              Holding to set aside for {g.name}
            </label>
            <select
              id={`h-${g.id}`}
              name="asset"
              required
              defaultValue=""
              style={{ flex: '1 1 200px' }}
            >
              <option value="" disabled>
                Set aside a holding…
              </option>
              {choices
                .filter((c) => c.freePct > 0)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.freePct}% free)
                  </option>
                ))}
            </select>
            <label className="sr-only" htmlFor={`pc-${g.id}`}>
              Percent of the holding
            </label>
            <input
              id={`pc-${g.id}`}
              name="percent"
              inputMode="decimal"
              placeholder="% of it"
              required
              style={{ width: 92 }}
            />
            <button className="btn compact">Set aside</button>
          </form>
          <details className="disclose" style={{ marginTop: 0 }}>
            <summary>Edit this goal</summary>
            <form action={actions.update} className="form" style={{ paddingTop: 10 }}>
              <input type="hidden" name="id" value={g.id} />
              <div className="gl-edit">
                <label>
                  Name
                  <input name="name" defaultValue={g.name} required />
                </label>
                <label>
                  Kind
                  <select name="kind" defaultValue={g.kind}>
                    {KIND_OPTIONS.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Target in today’s prices (₹)
                  <input
                    name="target"
                    inputMode="decimal"
                    defaultValue={g.targetToday ? String(g.targetToday) : ''}
                  />
                </label>
                <label>
                  Needed by
                  <input name="date" type="date" defaultValue={g.targetDate ?? ''} />
                </label>
                <label>
                  Cost inflation % a year
                  <input
                    name="inflation"
                    inputMode="decimal"
                    defaultValue={g.inflationPct}
                    placeholder={`${g.defaultInflationPct} (default)`}
                  />
                </label>
              </div>
              <div className="gl-actions">
                <button className="btn compact primary">Save changes</button>
              </div>
            </form>
            <form action={actions.remove} style={{ paddingTop: 8 }}>
              <input type="hidden" name="id" value={g.id} />
              <ConfirmButton
                message={`Delete the goal "${g.name}"? Holdings are not touched.`}
                label={`Delete the goal ${g.name}`}
              >
                Delete this goal
              </ConfirmButton>
              <span className="muted small"> Holdings are not touched.</span>
            </form>
          </details>
        </>
      )}
    </article>
  );
}
