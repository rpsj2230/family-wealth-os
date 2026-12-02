import Link from '@/components/Link';
import type { ReactNode } from 'react';
import {
  formatInr,
  formatInrCompact,
  goalCardFigures,
  goalProgress,
  type GoalPace,
  type GoalProgress,
  type GoalVerdict,
  type GoalProjection,
  type GlideCheck,
  type GoalHistoryChange,
  type GoalHistoryPoint,
  type GoalPlan,
  type MoneyIdea,
  type GoalForecast,
  type GoalPathPoint,
  type SuitNote,
  type GoalScenario,
  type GoalWhatIf,
} from '@fwos/core';
import { ConfirmButton } from '@/components/ConfirmButton';
import { PlotChart } from '@/components/PlotChart';
import { WhatIfSliders } from './WhatIfSliders';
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
  /** how the expected return was built (fund records, own return, market anchor) and how much it swings */
  forecast?: GoalForecast | null;
  /** the chance the money reaches the cost on the date; null when the swing is unknown */
  chance?: number | null;
  /** the chance it reaches at least `nearShare` of the cost on the date (0.9 = nine tenths); null when unknown */
  chanceNear?: number | null;
  nearShare?: number;
  /** the verdict in words from the chance (On track, Likely, Close call, Likely short); null without a target */
  verdict?: GoalVerdict | null;
  /** the goal with its funds that are expected above the flag level held at that level; null when none are (or a ceiling is on) */
  ifAtFlag?: {
    expected: number;
    projected: number | null;
    fundedPct: number | null;
    gap: number | null;
  } | null;
  /** what money outside funds is taken to earn (Settings: the short-horizon market rate) */
  forecastShort?: number;
  /** holdings that do not suit how far away the goal is */
  suitability?: SuitNote[];
  /** growth funds now against the glide's share for the time left; null without a glide */
  glide?: GlideCheck | null;
  /** the money year by year to the date with its likely band, against the cost */
  path?: GoalPathPoint[];
  /** Settings: the years before the date the glide begins (0 = no glide) and the growth share left on the date */
  glideYears?: number;
  glideEndShare?: number;
  /** the plan the projection used, for the what-if sliders; the funds' swing and the scenario spread with it */
  plan?: GoalPlan | null;
  vol?: number | null;
  spread?: number;
  /** the monthly readings (this month's included) and the change since the month before */
  history?: GoalHistoryPoint[];
  trend?: GoalHistoryChange | null;
  /** money no goal has claimed that would help this goal most */
  ideas?: MoneyIdea[];
  /** the chance came from simulated paths on the funds' real returns: how many and over how many months; null = formula */
  sim?: { runs: number; historyMonths: number } | null;
  /** what the simulation ran on, for the sliders */
  simInput?: { monthly: number[]; runs: number; seed: number } | null;
  /** paid over this many years from the date (1 = one sum) */
  payoutYears?: number;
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
  miss: 'Falls short',
  none: 'No target yet',
  past: 'Date passed',
};

const VERDICT_MARK: Record<GoalVerdict['key'], string> = {
  ok: '✓',
  likely: '✓',
  close: '≈',
  short: '✕',
  none: '',
};

/** The goal's verdict as a pill: graded from the chance when there is one, else the projection's hit or miss. */
export function VerdictBadge({
  verdict,
  fallback,
  mark = false,
}: {
  verdict: GoalVerdict | null | undefined;
  fallback: GoalProgress['verdict'];
  mark?: boolean;
}) {
  if (!verdict || verdict.key === 'none' || fallback === 'none' || fallback === 'past')
    return <span className={`gl-badge ${fallback}`}>{VERDICT_LABEL[fallback]}</span>;
  return (
    <span className={`gl-badge v-${verdict.key}`} data-testid="goal-verdict">
      {mark ? `${VERDICT_MARK[verdict.key]} ` : ''}
      {verdict.label}
    </span>
  );
}

const pctOf = (x: number) => `${(Math.round(x * 1000) / 10).toFixed(1)}%`;

const SCENARIO_LABEL: Record<GoalScenario['kind'], string> = {
  cautious: 'Cautious (1 in 10 do worse)',
  assumed: 'Expected',
  hopeful: 'Hopeful (1 in 10 do better)',
  actual: 'Your funds so far',
  needed: 'Needed to hit',
};

/** The chance of hitting, in words a person reads at a glance. */
const chanceWords = (c: number) =>
  c >= 0.9
    ? 'Very likely'
    : c >= 0.65
      ? 'Likely'
      : c >= 0.4
        ? 'Even odds'
        : c >= 0.15
          ? 'Unlikely'
          : 'Very unlikely';

/**
 * The returns behind the verdict on one scale: the likely range (cautious to hopeful, from the funds' own swing), the expected
 * return, the funds' own return so far and the return needed. Right of "needed" hits the goal.
 */
function ReturnScale({ g }: { g: GoalModel }) {
  const w = g.whatIf;
  if (!w) return null;
  const expected = Number(g.returnPct) / 100;
  const cautious = w.scenarios.find((r) => r.kind === 'cautious')?.rate ?? expected;
  const hopeful = w.scenarios.find((r) => r.kind === 'hopeful')?.rate ?? expected;
  const own = g.own?.rate ?? null;
  const needed = w.neededReturn;
  const marks = [
    cautious,
    hopeful,
    expected,
    ...(own !== null ? [own] : []),
    ...(needed !== null ? [needed] : []),
  ];
  const lo = Math.min(0, ...marks);
  const hi = Math.max(...marks) + 0.02;
  const at = (x: number) => Math.max(0, Math.min(100, ((x - lo) / (hi - lo)) * 100));
  const meets = (x: number | null) => x !== null && needed !== null && x >= needed - 0.0005;
  return (
    <div className="gl-ret" data-testid="goal-returns">
      <div className="gl-ret-h">Return a year</div>
      <div
        className="gl-scale"
        role="img"
        aria-label={`Expected ${pctOf(expected)} a year, likely between ${pctOf(cautious)} and ${pctOf(hopeful)}${own !== null ? `; your funds so far ${pctOf(own)}` : ''}; needed ${needed === null ? 'out of reach' : pctOf(needed)}`}
      >
        {needed !== null && (
          <span className="gl-scale-hit" style={{ left: `${at(needed)}%` }} aria-hidden="true" />
        )}
        <span
          className="gl-scale-band"
          style={{ left: `${at(cautious)}%`, width: `${Math.max(1, at(hopeful) - at(cautious))}%` }}
          aria-hidden="true"
        />
        <span className="gl-mark exp" style={{ left: `${at(expected)}%` }} aria-hidden="true" />
        {own !== null && (
          <span className="gl-mark own" style={{ left: `${at(own)}%` }} aria-hidden="true" />
        )}
        {needed !== null && (
          <span className="gl-mark need" style={{ left: `${at(needed)}%` }} aria-hidden="true" />
        )}
      </div>
      <div className="gl-scale-ends muted" aria-hidden="true">
        <span>{pctOf(lo)}</span>
        <span>
          likely {pctOf(cautious)} – {pctOf(hopeful)}
        </span>
        <span>{pctOf(hi)}</span>
      </div>
      <div className="gl-stats">
        <div className="gl-stat">
          <span className="gl-stat-k">
            <span className="gl-dot exp" aria-hidden="true" />
            Expected
          </span>
          <b className={meets(expected) ? 'gl-ok' : undefined}>{pctOf(expected)}</b>
          <span className="gl-stat-n">from the evidence</span>
        </div>
        <div className="gl-stat">
          <span className="gl-stat-k">
            <span className="gl-dot own" aria-hidden="true" />
            Your funds
          </span>
          <b className={own === null ? 'muted' : meets(own) ? 'gl-ok' : undefined}>
            {own === null ? '–' : pctOf(own)}
          </b>
          <span className="gl-stat-n">
            {own === null
              ? 'no return yet'
              : `${g.own!.months !== null ? spanWords(g.own!.months) : 'so far'}${g.own!.reliable ? '' : ', early days'}`}
          </span>
        </div>
        <div className="gl-stat">
          <span className="gl-stat-k">
            <span className="gl-dot need" aria-hidden="true" />
            Needed
          </span>
          <b className={needed === null || needed > expected + 0.0005 ? 'gl-bad' : 'gl-ok'}>
            {needed === null ? 'Out of reach' : pctOf(needed)}
          </b>
          <span className="gl-stat-n">with the SIP as now</span>
        </div>
      </div>
    </div>
  );
}

/** How the expected return was built: the funds' own records, the person's own return and the market anchor, with their weights. */
function ForecastBasis({ g }: { g: GoalModel }) {
  const f = g.forecast;
  if (!f) return null;
  const b = f.basis;
  const fundShare = 1 - b.nonFundShare;
  const parts: { k: string; w: number; text: ReactNode }[] = [];
  if (b.record)
    parts.push({
      k: 'rec',
      w: b.record.weight,
      text: (
        <>
          the funds’ own track record, <b>{pctOf(b.record.rate)}</b> a year over{' '}
          {b.record.years >= 1 ? `${Math.round(b.record.years * 10) / 10} yrs` : 'under a year'} of
          published prices
        </>
      ),
    });
  if (b.own)
    parts.push({
      k: 'own',
      w: b.own.weight,
      text: (
        <>
          your own return so far, <b>{pctOf(b.own.rate)}</b> over {spanWords(b.own.months)}
        </>
      ),
    });
  if (b.anchorWeight > 0)
    parts.push({
      k: 'anc',
      w: b.anchorWeight,
      text: (
        <>
          the long-run market rate, <b>{pctOf(b.anchor)}</b> (Settings)
        </>
      ),
    });
  return (
    <details className="gl-basis" data-testid="goal-basis">
      <summary>How the expected {g.returnPct}% is worked out</summary>
      {parts.length > 0 && fundShare > 0 && (
        <>
          <div className="gl-wbar" aria-hidden="true">
            {parts.map((p) => (
              <span
                key={p.k}
                className={`w-${p.k}`}
                style={{ width: `${(p.w / fundShare) * 100}%` }}
              />
            ))}
          </div>
          <ul className="gl-basis-list">
            {parts.map((p) => (
              <li key={p.k}>
                <span className={`gl-sw w-${p.k}`} aria-hidden="true" />
                <b>{Math.round((p.w / fundShare) * 100)}%</b> {p.text}
              </li>
            ))}
          </ul>
        </>
      )}
      <FundRates g={g} />
      <p className="muted small">
        {b.nonFundShare > 0.005 &&
          `${Math.round(b.nonFundShare * 100)}% of this goal’s money is in deposits or accounts, taken to earn ${pctOf(g.forecastShort ?? 0)} a year. `}
        A longer record counts for more and a short one for little; the market rate carries the
        rest, because a fund’s best years rarely repeat for decades.
        {b.held && ' A fund’s blend went past the ceiling in Settings and was held there.'}
        {!b.capped && ' There is no ceiling: each fund counts at what its evidence says.'}
        {g.sim
          ? ` The chance and the likely range come from ${g.sim.runs.toLocaleString('en-IN')} paths simulated month by month on these funds’ real returns over the last ${g.sim.historyMonths} months (bad months and crashes included), centred on the expected return, with the move into safer funds and the tax on the date.`
          : f.vol !== null &&
            ` The likely range comes from how much these funds have swung (${pctOf(f.vol)} a year) and narrows the longer the money stays invested.`}{' '}
        <Link href="/settings?tab=rules#goal-assumptions">Change how much each counts</Link>
      </p>
    </details>
  );
}

/**
 * Each fund of the goal with its expected return and what it is built from, biggest first. Funds expected above the flag level
 * (Settings) are marked, with what the goal comes to if they make only that much, so a goal that leans on them can be adjusted.
 */
function FundRates({ g }: { g: GoalModel }) {
  const b = g.forecast?.basis;
  if (!b || b.funds.length === 0) return null;
  const names = new Map(g.funds.map((f) => [f.assetId, f.name]));
  const flag = pctOf(b.flagAt);
  const x = g.ifAtFlag;
  return (
    <div className="gl-fundrates" data-testid="goal-fund-rates">
      <div className="tablewrap">
        <table className="tbl gl-fundrates-tbl">
          <thead>
            <tr>
              <th scope="col">Fund</th>
              <th scope="col" className="num">
                Record
              </th>
              <th scope="col" className="num">
                Yours
              </th>
              <th scope="col" className="num">
                Expected
              </th>
            </tr>
          </thead>
          <tbody>
            {b.funds.map((f) => (
              <tr key={f.assetId} className={f.above ? 'gl-above' : undefined}>
                <th scope="row">
                  {names.get(f.assetId) ?? 'A fund'}
                  <span className="gl-scen-k muted">{Math.round(f.share * 100)}% of this goal</span>
                </th>
                <td className="num" data-label="Record">
                  {f.record ? (
                    <>
                      {pctOf(f.record.rate)}
                      <span className="gl-scen-k muted">
                        {Math.round(f.record.years * 10) / 10} yrs
                      </span>
                    </>
                  ) : (
                    '—'
                  )}
                </td>
                <td className="num" data-label="Yours">
                  {f.own && f.own.months >= 12 ? (
                    <>
                      {pctOf(f.own.rate)}
                      <span className="gl-scen-k muted">{spanWords(f.own.months)}</span>
                    </>
                  ) : f.own ? (
                    // under a year a yearly rate is noise (a few weeks' move scaled up); it counts for almost nothing
                    <span className="muted" title={`${pctOf(f.own.rate)} a year if scaled up`}>
                      too early
                      <span className="gl-scen-k">
                        {f.own.months < 1 ? 'under a month' : spanWords(f.own.months)}
                      </span>
                    </span>
                  ) : (
                    '—'
                  )}
                </td>
                <td className="num" data-label="Expected">
                  <b>{pctOf(f.rate)}</b>
                  {f.above && <span className="gl-flag">above {flag}</span>}
                  {f.held && <span className="gl-scen-k muted">held from {pctOf(f.raw)}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {b.aboveShare > 0.005 && (
        <p className="gl-fundrates-note" data-testid="goal-above-flag">
          <b>{Math.round(b.aboveShare * 100)}%</b> of this goal rests on funds expected above {flag}{' '}
          a year.
          {x && x.projected !== null && x.fundedPct !== null && (
            <>
              {' '}
              If they make only {flag}, the goal comes to <Amt v={x.projected} /> (
              {pctWords(x.fundedPct * 100)} of the cost
              {x.gap !== null && x.gap > 0 ? (
                <>
                  , short by <Amt v={x.gap} />
                </>
              ) : null}
              ) at an expected {pctOf(x.expected)}.
            </>
          )}
        </p>
      )}
    </div>
  );
}

/** Behind only: the ways to hit it on time, any one of them, as tiles. */
function WaysToHit({ g, topUp }: { g: GoalModel; topUp: number }) {
  const w = g.whatIf;
  const stepUp = w?.neededStepUp ?? null;
  const ret = w?.neededReturn ?? null;
  const lump = g.pace.lumpToday;
  const tiles = [
    { k: 'sip', big: `+${formatInr(topUp)}`, small: 'more SIP each month' },
    ...(stepUp !== null
      ? [{ k: 'step', big: pctOf(stepUp), small: 'raise the SIP by this every year' }]
      : []),
    ...(lump !== null && lump > 0
      ? [{ k: 'lump', big: formatInrCompact(lump), small: 'set aside once, today' }]
      : []),
    {
      k: 'ret',
      big: ret !== null ? pctOf(ret) : 'Out of reach',
      small:
        ret !== null
          ? `return a year (expected ${g.returnPct}%)`
          : 'no realistic return reaches it with this SIP',
    },
  ];
  return (
    <div className="gl-fix" data-testid="goal-fix">
      <span className="gl-fix-h">To hit it on time, any one of</span>
      <div className="gl-ways">
        {tiles.map((t) => (
          <div key={t.k} className="gl-way">
            <b>{t.big}</b>
            <span>{t.small}</span>
          </div>
        ))}
      </div>
    </div>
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

/** The goal's money year by year to its date: the likely middle with a cautious and a hopeful edge, against the cost rising. */
function GoalChart({ g }: { g: GoalModel }) {
  const path = g.path ?? [];
  if (path.length < 2) return null;
  const banded = path.some((p) => p.high - p.low > 1);
  return (
    <div className="gl-chart" data-testid="goal-chart">
      <PlotChart
        unit="inr"
        caption={`${g.name}: the money year by year to ${monthYear(g.targetDate as string)} against the cost then`}
        series={[
          {
            key: 'cost',
            name: 'Cost then',
            colour: 'var(--viz-2)',
            dashed: true,
            points: path.map((p) => ({ date: p.date, value: p.cost })),
          },
          ...(banded
            ? [
                {
                  key: 'hopeful',
                  name: 'Hopeful (1 in 10 better)',
                  colour: 'var(--viz-other)',
                  dashed: true,
                  points: path.map((p) => ({ date: p.date, value: p.high })),
                },
              ]
            : []),
          {
            key: 'likely',
            name: 'Your money (likely)',
            colour: 'var(--viz-1)',
            area: true,
            points: path.map((p) => ({ date: p.date, value: p.value })),
          },
          ...(banded
            ? [
                {
                  key: 'cautious',
                  name: 'Cautious (1 in 10 worse)',
                  colour: 'var(--viz-other)',
                  dashed: true,
                  points: path.map((p) => ({ date: p.date, value: p.low })),
                },
              ]
            : []),
        ]}
        note={`${
          (g.proj.taxAtEnd ?? 0) > 0.5
            ? 'Before tax until the date; the last point, on the date, is after tax, as in the figures above. '
            : 'The last point is the goal’s date, with the same figures as above. '
        }${
          g.sim
            ? `The band is the middle 80% of ${g.sim.runs.toLocaleString('en-IN')} paths simulated on these funds’ real returns.`
            : 'The band comes from how much these funds have swung.'
        }`}
      />
    </div>
  );
}

/** What the projection allows for: the move into safer funds as the date nears, and the tax and exit load on the date. */
function PlanNotes({ g }: { g: GoalModel }) {
  const tax = g.proj.taxAtEnd ?? 0;
  const gl = g.glide;
  const notes: ReactNode[] = [];
  if (g.payoutYears && g.payoutYears > 1)
    notes.push(
      <li key="payout">
        Paid over <b>{g.payoutYears} years</b> from {monthYear(g.targetDate as string)}: the amount
        needed then is what pays each year’s share as it falls due, the rest still earning.
      </li>,
    );
  if (tax > 0.5)
    notes.push(
      <li key="tax">
        <b>
          <Amt v={tax} />
        </b>{' '}
        of tax and exit load comes off on the date: long-term gains tax with cess above the yearly
        exemption, and the exit load on the last year’s instalments. The amounts above are after it.
      </li>,
    );
  if (gl && g.glideYears && g.glideYears > 0)
    notes.push(
      <li key="glide">
        {gl.startsOn && gl.startsOn > (g.path?.[0]?.date ?? '') ? (
          <>
            From <b>{monthYear(gl.startsOn)}</b> the money moves step by step into safer funds, down
            to {Math.round((g.glideEndShare ?? 0) * 100)}% in growth funds on the date.
          </>
        ) : (
          <>
            The money is in its last {g.glideYears} years: the plan keeps{' '}
            <b>{Math.round(gl.target * 100)}%</b> in growth funds now, falling to{' '}
            {Math.round((g.glideEndShare ?? 0) * 100)}% on the date;{' '}
            {Math.round(gl.growthNow * 100)}% is in growth funds today.
          </>
        )}
        {gl.toMove > 0.5 && (
          <>
            {' '}
            <b className="gl-bad">
              Move about <Amt v={gl.toMove} /> into safer funds
            </b>{' '}
            to stay on the plan.
          </>
        )}
      </li>,
    );
  if (notes.length === 0) return null;
  return (
    <ul className="gl-notes" data-testid="goal-plan-notes">
      {notes}
    </ul>
  );
}

/** The holdings that do not suit how far away the goal is, with what to consider instead. */
function FitNotes({ g }: { g: GoalModel }) {
  const notes = g.suitability ?? [];
  if (notes.length === 0) return null;
  return (
    <div className="gl-fit" data-testid="goal-fit">
      <span className="gl-fix-h">Fund fit for this goal</span>
      <ul>
        {notes.map((n, k) => (
          <li key={`${n.assetId}-${k}`}>
            <span aria-hidden="true">⚠ </span>
            {n.text}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** "▲ 5 points since Oct 2026": how the chance moved since the month before. */
function TrendBadge({ t }: { t: GoalHistoryChange | null | undefined }) {
  if (!t || t.chance === null) return null;
  const pts = Math.round(t.chance * 100);
  const since = new Date(`${t.since}-01T00:00:00Z`).toLocaleDateString('en-GB', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return (
    <span className={`gl-trend ${pts > 0 ? 'up' : pts < 0 ? 'down' : ''}`} data-testid="goal-trend">
      {pts === 0
        ? `unchanged since ${since}`
        : `${pts > 0 ? '▲' : '▼'} ${Math.abs(pts)} pt${Math.abs(pts) === 1 ? '' : 's'} since ${since}`}
    </span>
  );
}

/** The goal's chance and projected share, one reading a month, once there are two. */
function HistoryChart({ g }: { g: GoalModel }) {
  const h = g.history ?? [];
  if (h.length < 2) return null;
  return (
    <details className="gl-scen" data-testid="goal-history">
      <summary>Progress month by month ({h.length} months)</summary>
      <PlotChart
        unit="pct"
        caption={`${g.name}: the chance of hitting it and the projected share of its cost, month by month`}
        series={[
          {
            key: 'chance',
            name: 'Chance of hitting it',
            colour: 'var(--viz-1)',
            points: h
              .filter((p) => p.chance !== null)
              .map((p) => ({ date: `${p.m}-01`, value: p.chance as number })),
          },
          {
            key: 'pct',
            name: 'Projected share of the cost',
            colour: 'var(--viz-3)',
            dashed: true,
            points: h
              .filter((p) => p.pct !== null)
              .map((p) => ({ date: `${p.m}-01`, value: p.pct as number })),
          },
        ]}
      />
    </details>
  );
}

/** Money no goal has claimed that would help this goal: a deposit maturing soon, a fund's free value. */
function IdeasList({ g }: { g: GoalModel }) {
  const ideas = g.ideas ?? [];
  if (ideas.length === 0) return null;
  return (
    <div className="gl-ideas" data-testid="goal-ideas">
      <span className="gl-fix-h">Money that could help this goal</span>
      <ul>
        {ideas.map((x) => (
          <li key={x.source.key}>
            <Link href={x.source.href}>{x.source.label}</Link>:{' '}
            <b>
              <Amt v={x.source.amount} />
            </b>{' '}
            put towards it{' '}
            {x.before.chance !== null && x.after.chance !== null ? (
              <>
                lifts its chance from {Math.round(x.before.chance * 100)}% to{' '}
                <b className="gl-ok">{Math.round(x.after.chance * 100)}%</b>
              </>
            ) : (
              <>
                cuts the shortfall to <Amt v={Math.max(0, x.after.gap ?? 0)} />
              </>
            )}
            .
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Where the pace takes a goal: hit or miss and the chance, the returns behind it, what it takes, and the what-if table. */
function PaceBox({
  g,
  pr,
  save,
}: {
  g: GoalModel;
  pr: GoalProgress;
  save?: ((f: FormData) => Promise<void>) | undefined;
}) {
  const f = goalCardFigures({ proj: g.proj, allocated: g.allocated });
  if (pr.verdict === 'none' || pr.verdict === 'past')
    return (
      <section className="gl-pace none" aria-label={`${g.name}: at this pace`}>
        <p className="gl-verdict">{f.headline}</p>
      </section>
    );
  const hit = pr.verdict === 'hit';
  const late = g.pace.monthsLate;
  const chance = g.chance ?? null;
  return (
    <section className={`gl-pace ${pr.verdict}`} aria-label={`${g.name}: at this pace`}>
      <div className="gl-pace-top">
        {g.verdict ? (
          <VerdictBadge verdict={g.verdict} fallback={pr.verdict} mark />
        ) : (
          <span className={`gl-badge ${hit ? 'ok' : 'bad'}`}>
            {hit ? '✓ On track' : '✕ Falls short'}
          </span>
        )}
        {chance !== null && (
          <span className="gl-chance" data-testid="goal-chance">
            <b>{Math.round(chance * 100)}%</b> chance of the full amount on time ·{' '}
            {chanceWords(chance)}
            {g.chanceNear !== null && g.chanceNear !== undefined && (
              <>
                {' '}
                · <b>{Math.round(g.chanceNear * 100)}%</b> of at least{' '}
                {Math.round((g.nearShare ?? 0.9) * 100)}% of it
              </>
            )}
          </span>
        )}
        <TrendBadge t={g.trend} />
      </div>
      <span className="gl-pace-h">At this pace, by {monthYear(g.targetDate as string)}</span>
      <p className="gl-pace-big">
        <Amt v={pr.projected ?? 0} /> <span className="muted">of</span> <Amt v={pr.costThen ?? 0} />{' '}
        <span className="muted small">
          needed · {pctWords(pr.projectedPct ?? 0)}
          {(g.proj.taxAtEnd ?? 0) > 0.5 ? ' · after tax' : ''}
        </span>
      </p>
      <div
        className="gl-meter pace"
        role="img"
        aria-label={`At this pace ${pctWords(pr.projectedPct ?? 0)} of the cost on the target date`}
      >
        <span style={{ width: `${Math.min(100, pr.projectedPct ?? 0)}%` }} />
      </div>
      <p className="gl-verdict">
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
      <GoalChart g={g} />
      <ReturnScale g={g} />
      {!hit && <WaysToHit g={g} topUp={f.topUp} />}
      <IdeasList g={g} />
      <PlanNotes g={g} />
      <FitNotes g={g} />
      {g.plan && (
        <WhatIfSliders
          goalId={g.id}
          plan={g.plan}
          vol={g.vol ?? null}
          spread={g.spread ?? 0.02}
          inflationPct={g.inflationPct}
          sim={g.simInput ?? null}
          save={save}
        />
      )}
      <HistoryChart g={g} />
      <ForecastBasis g={g} />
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
        , growing at the expected {g.returnPct}% a year. The cost grows at{' '}
        {(g.inflation * 100).toFixed(1)}% a year, so <Amt v={g.targetToday ?? 0} /> today is{' '}
        <Amt v={pr.costThen ?? 0} /> by then. A projection, not a promise.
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
        <VerdictBadge verdict={g.verdict} fallback={pr.verdict} />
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

      <PaceBox g={g} pr={pr} save={actions?.update} />

      {g.funds.length === 0 ? (
        <div>
          <p className="gl-sub">Where the collected money sits</p>
          <p className="muted small" style={{ margin: 0 }}>
            Nothing is set aside yet. Set aside a holding below, or from the “Money not set aside”
            tab.
          </p>
        </div>
      ) : (
        // folded away by default; the heading carries the count and the total, a click opens the list
        <details className="gl-where" data-testid="goal-where">
          <summary>
            <span className="gl-sub">Where the collected money sits</span>{' '}
            <span className="muted small">
              {g.funds.length} holding{g.funds.length === 1 ? '' : 's'} ·{' '}
              {formatInr(Math.round(g.funds.reduce((t, x) => t + x.share, 0)))}
            </span>
          </summary>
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
        </details>
      )}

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
                <label>
                  Paid over (years)
                  <input
                    name="payoutYears"
                    inputMode="numeric"
                    defaultValue={g.payoutYears && g.payoutYears > 1 ? String(g.payoutYears) : ''}
                    placeholder="1 (one sum)"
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
