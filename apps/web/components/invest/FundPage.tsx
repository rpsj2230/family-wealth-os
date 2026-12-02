import Link from '@/components/Link';
import type { ReactNode } from 'react';
import {
  SIP_STATUS_WORD,
  TERMS,
  addMonthsIso,
  formatInr,
  formatInrCompact,
  formatPct,
  pointsAhead,
  rebase,
  sipStatus,
  type ExplainSet,
  type FolioHolding,
  type FundTaxPanel,
  type PlanSplit,
  type YearKind,
} from '@fwos/core';
import { Est, LEDGER_EST_TITLE } from '@/components/Est';
import { SipStrip, StatList, type Stat } from '@/components/FundViz';
import { pct, rupees, tone } from '@/components/InvestHeadline';
import { PlotChart, type PlotSeries } from '@/components/PlotChart';
import { Tabs } from '@/components/Tabs';
import { WhyHead } from '@/components/Why';
import {
  Extra,
  Extras,
  HeadlinePanel,
  Pill,
  Tile as HlTile,
  signedPct,
} from '@/components/MoneyHeadline';
import { niceDate, niceMonth } from '@/lib/dates';
import { fundExplain } from '@/lib/explain-fund';
import type { FundDetail, FundReturns } from '@/lib/fund-detail-model';
import type { FundRow } from '@/lib/investments';
import { AddsUp, LedgerChip } from './DataCheck';
import { AddTxnButton, EditFundButton } from './FundEdit';
import { Ledger, type LedgerEntry } from './Ledger';
import { ReplacedLines, type ReplacedRow } from './ReplacedLines';
import { TaxPanel } from './TaxPanel';
import {
  Chips,
  DrawdownCard,
  EstimateNote,
  Extremes,
  Heatmap,
  ReturnsByPeriod,
  RiskCard,
  RollingCard,
  type PeriodRow,
} from './PerfParts';
import './invest.css';

export const FUND_TABS = ['overview', 'returns', 'transactions', 'sip', 'lots', 'records'] as const;
export type FundTab = (typeof FUND_TABS)[number];
export const parseFundTab = (v: string | undefined): FundTab =>
  (FUND_TABS as readonly string[]).includes(v ?? '') ? (v as FundTab) : 'overview';

/** The Returns tab shows the time the holder's money has been in the fund, or the fund's whole price history. */
export type ReturnScope = 'mine' | 'whole';
export const parseReturnScope = (v: string | undefined): ReturnScope =>
  v === 'whole' ? 'whole' : 'mine';

const inr = (n: number) => formatInr(Math.round(n));
const price = (n: number) =>
  `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const units = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 3 });

const planWords: Record<FundRow['plan'], string> = {
  direct: 'Direct plan',
  regular: 'Regular plan',
  unknown: 'Plan not set',
};

/**
 * The read-out lines of the growth chart for one day: the overall return (profit over the money invested) and the XIRR (the same
 * profit as a rate a year, counting how long each rupee was in), yours and the benchmark's on the same money.
 */
function xirrWords(
  x: { yours: number | null; bench: number | null },
  since: string | null,
  date: string,
  value: number | undefined,
  invested: number | undefined,
): string {
  if (x.yours === null) return '';
  const short = since !== null && addMonthsIso(since, 12) > date;
  const overall =
    value !== undefined && invested !== undefined && invested > 0
      ? `Overall ${pct(value / invested - 1, 1)} (${rupees(value - invested)}) · `
      : '';
  return `${overall}XIRR ${pct(x.yours, 1)} a year${x.bench !== null ? ` · benchmark XIRR ${pct(x.bench, 1)}` : ''}${short ? ' (under a year)' : ''}`;
}

/** The holder's own money over each period: the value at the start, money in and out, the current value, the profit and the return. */
/** What each folio of the fund holds, with a total row when there are several. */
function FolioTable({ rows, fundUnits }: { rows: FolioHolding[]; fundUnits: number | null }) {
  const sum = (pick: (r: FolioHolding) => number | null) =>
    rows.every((r) => pick(r) !== null) ? rows.reduce((a, r) => a + (pick(r) ?? 0), 0) : null;
  const units = rows.reduce((a, r) => a + r.units, 0);
  const invested = sum((r) => r.invested);
  const value = sum((r) => r.value);
  const gain = value !== null && invested !== null ? value - invested : null;
  const unitsText = (n: number) =>
    n.toLocaleString('en-IN', { maximumFractionDigits: 3, minimumFractionDigits: 3 });
  const off = fundUnits !== null && Math.abs(fundUnits - units) > 0.0015;
  return (
    <>
      <div className="cmpwrap">
        <table className="tbl lines cmp foliotbl" data-testid="folio-table">
          <caption className="sr-only">What each folio of this fund holds</caption>
          <thead>
            <tr>
              <th scope="col">Folio</th>
              <th scope="col" className="num">
                Units
              </th>
              <th scope="col" className="num">
                {TERMS.invested.label}
              </th>
              <th scope="col" className="num">
                {TERMS.currentValue.label}
              </th>
              <th scope="col" className="num">
                Profit
              </th>
              <th scope="col">Transactions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.folio ?? `x${i}`}>
                <th scope="row">
                  {r.folio ? `…${r.folio}` : r.estimated ? 'Not on a statement yet' : 'No folio'}
                  <span className="fl-s">
                    {r.folio === null
                      ? r.estimated
                        ? 'assumed SIP instalments'
                        : 'typed in'
                      : r.units <= 0.0005
                        ? 'all sold'
                        : rows.length > 1
                          ? `${formatPct(units > 0 ? r.units / units : 0, 0)} of the units`
                          : ''}
                  </span>
                </th>
                <td className="num" data-label="Units">
                  {unitsText(r.units)}
                </td>
                <td className="num" data-label={TERMS.invested.label}>
                  {r.invested === null ? '–' : formatInr(r.invested)}
                </td>
                <td className="num" data-label={TERMS.currentValue.label}>
                  {r.value === null ? '–' : formatInr(r.value)}
                </td>
                <td className={`num ${tone(r.gain)}`} data-label="Profit">
                  {r.gain === null ? '–' : rupees(r.gain)}
                </td>
                <td data-label="Transactions">
                  {r.lines} transaction{r.lines === 1 ? '' : 's'} · {niceDate(r.firstOn)}
                  {r.lastOn !== r.firstOn ? ` to ${niceDate(r.lastOn)}` : ''}
                </td>
              </tr>
            ))}
          </tbody>
          {rows.length > 1 && (
            <tfoot>
              <tr className="sum">
                <th scope="row">All folios</th>
                <td className="num" data-label="Units">
                  {unitsText(units)}
                </td>
                <td className="num" data-label={TERMS.invested.label}>
                  {invested === null ? '–' : formatInr(invested)}
                </td>
                <td className="num" data-label={TERMS.currentValue.label}>
                  {value === null ? '–' : formatInr(value)}
                </td>
                <td className={`num ${tone(gain)}`} data-label="Profit">
                  {gain === null ? '–' : rupees(gain)}
                </td>
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <p className="small muted">
        Each folio&apos;s units are its own running balance on the fund statement (or its
        transactions); invested is the cost of the units still held in it, oldest sold first; value
        is at the latest price.
        {off
          ? ` The folios add up to ${unitsText(units)} units; the fund's unit count on file is ${unitsText(fundUnits!)} (see the data check).`
          : ''}
      </p>
    </>
  );
}

function OwnPeriods({ rows }: { rows: FundReturns['own'] }) {
  return (
    <div className="cmpwrap">
      <table className="tbl lines cmp ownperiods">
        <caption className="sr-only">Your money in this fund over each period</caption>
        <thead>
          <tr>
            <th scope="col">Period</th>
            <th scope="col" className="num">
              Value at the start
            </th>
            <th scope="col" className="num">
              {TERMS.added.label}
            </th>
            <th scope="col" className="num">
              {TERMS.withdrawn.label}
            </th>
            <th scope="col" className="num">
              {TERMS.currentValue.label}
            </th>
            <th scope="col" className="num">
              Profit
            </th>
            <th scope="col" className="num">
              Your return
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.def.key}>
              <th scope="row">
                {r.sinceFirst ? 'Since you started' : r.def.label}
                <span className="fl-s">from {niceDate(r.from)}</span>
              </th>
              <td className="num" data-label="Value at the start">
                {r.sinceFirst ? '–' : inr(r.startValue)}
              </td>
              <td className="num" data-label={TERMS.added.label}>
                {r.putIn > 0 ? inr(r.putIn) : '–'}
              </td>
              <td className="num" data-label={TERMS.withdrawn.label}>
                {r.takenOut > 0 ? inr(r.takenOut) : '–'}
              </td>
              <td className="num" data-label={TERMS.currentValue.label}>
                {inr(r.endValue)}
              </td>
              <td className={`num ${tone(r.gain)}`} data-label="Profit">
                {rupees(r.gain)}
              </td>
              <td className={`num ${tone(r.ret)}`} data-label="Your return">
                {r.ret === null ? '–' : pct(r.ret, 1)}
                <span className="fl-s">
                  {r.ret === null ? '' : r.annualised ? 'a year (XIRR)' : 'on the money at work'}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * A fund's page: the headline row, then tabs. Overview (the figures and graphs), Returns (the fund's price return over each period
 * against the benchmark, calendar and financial years, month grid, fall from the high, rolling returns, risk), Transactions (every
 * line with running figures, filters and export), Lots and profit (each purchase still held with its age and profit, each sale with
 * the gain it booked, the SIP calendar) and Records (details, recorded values, activity).
 */
export function FundPage({
  fund,
  detail,
  tab,
  heat,
  scope = 'mine',
  base,
  keep,
  today,
  demo,
  overview,
  records,
  sipPlan,
  holdingMonths,
  config,
  plan,
  colour,
  tax,
  taxHref,
  replaced = [],
  sipNow = null,
}: {
  fund: FundRow;
  detail: FundDetail;
  tab: FundTab;
  heat: YearKind;
  /** the Returns tab: from the first purchase (the default) or the fund's whole price history */
  scope?: ReturnScope;
  /** this page's address without its query, and the query values to carry along */
  base: string;
  keep: Record<string, string>;
  today: string;
  demo: boolean;
  /** the existing figures and graphs of a fund (range switch included); given the fund's explainers when it is a function */
  overview: ReactNode | ((ex: ExplainSet<'fund'>) => ReactNode);
  /** details, recorded values and the activity log */
  records: ReactNode;
  /** the SIP's dated plan and the account it is paid from (a tab of its own) */
  sipPlan?: ReactNode;
  holdingMonths: number | null;
  config: { ledgerPageSize: number; riskMinMonths: number; rollingMinWindows: number };
  plan?: PlanSplit | undefined;
  colour: string;
  /** the exit-load and tax panel of this fund, and the address of the Tax page it points to */
  tax: FundTaxPanel;
  taxHref: string;
  /** lines a fund statement replaced: listed (collapsed) under the transactions, counted nowhere */
  replaced?: ReplacedRow[];
  /** the dated SIP plan: the amount in force today and the next planned change, for "Paused until …" */
  sipNow?: { now: number; next: { on: string; monthly: number } | null } | null;
}) {
  const f = fund;
  const d = detail;
  const href = (patch: Record<string, string | undefined>) => {
    const q = new URLSearchParams(keep);
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) q.delete(k);
      else q.set(k, v);
    }
    const s = q.toString();
    return s ? `${base}?${s}` : base;
  };
  void plan;
  const ret = d.returns;
  // the same money in the benchmark: every purchase and sale replayed into it (own-returns.ts xirrTrail), its XIRR on the last day
  const lastX = ret?.shadow?.xirr.at(-1) ?? null;
  const sameMoney = lastX
    ? { yours: lastX.yours, bench: lastX.bench, on: lastX.date, from: ret?.benchFrom ?? null }
    : null;
  const benchX = sameMoney?.bench ?? null;
  const longShare = d.holding?.longShare ?? null;
  const allLongOn = d.holding?.allLongOn ?? null;
  const ahead = pointsAhead(sameMoney?.yours ?? null, sameMoney?.bench ?? null);
  // the fund's own price over the last year (the whole price history, not only the time you held it)
  const oneYearRow =
    ret?.basis === 'price' ? ret.whole.versus.find((x) => x.def.key === '1y')?.yours : null;
  const oneYear =
    oneYearRow && oneYearRow.full
      ? { change: oneYearRow.absolute, from: oneYearRow.from, to: oneYearRow.to }
      : null;
  const sip = sipStatus({ monthly: f.sipMonthly, stopped: f.sipStopped, plan: sipNow ?? null });
  const booked = d.realised.stcg + d.realised.ltcg + d.realised.other;
  const ex = fundExplain({
    fund: f,
    detail: d,
    tax,
    today,
    holdingMonths,
    overviewHref: href({ tab: undefined }),
    importHref: demo ? '/demo/import' : '/import',
    matchHref: demo ? '/demo/investments?tab=match' : '/investments?tab=match',
    taxHref,
    sameMoney: sameMoney ? { ...sameMoney, benchName: ret?.benchName ?? null } : null,
    fundReturn1y: oneYear,
  });
  const gain = f.value - f.invested;
  const gainPct = f.invested > 0 ? f.value / f.invested - 1 : null;
  const noStatement = !f.hasStatement;
  const estMark = f.ledger.figuresEstimated ? <Est title={LEDGER_EST_TITLE} /> : null;
  const addsUp = (
    <AddsUp
      verdict={f.ledger}
      value={f.value}
      nav={f.nav}
      navDate={f.navDate}
      sourceNote={`${TERMS.currentValue.label}: ${f.valueBasis}.`}
    />
  );

  const header = (
    <>
      <HeadlinePanel
        label={TERMS.currentValue.label}
        value={f.value}
        why={ex['fund.value']}
        ariaLabel="This fund at a glance"
        testId="fund-current"
      >
        <div className="hl-pills">
          <Pill
            amount={gain}
            pct={gainPct}
            pctNote="overall"
            label={TERMS.profit.label}
            extra={
              f.xirr === null ? undefined : ` · ${TERMS.xirr.label} ${formatPct(f.xirr, 1)} a year`
            }
            why={ex['fund.profit']}
            extraWhy={ex['fund.xirr']}
            testId="fund-profit"
          />
          {f.dayAmount !== null && (
            <Pill
              amount={f.dayAmount}
              pct={f.dayPct}
              label={TERMS.todayChange.label}
              why={ex['fund.today']}
              testId="fund-today"
            />
          )}
        </div>
        <p className="hl-asof" data-testid="fund-asof">
          {estMark}
          {estMark ? ' ' : ''}
          {[
            f.units !== null
              ? `${units(f.units)} units${f.nav !== null ? ` × ${TERMS.nav.label} ${price(f.nav)}` : ''}`
              : 'units not recorded',
            f.platform,
            planWords[f.plan],
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        <ul className="hl-tiles" aria-label="The fund in figures">
          <HlTile
            label={TERMS.invested.label}
            value={f.invested ? inr(f.invested) : '–'}
            sub={
              d.avgCost === null
                ? 'cost of the units held'
                : `${TERMS.averageCost.label} ${price(d.avgCost)}`
            }
            why={ex['fund.moneyIn']}
            testId="fund-tile-invested"
          />
          <HlTile
            label="Benchmark XIRR, same money"
            value={benchX !== null ? `${formatPct(benchX, 1)} a year` : '–'}
            sub={
              benchX !== null
                ? `${ret?.benchName ?? TERMS.benchmark.label}${
                    ahead === null
                      ? ''
                      : ` · ${ahead >= 0 ? 'ahead' : 'behind'} by ${Math.abs(ahead).toFixed(1)} points`
                  }`
                : 'needs the benchmark’s prices'
            }
            href={href({ tab: 'returns' })}
            why={ex['fund.benchXirr']}
            testId="fund-tile-bench"
          />
          <HlTile
            label={TERMS.booked.label}
            value={d.realised.sales === 0 ? inr(0) : rupees(booked)}
            sub={
              d.realised.sales === 0
                ? f.hasStatement
                  ? 'no sales'
                  : 'needs a fund statement'
                : `from ${d.realised.sales} sale${d.realised.sales === 1 ? '' : 's'}`
            }
            href={href({ tab: 'lots' })}
            why={ex['fund.booked']}
            testId="fund-tile-booked"
          />
          <HlTile
            label={TERMS.sip.label}
            value={SIP_STATUS_WORD[sip.status]}
            sub={
              sip.status === 'running'
                ? `${inr(sip.monthly ?? 0)} a month${d.sip.nextOn ? ` · next ${niceDate(d.sip.nextOn)}` : ''}`
                : sip.status === 'paused'
                  ? `until ${niceDate(sip.until)}`
                  : sip.status === 'stopped'
                    ? d.sip.lastOn
                      ? `last instalment ${niceMonth(d.sip.lastOn)}`
                      : `was ${inr(sip.monthly ?? 0)} a month`
                    : 'no monthly instalment'
            }
            {...(sipPlan ? { href: href({ tab: 'sip' }) } : {})}
            why={ex['fund.sip']}
            testId="fund-tile-sip"
          />
          <HlTile
            label="Long-term"
            value={longShare !== null ? formatPct(longShare, 0) : '–'}
            sub={
              longShare !== null
                ? allLongOn
                  ? `of the value; the rest from ${niceDate(allLongOn)}`
                  : 'all of the value'
                : d.holding === null && f.taxClass !== 'equity'
                  ? 'not an equity fund'
                  : 'purchases not known'
            }
            href={href({ tab: 'lots' })}
            why={ex['fund.longTerm']}
            testId="fund-tile-longterm"
          />
          <HlTile
            label={`${TERMS.fundReturn.label}, 1Y`}
            value={oneYear ? signedPct(oneYear.change, 1) : '–'}
            sub="the fund’s NAV, not your return"
            href={href({ tab: 'returns' })}
            why={ex['fund.fundReturn']}
            testId="fund-tile-return"
          />
        </ul>
        <Extras>
          <Extra
            label={TERMS.benchmark.label}
            value={ret?.benchName ?? 'None set'}
            sub={
              benchX !== null
                ? `same money: XIRR ${formatPct(benchX, 1)} a year`
                : 'no benchmark prices yet'
            }
            href={href({ tab: 'returns' })}
            testId="fund-x-bench"
          />
          <Extra
            label="Long-term"
            value={longShare !== null ? `${formatPct(longShare, 0)} of value` : '–'}
            sub={
              longShare !== null
                ? allLongOn
                  ? `the rest turns long-term by ${niceDate(allLongOn)}`
                  : 'all of it is long-term'
                : (d.holdingNote ?? 'not worked out')
            }
            href={href({ tab: 'lots' })}
            testId="fund-x-longterm"
          />
        </Extras>
      </HeadlinePanel>
      <div className="fundactions noprint">
        <EditFundButton id={f.assetId} name={f.name} button label="Edit this fund" />
        <AddTxnButton assetId={f.assetId} className="btn compact" label="Add a transaction" />
        {!f.amfiCode && (
          <Link
            className="btn compact"
            href={demo ? '/demo/investments?tab=match' : '/investments?tab=match'}
          >
            Match to follow its price
          </Link>
        )}
        <LedgerChip chip={f.ledger.chip} />
        <span className="muted small">
          {planWords[f.plan]}
          {(f.folios ?? []).length > 1
            ? ` · ${f.folios.length} folios: ${f.folios.map((x) => `…${x}`).join(', ')}`
            : f.folioLast4 || f.folios?.[0]
              ? ` · folio …${f.folios?.[0] ?? f.folioLast4}`
              : ''}
        </span>
      </div>
      <Tabs
        base={base}
        current={tab}
        keep={keep}
        tabs={[
          { key: 'overview', label: 'Overview' },
          { key: 'returns', label: 'Returns' },
          { key: 'transactions', label: 'Transactions', badge: d.ledger.length || null },
          ...(sipPlan ? [{ key: 'sip', label: 'SIP plan' }] : []),
          { key: 'lots', label: 'Lots and profit' },
          { key: 'records', label: 'Records' },
        ]}
      />
    </>
  );

  /* ---------------------------------------------------------------- returns */
  let returnsBody: ReactNode = null;
  if (tab === 'returns') {
    if (!ret)
      returnsBody = (
        <p className="empty">
          This fund&apos;s returns need its published prices.{' '}
          <Link href={demo ? '/demo/investments?tab=match' : '/investments?tab=match'}>
            Match it to its official scheme
          </Link>{' '}
          and they appear after the next daily price fetch.
        </p>
      );
    else {
      const mine = scope === 'mine' && ret.since !== null;
      const shown = mine ? ret : ret.whole;
      const rows: PeriodRow[] = shown.versus.map((x) => ({
        def: x.def,
        r: x.yours,
        gain: undefined,
        v: x.v,
      }));
      const hasBench = shown.versus.some((x) => x.v.benchmark !== null);
      const p = shown.profile;
      const growth = shown.growth;
      const series: PlotSeries[] = growth
        ? [
            { key: 'fund', name: f.name, colour, points: growth.fund },
            {
              key: 'bench',
              name: ret.benchName ?? 'Benchmark',
              colour: 'var(--viz-line)',
              dashed: true,
              points: growth.bench,
            },
          ]
        : [];
      // the benchmark in words: the index, how it was chosen and what follows it
      const benchWords = `${ret.benchName ?? 'the benchmark'}${
        ret.benchBasis === 'fund'
          ? " (this fund's official benchmark)"
          : ret.benchBasis === 'kind'
            ? ' (the usual benchmark for this kind of fund)'
            : ' (the general benchmark: no rule in Settings names one for this fund)'
      }${ret.benchProxy && ret.benchProxy !== ret.benchName ? `, followed through ${ret.benchProxy}` : ''}`;
      const sh = ret.shadow;
      const benchNow = sh && sh.bench.length > 0 ? sh.bench[sh.bench.length - 1]! : null;
      const valueNow = sh ? sh.value[sh.value.length - 1]! : null;
      const lastX = sh && sh.xirr.length > 0 ? sh.xirr[sh.xirr.length - 1]! : null;
      const valueOn = new Map((sh?.value ?? []).map((p) => [p.date, p.value]));
      // the money invested on a day: the last step of the invested line on or before it
      const investedOn = (d: string) =>
        [...(sh?.invested ?? [])].reverse().find((p) => p.date <= d)?.value;
      const shortSpan =
        ret.since !== null && lastX !== null && addMonthsIso(ret.since, 12) > lastX.date;
      returnsBody = (
        <>
          {ret.since !== null && (
            <Chips<ReturnScope>
              label="Show"
              items={[
                { key: 'mine', label: `Since you invested (${niceDate(ret.since)})` },
                { key: 'whole', label: 'The fund’s whole price history' },
              ]}
              current={mine ? 'mine' : 'whole'}
              href={(k) =>
                href({
                  tab: 'returns',
                  scope: k === 'mine' ? undefined : k,
                  heat: heat === 'financial' ? undefined : heat,
                })
              }
            />
          )}
          {mine && ret.own.length > 0 && (
            <section className="card wide" aria-labelledby="fy">
              <div className="cardhead">
                <h2 id="fy">Your money over each period</h2>
                <span className="small muted">Counts only your own money, and when it went in</span>
              </div>
              <OwnPeriods rows={ret.own} />
              {ret.estimated && <EstimateNote share={1} />}
            </section>
          )}
          {mine && sh && (
            <section className="card wide" aria-labelledby="fm">
              <div className="cardhead">
                <h2 id="fm">How your money grew</h2>
                <span className="small muted">From {niceDate(sh.value[0]!.date)}</span>
              </div>
              <PlotChart
                unit="inr"
                caption={`${f.name}: current value against invested${benchNow ? ' and the same money in the benchmark' : ''}`}
                series={[
                  { key: 'value', name: 'Current value', colour, area: true, points: sh.value },
                  {
                    key: 'in',
                    name: 'Invested',
                    colour: 'var(--viz-line)',
                    step: true,
                    points: sh.invested,
                  },
                  ...(sh.bench.length >= 2
                    ? [
                        {
                          key: 'bench',
                          name: 'Benchmark',
                          colour: 'var(--viz-3)',
                          dashed: true,
                          points: sh.bench,
                        },
                      ]
                    : []),
                ]}
                tipNotes={sh.xirr.map((x) => ({
                  date: x.date,
                  text: xirrWords(x, ret.since, x.date, valueOn.get(x.date), investedOn(x.date)),
                }))}
                note={[
                  'Current value: what your units are worth on the day. Invested: the money added, less any withdrawn.',
                  sh.bench.length >= 2
                    ? `Benchmark: ${benchWords}, with every purchase and sale of yours made in it on the same day for the same amount.${ret.benchFrom ? ` Its prices start on ${niceDate(ret.benchFrom)}, so it starts then with your holding's value on that day.` : ''}`
                    : '',
                  lastX && lastX.yours !== null
                    ? `Your XIRR in this fund: ${pct(lastX.yours, 1)} a year${lastX.bench !== null ? `; the benchmark on the same money: ${pct(lastX.bench, 1)}` : ''}${shortSpan ? ' (under a year, so a yearly rate can swing a lot)' : ''}.`
                    : '',
                  benchNow && valueNow
                    ? `On ${niceDate(benchNow.date)} the benchmark would be worth ${inr(benchNow.value)}, against ${inr(valueNow.value)} in this fund.`
                    : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              />
            </section>
          )}
          <p className="fundnote">
            {ret.basis === 'price'
              ? mine
                ? `The figures below are the fund’s price return (the price of one unit) while your money has been in it, from your first purchase on ${niceDate(ret.since!)}. They ignore how much you invested and when; your own return is in the table above.`
                : 'These are the fund’s own returns from its published prices over its whole history, including the years before you invested. They are not your return.'
              : 'No published prices are loaded for this fund, so these returns are worked out from the values you recorded and the amounts invested'}
            {ret.estimated && ', with the amounts invested estimated from the start date and SIP'}
            {ret.basis === 'values' ? '.' : ''}
          </p>
          <section className="card wide" aria-labelledby="fr">
            <div className="cardhead">
              <WhyHead why={ex['fund.returns']}>
                <h2 id="fr">Return over each period</h2>
              </WhyHead>
              <span className="small muted">
                {ret.basis === 'price'
                  ? mine
                    ? 'Price return, since you invested'
                    : 'Price return, whole history'
                  : 'From recorded values'}
              </span>
            </div>
            <ReturnsByPeriod
              rows={rows}
              benchName={ret.benchName}
              hasBench={hasBench}
              showGain={false}
            />
            {ret.estimated && <EstimateNote share={1} />}
          </section>
          {growth && (
            <section className="card wide" aria-labelledby="fg">
              <div className="cardhead">
                <h2 id="fg">Growth of 100 against the benchmark</h2>
                <span className="small muted">From {niceDate(growth.from)}</span>
              </div>
              <PlotChart
                unit="index"
                caption={`Growth of 100: ${f.name} and the benchmark`}
                series={series}
                note={`Both start at 100 on ${niceDate(growth.from)}${mine && growth.from === ret.since ? ', your first purchase' : ''}. Benchmark: ${benchWords}.`}
              />
            </section>
          )}
          <section className="card wide" aria-labelledby="fh">
            <div className="cardhead">
              <h2 id="fh">Month by month</h2>
              <span className="small muted">
                {mine
                  ? 'The price return in each month since you invested'
                  : 'Return in each month and each year'}
              </span>
            </div>
            <Chips<YearKind>
              label="Years"
              items={[
                { key: 'financial', label: 'Financial (April to March)' },
                { key: 'calendar', label: 'Calendar' },
              ]}
              current={heat}
              href={(k) =>
                href({
                  tab: 'returns',
                  heat: k === 'financial' ? undefined : k,
                  scope: scope === 'whole' ? 'whole' : undefined,
                })
              }
            />
            <Extremes
              bestMonth={p.bestMonth}
              worstMonth={p.worstMonth}
              bestYear={heat === 'calendar' ? p.bestYear : p.bestFy}
              worstYear={heat === 'calendar' ? p.worstYear : p.worstFy}
              kind={heat}
            />
            <div style={{ height: 12 }} />
            <Heatmap
              rows={heat === 'calendar' ? p.heatCalendar : p.heatFinancial}
              kind={heat}
              months={p.months}
            />
          </section>
          <div className="invgrid two">
            <section className="card" aria-labelledby="fd">
              <div className="cardhead">
                <h2 id="fd">Fall from the highest price</h2>
                {mine && <span className="small muted">Since you invested</span>}
              </div>
              <DrawdownCard d={p.drawdown} />
            </section>
            <section className="card" aria-labelledby="fk">
              <div className="cardhead">
                <h2 id="fk">Risk</h2>
              </div>
              <RiskCard risk={p.risk} months={config.riskMinMonths} />
            </section>
          </div>
          <section className="card wide" aria-labelledby="fo">
            <div className="cardhead">
              <h2 id="fo">Rolling returns</h2>
              <span className="small muted">
                {mine
                  ? 'What any holding period since you invested would have earned'
                  : 'What any holding period would have earned'}
              </span>
            </div>
            <RollingCard rolling={p.rolling} minWindows={config.rollingMinWindows} />
          </section>
          <p className="cardnote">
            Not shown: the category average and the expense ratio. Neither is in the free price data
            this page reads (AMFI publishes the expense ratio as a separate monthly file, and
            category averages come from paid data providers).
          </p>
        </>
      );
    }
  }

  /* ---------------------------------------------------------------- transactions */
  const ledgerRows: LedgerEntry[] = d.ledger.map((r) => ({ ...r, assetId: f.assetId }));
  const t = d.ledgerTotals;

  /* ---------------------------------------------------------------- lots */
  const open = d.ledger.filter((r) => r.unitsLeft !== null && r.valueNow !== null);
  const sales = d.ledger.filter((r) => r.group === 'sell');
  const lotsBody =
    tab === 'lots' ? (
      <>
        <section className="card wide" aria-labelledby="fl">
          <div className="cardhead">
            <WhyHead why={ex['fund.units']}>
              <h2 id="fl">Units still held</h2>
            </WhyHead>
            <span className="small muted">Each purchase with units left, oldest first</span>
          </div>
          {open.length > 0 ? (
            <div className="cmpwrap">
              <table className="tbl lines cmp lotstbl">
                <thead>
                  <tr>
                    <th>Bought</th>
                    <th className="num">Held for</th>
                    <th className="num">Units left</th>
                    <th className="num">{TERMS.invested.label}</th>
                    <th className="num">{TERMS.currentValue.label}</th>
                    <th className="num">{TERMS.profit.label}</th>
                    {holdingMonths !== null && <th>Long-term from</th>}
                  </tr>
                </thead>
                <tbody>
                  {[...open]
                    .sort((a, b) => a.date.localeCompare(b.date))
                    .map((r) => {
                      const cost = r.valueNow! - (r.gainNow ?? 0);
                      return (
                        <tr key={r.n}>
                          <td data-label="Bought">
                            {niceDate(r.date)} <span className="muted small">{r.label}</span>
                          </td>
                          <td className="num" data-label="Held for">
                            {held(r.heldDays)}
                          </td>
                          <td className="num" data-label="Units left">
                            {units(r.unitsLeft!)}
                          </td>
                          <td className="num" data-label={TERMS.invested.label}>
                            {r.gainNow === null ? '–' : inr(cost)}
                          </td>
                          <td className="num" data-label={TERMS.currentValue.label}>
                            {inr(r.valueNow!)}
                          </td>
                          <td className={`num ${tone(r.gainNow)}`} data-label={TERMS.profit.label}>
                            {r.gainNow === null ? '–' : rupees(r.gainNow)}
                            <span className="fl-s">
                              {r.gainNowPct === null ? '' : pct(r.gainNowPct, 1)}
                            </span>
                          </td>
                          {holdingMonths !== null && (
                            <td data-label="Long-term from">
                              {r.longTermOn === null ? (
                                '–'
                              ) : r.longTermOn <= today ? (
                                <span className="gain">already</span>
                              ) : (
                                niceDate(r.longTermOn)
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          ) : f.lots.length > 0 ? (
            <div className="cmpwrap">
              <table className="tbl lines cmp lotstbl">
                <thead>
                  <tr>
                    <th>Bought</th>
                    <th className="num">Units</th>
                    <th className="num">{TERMS.invested.label}</th>
                    <th className="num">{TERMS.currentValue.label}</th>
                    <th className="num">{TERMS.profit.label}</th>
                  </tr>
                </thead>
                <tbody>
                  {f.lots.map((l, i) => {
                    const unit = f.units && f.units > 0 ? f.value / f.units : null;
                    const v = unit === null ? null : l.units * unit;
                    return (
                      <tr key={i}>
                        <td data-label="Bought">
                          {l.acquiredOn === '1900-01-01'
                            ? 'Before the statement'
                            : niceDate(l.acquiredOn)}
                          {l.estimated && <span className="estchip">est.</span>}
                        </td>
                        <td className="num" data-label="Units">
                          {units(l.units)}
                        </td>
                        <td className="num" data-label={TERMS.invested.label}>
                          {l.cost === null ? '–' : inr(l.cost)}
                        </td>
                        <td className="num" data-label={TERMS.currentValue.label}>
                          {v === null ? '–' : inr(v)}
                        </td>
                        <td className="num" data-label={TERMS.profit.label}>
                          {v === null || l.cost === null ? '–' : rupees(v - l.cost)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="empty">
              {noStatement
                ? 'No fund statement is imported, so the purchases are not known. Import one under Import, or add the transactions.'
                : 'No units are held.'}
            </p>
          )}
          {d.holding && (
            <p className="cardnote">
              {formatInrCompact(d.holding.longValue)} of the value has been held over{' '}
              {holdingMonths} months (long-term), {formatInrCompact(d.holding.shortValue)} for less.
              {d.holding.nextTurn &&
                ` ${inr(d.holding.nextTurn.value)} turns long-term on ${niceDate(d.holding.nextTurn.on)}.`}
              {d.holding.basis !== 'statement' && ' The purchases are estimated from the SIP plan.'}
            </p>
          )}
        </section>

        <section className="card wide" aria-labelledby="fs">
          <div className="cardhead">
            <WhyHead why={ex['fund.booked']}>
              <h2 id="fs">Booked profit</h2>
            </WhyHead>
            <span className="small muted">Oldest units sold first</span>
          </div>
          {sales.length > 0 ? (
            <>
              <StatList
                label="Booked profit"
                items={
                  [
                    {
                      label: 'Sales',
                      value: String(d.realised.sales),
                      note: `${inr(d.realised.proceeds)} received`,
                    },
                    {
                      label: 'Short-term gain',
                      value: rupees(d.realised.stcg),
                      note: 'equity funds, held under the long-term period',
                      tone: d.realised.stcg === 0 ? null : tone(d.realised.stcg),
                    },
                    {
                      label: 'Long-term gain',
                      value: rupees(d.realised.ltcg),
                      note: 'equity funds, held longer',
                      tone: d.realised.ltcg === 0 ? null : tone(d.realised.ltcg),
                    },
                    {
                      label: 'Other funds',
                      value: rupees(d.realised.other),
                      note: 'debt, gold, international: taxed another way',
                      tone: d.realised.other === 0 ? null : tone(d.realised.other),
                    },
                  ] satisfies Stat[]
                }
              />
              <div style={{ height: 10 }} />
              <div className="cmpwrap">
                <table className="tbl lines cmp lotstbl">
                  <thead>
                    <tr>
                      <th>Sold</th>
                      <th className="num">Units</th>
                      <th className="num">Received</th>
                      <th className="num">Units held for</th>
                      <th className="num">Booked profit</th>
                      <th>Term</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...sales].reverse().map((r) => (
                      <tr key={r.n}>
                        <td data-label="Sold">
                          {niceDate(r.date)} <span className="muted small">{r.label}</span>
                        </td>
                        <td className="num" data-label="Units">
                          {units(Math.abs(r.units))}
                        </td>
                        <td className="num" data-label="Received">
                          {inr(Math.abs(r.amount))}
                        </td>
                        <td className="num" data-label="Units held for">
                          {held(r.heldDays)}
                        </td>
                        <td className={`num ${tone(r.realisedGain)}`} data-label="Booked profit">
                          {r.realisedGain === null ? 'not known' : rupees(r.realisedGain)}
                        </td>
                        <td data-label="Term">
                          {r.term === null
                            ? '–'
                            : r.term === 'mixed'
                              ? 'short and long'
                              : r.term === 'short'
                                ? 'short term'
                                : 'long term'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="cardnote">
                This is booked profit, not tax. The tax and the schedule for filing are on{' '}
                <Link href={demo ? '/demo/tax' : '/tax/filing'}>Tax filing papers</Link>. A sale
                that used units bought before the statement began has no known cost, so its profit
                is not shown.
              </p>
            </>
          ) : (
            <p className="empty">
              {noStatement ? 'Needs a fund statement.' : 'No sale is on the statement.'}
            </p>
          )}
        </section>

        {d.calendar.basis !== 'none' && (
          <section className="card wide" aria-labelledby="fc">
            <div className="cardhead">
              <h2 id="fc">SIP calendar</h2>
              <span className="small muted">
                {d.sip.instalments === null
                  ? 'from the plan'
                  : `${d.sip.instalments} instalments, ${inr(d.sip.totalPaid ?? 0)} paid`}
              </span>
            </div>
            <SipStrip cells={d.calendar.cells} caption={`${f.name}: monthly investment by month`} />
            <p className="plotnote">
              {d.calendar.basis === 'statement'
                ? `${d.calendar.paid} instalment${d.calendar.paid === 1 ? '' : 's'} made${d.calendar.missed ? `, ${d.calendar.missed} month${d.calendar.missed === 1 ? '' : 's'} with none on the statement` : ''}.`
                : 'Drawn from the SIP plan, not from a statement, so a missed instalment cannot be shown.'}
            </p>
          </section>
        )}
      </>
    ) : null;

  return (
    <>
      {header}
      {tab === 'overview' && (
        <>
          {addsUp}
          {f.folioHoldings.length > 0 && (
            <section className="card wide" aria-labelledby="ffolios">
              <div className="cardhead">
                <h2 id="ffolios">
                  {f.folioHoldings.filter((r) => r.folio !== null).length > 1
                    ? `Folios (${f.folioHoldings.filter((r) => r.folio !== null).length})`
                    : 'Folio'}
                </h2>
                <span className="small muted">What each folio holds</span>
              </div>
              <FolioTable rows={f.folioHoldings} fundUnits={f.units} />
            </section>
          )}
          <TaxPanel
            panel={tax}
            why={ex['fund.tax']}
            taxHref={taxHref}
            setExitLoadHref={href({ edit: f.assetId })}
            fundName={f.name}
          />
          {typeof overview === 'function' ? overview(ex) : overview}
        </>
      )}
      {tab === 'returns' && returnsBody}
      {tab === 'transactions' && (
        <section aria-labelledby="ft">
          <h2 id="ft" className="sr-only">
            Every transaction of this fund
          </h2>
          {t.lines > 0 && (
            <StatList
              label="Totals of the transactions"
              items={
                [
                  {
                    label: 'Transactions',
                    value: String(t.lines),
                    note: `${niceDate(t.firstOn)} to ${niceDate(t.lastOn)}`,
                  },
                  {
                    label: TERMS.added.label,
                    value: inr(t.boughtAmount),
                    note: `${units(t.boughtUnits)} units`,
                  },
                  {
                    label: 'SIP instalments',
                    value: t.sipCount ? inr(t.sipAmount) : 'None',
                    note: t.sipCount ? `${t.sipCount} instalments` : undefined,
                  },
                  { label: 'One-off', value: t.oneOffAmount ? inr(t.oneOffAmount) : 'None' },
                  {
                    label: 'Withdrawn',
                    value: t.soldAmount ? inr(t.soldAmount) : 'None',
                    note: t.soldUnits ? `${units(t.soldUnits)} units` : undefined,
                  },
                  {
                    label: 'Booked profit',
                    value: t.soldAmount ? rupees(t.realisedGain) : 'None',
                    tone: t.soldAmount ? tone(t.realisedGain) : null,
                    note: t.salesUnknown
                      ? `${t.salesUnknown} sale(s) of unknown cost left out`
                      : undefined,
                  },
                ] satisfies Stat[]
              }
            />
          )}
          <div style={{ height: 14 }} />
          {addsUp}
          <div style={{ height: 14 }} />
          <Ledger
            rows={ledgerRows}
            withFund={false}
            pageSize={config.ledgerPageSize}
            name={`transactions-${f.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
            today={today}
            demo={demo}
            empty="No transactions are on file for this fund. Import a fund statement under Import, or press Add a transaction."
          />
          <ReplacedLines rows={replaced} />
        </section>
      )}
      {tab === 'sip' && sipPlan}
      {tab === 'lots' && lotsBody}
      {tab === 'records' && records}
    </>
  );
}

function held(days: number | null) {
  if (days === null) return '–';
  if (days < 60) return `${days} days`;
  if (days < 730) return `${Math.round(days / 30.4)} months`;
  return `${(days / 365).toFixed(1)} years`;
}

export { rebase };
