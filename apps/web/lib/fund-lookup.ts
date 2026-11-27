import { addDaysIso, sipInstalments } from '@fwos/core';
import {
  optionOf,
  planOf,
  planOptionText,
  schemeLabel,
  suggestSchemes,
  type AmfiScheme,
  type SchemeCertainty,
} from '@fwos/ingest';

/**
 * Finding a fund's official scheme and price as soon as it is named, so nothing has to be typed that the official list already knows
 * (docs/UI-GUIDE.md, "Suggest, do not hand back"). The ranking is the Match tab's own (`suggestSchemes`): the fund's ISIN or its words,
 * with Direct / Regular and Growth / IDCW kept apart. Everything that reads the database or the network is behind `LookupIo`, so the
 * rules are tested without either.
 *
 * Prices follow one rule everywhere (the daily estimates use it too): the official price of the day, or of the last day before it
 * that had one (weekends and holidays have none).
 */
export interface NavPoint {
  date: string;
  nav: number;
}

export interface LookupIo {
  /** whether the official scheme list has been loaded (it is loaded by the daily market-data job) */
  haveList(): Promise<boolean>;
  /** the schemes that could be a fund of this name (a shortlist from the official list) */
  schemes(name: string): Promise<AmfiScheme[]>;
  /** one scheme by its AMFI code */
  scheme(code: string): Promise<AmfiScheme | null>;
  /** a scheme's official prices from a day to the latest, oldest first (stored ones, else fetched); empty when none are known */
  navs(code: string, from: string): Promise<NavPoint[]>;
}

/** A scheme as the panels show it. */
export interface SchemeCard {
  code: string;
  /** the name with its plan and option, as a person would write it */
  name: string;
  amc: string;
  plan: 'Direct' | 'Regular' | null;
  option: 'Growth' | 'IDCW' | null;
  /** "Direct, Growth" */
  detail: string;
  /** what kind of fund it is: "Index fund", "Mid Cap Fund", "ELSS"… ('' when the list does not say) */
  kind: string;
  /** an index fund or an ETF that follows an index */
  index: boolean;
}

export interface SchemeChoiceCard {
  scheme: SchemeCard;
  certainty: SchemeCertainty;
  reason: string;
  differences: string[];
}

export interface Estimate {
  /** units: the ones typed, else those the SIP instalments since the start buy at each day's price */
  units: number | null;
  /** the amount the SIP instalments since the start add up to (null without a start date and a SIP) */
  invested: number | null;
  /** units at the latest price */
  value: number | null;
  instalments: number;
  basis: 'units' | 'sip' | null;
}

export interface FundLookup {
  /** ok: looked up; no_list: the official list is not loaded yet; short: the name is too short to look up */
  state: 'ok' | 'no_list' | 'short';
  scheme: SchemeCard | null;
  certainty: SchemeCertainty | null;
  reason: string;
  /** the other schemes the name could be, best first (the first choice is the scheme when there is one) */
  choices: SchemeChoiceCard[];
  note: string;
  nav: NavPoint | null;
  estimate: Estimate | null;
}

export interface LookupInput {
  name: string;
  plan?: 'direct' | 'regular' | 'unknown' | undefined;
  /** the person picked this scheme (its AMFI code) */
  code?: string | undefined;
  startedOn?: string | undefined;
  sipMonthly?: number | null | undefined;
  units?: number | null | undefined;
  today: string;
}

const round = (n: number, digits: number) => Number(n.toFixed(digits));

/** "Open Ended Schemes(Other Scheme - Index Funds)" → "Index Funds"; "Equity Scheme - Mid Cap Fund" → "Mid Cap Fund". */
export function schemeKind(s: Pick<AmfiScheme, 'name' | 'category'>): string {
  const inner = /\(([^)]*)\)/.exec(s.category)?.[1] ?? s.category;
  const tail = inner.split(' - ').pop()?.trim() ?? '';
  const kind = tail.replace(/^open ended schemes?$/i, '').trim();
  if (kind) return kind;
  return /\bindex\b/i.test(s.name) ? 'Index Fund' : /\betf\b/i.test(s.name) ? 'ETF' : '';
}

export function toCard(s: AmfiScheme): SchemeCard {
  const plan = planOf(s);
  const option = optionOf(s);
  const kind = schemeKind(s);
  return {
    code: s.code,
    name: schemeLabel(s),
    amc: s.amc,
    plan: plan === 'direct' ? 'Direct' : plan === 'regular' ? 'Regular' : null,
    option: option === 'growth' ? 'Growth' : option === 'idcw' ? 'IDCW' : null,
    detail: planOptionText(s),
    kind,
    index: /\bindex\b|\betf\b/i.test(`${s.name} ${s.category}`),
  };
}

/** The price of a day: that day's, or the last one before it. Null when the series starts after the day. */
export function navOn(series: NavPoint[], date: string): NavPoint | null {
  let best: NavPoint | null = null;
  for (const p of series) {
    if (p.date > date) break;
    best = p;
  }
  return best;
}

/**
 * What a fund's figures come to from the official prices: units typed give the value; a start date and a SIP give the units, the amount
 * put in and the value (each instalment buys at its day's price). Null when there is nothing to work out.
 */
export function estimateFigures(
  series: NavPoint[],
  o: {
    startedOn?: string | undefined;
    sipMonthly?: number | null | undefined;
    units?: number | null | undefined;
    today: string;
  },
): Estimate | null {
  const latest = series[series.length - 1] ?? null;
  let sipUnits = 0;
  let sipInvested = 0;
  let instalments = 0;
  if (o.startedOn && o.sipMonthly && o.sipMonthly > 0 && o.startedOn <= o.today) {
    const dates = sipInstalments(
      { monthly: o.sipMonthly, startedOn: o.startedOn, stopped: false },
      new Date(`${addDaysIso(o.startedOn, -1)}T00:00:00Z`),
      new Date(`${o.today}T00:00:00Z`),
    );
    for (const i of dates) {
      // an instalment with no price yet (before the scheme's first price) is left out, as the daily estimates do
      const n = navOn(series, i.date);
      if (!n || !(n.nav > 0)) continue;
      sipUnits += i.amount / n.nav;
      sipInvested += i.amount;
      instalments++;
    }
  }
  const typedUnits = o.units && o.units > 0 ? o.units : null;
  const units = typedUnits ?? (instalments > 0 ? round(sipUnits, 4) : null);
  if (units === null && instalments === 0) return null;
  return {
    units,
    invested: instalments > 0 ? round(sipInvested, 2) : null,
    value: units !== null && latest ? round(units * latest.nav, 2) : null,
    instalments,
    basis: typedUnits !== null ? 'units' : instalments > 0 ? 'sip' : null,
  };
}

const EMPTY: Omit<FundLookup, 'state' | 'note'> = {
  scheme: null,
  certainty: null,
  reason: '',
  choices: [],
  nav: null,
  estimate: null,
};

/** The scheme for a fund being added (or its name edited), the latest official price, and the figures that follow from them. */
export async function lookupFund(io: LookupIo, i: LookupInput): Promise<FundLookup> {
  const name = i.name.trim();
  if (name.length < 4) return { ...EMPTY, state: 'short', note: '' };
  if (!(await io.haveList()))
    return {
      ...EMPTY,
      state: 'no_list',
      note: 'The official scheme list is loaded by tonight’s update. Until then, type the figures by hand.',
    };

  const pool = await io.schemes(name);
  const planType = i.plan === 'direct' || i.plan === 'regular' ? i.plan : null;
  const s = suggestSchemes({ assetId: 'new', name, isins: [], planType }, pool, { maxChoices: 6 });
  const choices: SchemeChoiceCard[] = s.choices.map((c) => ({
    scheme: toCard(c.scheme),
    certainty: c.certainty,
    reason: c.reason,
    differences: c.differences,
  }));

  // the person's own pick wins; else the recommendation; else nothing is chosen for them
  let chosen: AmfiScheme | null = null;
  let certainty: SchemeCertainty | null = null;
  let reason = '';
  if (i.code) {
    chosen = pool.find((p) => p.code === i.code) ?? (await io.scheme(i.code));
    certainty = null;
    reason = 'You chose this scheme.';
  } else if (s.recommended) {
    chosen = s.recommended.scheme;
    certainty = s.recommended.certainty;
    reason = s.recommended.reason;
  }
  if (!chosen) return { ...EMPTY, state: 'ok', choices, note: s.note };

  const from = addDaysIso(i.startedOn && i.startedOn <= i.today ? i.startedOn : i.today, -10);
  const series = await io.navs(chosen.code, from);
  const nav = series[series.length - 1] ?? null;
  return {
    state: 'ok',
    scheme: toCard(chosen),
    certainty,
    reason,
    choices,
    note: nav ? '' : 'Its prices could not be fetched just now; tonight’s update will fetch them.',
    nav,
    estimate: nav
      ? estimateFigures(series, {
          startedOn: i.startedOn,
          sipMonthly: i.sipMonthly,
          units: i.units,
          today: i.today,
        })
      : null,
  };
}

export interface TxnNav {
  /** ok: a price was found; unmatched: the fund has no scheme and none could be chosen safely; none: matched but no price known yet */
  state: 'ok' | 'unmatched' | 'none';
  nav: number | null;
  /** the day the price is from (the day asked for, or the last one before it that had a price) */
  navDate: string | null;
  scheme: string | null;
  /** set when the fund was matched just now */
  matched: string | null;
  note: string;
}

/** The official price a transaction on `date` is at, for a fund already matched to `code`. */
export async function txnNav(io: LookupIo, code: string, date: string): Promise<TxnNav> {
  const series = await io.navs(code, addDaysIso(date, -10));
  const n = navOn(series, date);
  const scheme = (await io.scheme(code))?.name ?? null;
  if (!n)
    return {
      state: 'none',
      nav: null,
      navDate: null,
      scheme,
      matched: null,
      note: 'No official price is known for that day yet. Type the price, or leave it out and give the units.',
    };
  return {
    state: 'ok',
    nav: n.nav,
    navDate: n.date,
    scheme,
    matched: null,
    note:
      n.date === date
        ? `The official price of ${date}.`
        : `The official price of ${n.date}, the last day on or before ${date} that had one (weekends and holidays have none).`,
  };
}
