/**
 * The household's tax picture for one financial year, one taxpayer at a time: who is taxed on what, the tax so far and for the
 * whole year, what was already deducted, and what each person could still do about it. It only arranges figures the rest of the
 * app already has (fund sales matched to their purchases, interest on deposits and savings accounts) and hands them to the
 * income-tax engine.
 *
 *  - "So far" counts sales up to today and interest earned up to today. "Whole year" keeps the same sales and runs the interest
 *    through 31 March, so it moves only when something is sold or a deposit changes.
 *  - A child's income is added to the parent's (the guardian in Settings, else the first adult) while the child is a minor: a sale
 *    by its date, interest by the child's age at the end of the period. From the 18th birthday the child is a taxpayer.
 *  - A non-resident's NRE and FCNR interest is not taxed in India; everything else is. An account whose type is not recorded is
 *    counted as taxable and flagged.
 *  - Whether a person is a non-resident is their own answer for the year ("Your details"); without one, the answer of the latest
 *    earlier year, and failing that the "Tax residency" box in People (empty counts as non-resident). A non-resident may name the
 *    country they live in to use its treaty with India.
 *
 * Pure: no I/O.
 */
import { protectedCost2018 } from './capital-gains';
import { fundTaxClass, type FundTaxClass } from './fund-class';
import {
  addIncome,
  adultOn,
  advancePlan,
  computeIncomeTax,
  estimateTds,
  isMinorOn,
  NO_INCOME,
  taxAdvice,
  type Advice,
  type AdvancePlan,
  type GainBuckets,
  type Residency,
  type TaxIncome,
  type TaxPaid,
  type TaxResult,
  type TdsRates,
} from './income-tax';
import type { PersonTaxFor, PersonTaxSettings, TaxTreaty } from './config';
import { isLongTerm, type EquityRule, type TaxRuleSet } from './tax';

export interface TaxPersonInput {
  id: string;
  name: string;
  dob: string | null;
  isMinor: boolean;
  guardianId: string | null;
  /** the "Tax residency" box in Settings, as typed */
  residency: string | null;
  role: string | null;
}

export interface TaxSaleInput {
  ownerId: string;
  fund: string;
  category?: string | null;
  isin: string | null;
  soldOn: string;
  acquiredOn: string;
  units: number;
  proceeds: number;
  /** null when the purchase is not on the statement */
  cost: number | null;
  /** the fund's price on 31 January 2018, when on file (units bought before 1 February 2018) */
  fmv2018?: number | null;
}

/** One deposit or savings account's interest for one holder: up to today, and for the whole year. */
export interface TaxInterestInput {
  ownerId: string;
  kind: 'deposit' | 'savings';
  bank: string;
  label: string;
  /** NRE, NRO, FCNR, SB, resident, joint, other, or null when not recorded */
  accountKind: string | null;
  soFar: number;
  year: number;
}

export interface TaxEstimateInput {
  fy: string;
  today: string;
  rule: TaxRuleSet | null;
  people: TaxPersonInput[];
  sales: TaxSaleInput[];
  interest: TaxInterestInput[];
  settings: (ownerId: string) => PersonTaxFor;
  /** treaties by country code (Settings) */
  treaties?: Record<string, TaxTreaty>;
  tdsRates: TdsRates;
  advanceFloor: number;
  /** from the harvest planner, per person: long-term equity gains not yet booked, and losses standing on funds */
  harvest: Record<string, { unbookedLongGain: number; standingLoss: number }>;
}

export interface TaxSale extends TaxSaleInput {
  bucket: keyof GainBuckets;
  /** the sale value less the cost the law allows (see `costUsed`) */
  gain: number;
  /** what was paid, or for equity units from before 1 February 2018 sold long-term, their protected value */
  costUsed: number;
  cls: FundTaxClass;
  /** false when the fund's tax class is a guess from its name */
  certain: boolean;
  /** the person whose sale it is, when it is taxed with a parent */
  childId: string | null;
}

export interface TaxInterestLine extends TaxInterestInput {
  treatment: 'taxable' | 'exempt' | 'check';
  childId: string | null;
}

export interface PersonTax {
  ownerId: string;
  name: string;
  residency: Residency;
  /** where the residency comes from: the person's answer for this year, an earlier year's answer, or the People page */
  residencyFrom: 'answer' | 'earlier' | 'people';
  /** the treaty in use (a non-resident who named the country they live in), and whether the banks deduct at its rate */
  treaty: { code: string; name: string; interestRate: number; tdsAtTreaty: boolean } | null;
  /** tax at source on the whole year's interest at the usual rate less the same at the treaty's rate (0 without a treaty) */
  treatyTdsCut: number;
  settings: PersonTaxFor;
  soFar: TaxResult;
  year: TaxResult;
  /** the whole year under the other regime, for the comparison */
  otherRegime: TaxResult | null;
  advance: AdvancePlan;
  advice: Advice[];
  sales: TaxSale[];
  interest: TaxInterestLine[];
  /** children whose income is inside this person's figures, with what was added for the whole year */
  children: { id: string; name: string; adultOn: string | null; income: number }[];
  /** sales left out because the purchase is not on the statement */
  unknownCost: number;
  /** funds whose tax class is a guess */
  uncertainFunds: string[];
  /** accounts counted as taxable because their type is not recorded */
  accountsToCheck: number;
}

export interface TaxEstimate {
  fy: string;
  from: string;
  to: string;
  /** the year is still running: "so far" stops today */
  partialYear: boolean;
  /** no income rule for the year: nothing is worked out */
  rulesMissing: boolean;
  people: PersonTax[];
  /** minors today, taxed with a parent, and the day each becomes a taxpayer */
  minors: { id: string; name: string; adultOn: string | null; parentId: string | null }[];
}

export const residencyOf = (text: string | null): Residency =>
  /resident/i.test(text ?? '') && !/non|nri|\bnr\b/i.test(text ?? '') ? 'resident' : 'nri';

const EXEMPT_KINDS = new Set(['NRE', 'FCNR']);
const TAXABLE_KINDS = new Set(['NRO', 'SB', 'resident']);

/** How a fund sale is taxed: which of the four kinds of gain it is. */
export function gainBucket(
  s: Pick<TaxSaleInput, 'fund' | 'category' | 'acquiredOn' | 'soldOn'>,
  rule: TaxRuleSet,
): { bucket: keyof GainBuckets; cls: FundTaxClass; certain: boolean } {
  const info = fundTaxClass(s.fund, s.category ?? null);
  const inc = rule.income;
  const longAfter = (months: number) =>
    isLongTerm(s, s.soldOn, { holdingMonthsLong: months } as EquityRule);
  if (info.class === 'other_long' || info.class === 'debt_slab') {
    const months = inc?.otherLong.months ?? 24;
    const alwaysSlab =
      info.class === 'debt_slab' && s.acquiredOn >= (inc?.debtAtSlabFrom ?? '2023-04-01');
    return {
      bucket: !alwaysSlab && longAfter(months) ? 'ltOther' : 'stSlab',
      cls: info.class,
      certain: info.certain,
    };
  }
  // hybrids and names that give no clue are counted with equity funds and flagged
  return {
    bucket: longAfter(rule.equity.holdingMonthsLong) ? 'ltEquity' : 'stEquity',
    cls: info.class,
    certain: info.certain && info.class === 'equity',
  };
}

const fyEdges = (fy: string) => {
  const y = Number(fy.slice(0, 4));
  return { from: `${y}-04-01`, to: `${y + 1}-03-31` };
};

export function buildTaxEstimate(i: TaxEstimateInput): TaxEstimate {
  const { from, to } = fyEdges(i.fy);
  const cutoff = i.today < to ? i.today : to;
  const base: TaxEstimate = {
    fy: i.fy,
    from,
    to,
    partialYear: i.today < to,
    rulesMissing: !i.rule?.income,
    people: [],
    minors: [],
  };
  const rule = i.rule;
  if (!rule?.income) return base;
  const inc = rule.income;

  const byId = new Map(i.people.map((p) => [p.id, p]));
  const minorOn = (id: string, day: string) => {
    const p = byId.get(id);
    return p ? isMinorOn(day, p.dob, p.isMinor) : false;
  };
  const adults = i.people.filter((p) => !minorOn(p.id, cutoff));
  const firstAdult =
    adults.find((p) => p.role === 'primary') ??
    adults.find((p) => p.role === 'spouse') ??
    adults[0];
  /** the parent a child's income is taxed with */
  const parentOf = (childId: string): string | null => {
    const g = byId.get(childId)?.guardianId;
    return g && adults.some((a) => a.id === g) ? g : (firstAdult?.id ?? null);
  };
  /** who is taxed on something of this person's on that day */
  const taxedWith = (ownerId: string, day: string) =>
    minorOn(ownerId, day) ? parentOf(ownerId) : ownerId;
  /** a person's residency for the year: their own answer first, then the People page */
  const resOf = (id: string): Residency =>
    i.settings(id).residency ?? residencyOf(byId.get(id)?.residency ?? null);

  // fund sales, each to the person taxed on it
  const sales = new Map<string, TaxSale[]>();
  const unknownCost = new Map<string, number>();
  for (const s of i.sales) {
    if (s.soldOn < from || s.soldOn > cutoff) continue;
    const payer = taxedWith(s.ownerId, s.soldOn);
    if (!payer) continue;
    if (s.cost === null) {
      unknownCost.set(payer, (unknownCost.get(payer) ?? 0) + 1);
      continue;
    }
    const b = gainBucket(s, rule);
    const costUsed = b.bucket === 'ltEquity' ? protectedCost2018({ ...s, cost: s.cost }) : s.cost;
    sales.set(payer, [
      ...(sales.get(payer) ?? []),
      {
        ...s,
        ...b,
        costUsed,
        gain: s.proceeds - costUsed,
        childId: payer === s.ownerId ? null : s.ownerId,
      },
    ]);
  }

  // interest, each to the person taxed on it, with its treatment decided by the account holder's own residency
  const interest = new Map<string, TaxInterestLine[]>();
  for (const x of i.interest) {
    if (!(x.soFar > 0 || x.year > 0)) continue;
    const payer = taxedWith(x.ownerId, cutoff);
    if (!payer) continue;
    const res = resOf(x.ownerId);
    const kind = x.accountKind ?? '';
    const treatment: TaxInterestLine['treatment'] =
      res === 'resident'
        ? 'taxable'
        : EXEMPT_KINDS.has(kind)
          ? 'exempt'
          : TAXABLE_KINDS.has(kind)
            ? 'taxable'
            : 'check';
    interest.set(payer, [
      ...(interest.get(payer) ?? []),
      { ...x, treatment, childId: payer === x.ownerId ? null : x.ownerId },
    ]);
  }

  const incomeOf = (
    id: string,
    span: 'soFar' | 'year',
    only?: (childId: string | null) => boolean,
  ): TaxIncome => {
    const keep = only ?? (() => true);
    const g: GainBuckets = { stEquity: 0, stSlab: 0, ltEquity: 0, ltOther: 0 };
    for (const s of sales.get(id) ?? []) if (keep(s.childId)) g[s.bucket] += s.gain;
    let fd = 0;
    let sav = 0;
    let exempt = 0;
    for (const x of interest.get(id) ?? []) {
      if (!keep(x.childId)) continue;
      const v = x[span];
      if (x.treatment === 'exempt') exempt += v;
      else if (x.kind === 'deposit') fd += v;
      else sav += v;
    }
    return { ...NO_INCOME, gains: g, fdInterest: fd, savingsInterest: sav, exemptInterest: exempt };
  };
  const paidOf = (
    id: string,
    span: 'soFar' | 'year',
    residency: Residency,
    set: PersonTaxSettings,
    treatyRate: number | null,
  ): TaxPaid => {
    const byBank: Record<string, number> = {};
    let sav = 0;
    for (const x of interest.get(id) ?? []) {
      if (x.treatment === 'exempt') continue;
      if (x.kind === 'deposit') byBank[x.bank] = (byBank[x.bank] ?? 0) + x[span];
      else sav += x[span];
    }
    return {
      tds: estimateTds(
        {
          residency,
          sales: (sales.get(id) ?? []).map((s) => ({ bucket: s.bucket, gain: s.gain })),
          fdInterestByBank: byBank,
          savingsInterest: sav,
        },
        i.tdsRates,
        rule.cess,
        treatyRate,
      ),
      advance: set.advancePaid,
      tdsActual: set.tdsActual,
    };
  };

  const drafts = adults.map((p) => {
    const set = i.settings(p.id);
    const residency = resOf(p.id);
    const found = residency === 'nri' && set.treaty ? i.treaties?.[set.treaty] : undefined;
    const treaty = found
      ? {
          code: set.treaty,
          name: found.name,
          interestRate: found.interestRate,
          tdsAtTreaty: set.treatyTds,
        }
      : null;
    const tdsRate = treaty?.tdsAtTreaty ? treaty.interestRate : null;
    const payer = {
      residency,
      regime: set.regime,
      deductions: set.deductions,
      carry: { stcl: set.carryStcl, ltcl: set.carryLtcl },
      treaty: found
        ? {
            name: found.name,
            interestRate: found.interestRate,
            fundGainsAbroad: found.fundGainsAbroad,
            gainsExempt: found.fundGainsAbroad && set.treatyGains,
          }
        : null,
    };
    const kids = [
      ...new Set(
        [
          ...(sales.get(p.id) ?? []).map((s) => s.childId),
          ...(interest.get(p.id) ?? []).map((x) => x.childId),
        ].filter((c): c is string => c !== null),
      ),
    ];
    const withOther = (inc0: TaxIncome): TaxIncome =>
      addIncome(inc0, { ...NO_INCOME, otherIncome: set.otherIncome, minors: kids.length });
    const yearIncome = withOther(incomeOf(p.id, 'year'));
    const soFar = computeIncomeTax(
      withOther(incomeOf(p.id, 'soFar')),
      payer,
      rule,
      paidOf(p.id, 'soFar', residency, set, tdsRate),
    )!;
    const yearPaid = paidOf(p.id, 'year', residency, set, tdsRate);
    // what the banks would hold back less on this year's interest at the treaty's rate
    const interestTds = (paid: TaxPaid) =>
      (paid.tds.fd_interest ?? 0) + (paid.tds.savings_interest ?? 0);
    const treatyTdsCut = treaty
      ? Math.max(
          0,
          interestTds(paidOf(p.id, 'year', residency, set, null)) -
            interestTds(paidOf(p.id, 'year', residency, set, treaty.interestRate)),
        )
      : 0;
    const year = computeIncomeTax(yearIncome, payer, rule, yearPaid)!;
    const otherRegime = computeIncomeTax(
      yearIncome,
      { ...payer, regime: set.regime === 'new' ? 'old' : 'new' },
      rule,
      yearPaid,
    );
    const advance = advancePlan({
      tax: year.tax,
      tds: year.tds,
      paid: set.advancePaid,
      fy: i.fy,
      today: i.today,
      floor: i.advanceFloor,
      rule: inc,
    });
    const mineSales = sales.get(p.id) ?? [];
    const mineInterest = interest.get(p.id) ?? [];
    return {
      p,
      payer,
      set,
      residency,
      treaty,
      treatyTdsCut,
      soFar,
      year,
      otherRegime,
      advance,
      mineSales,
      mineInterest,
      children: kids.map((id) => {
        const only = incomeOf(p.id, 'year', (c) => c === id);
        return {
          id,
          name: byId.get(id)?.name ?? '',
          adultOn: adultOn(byId.get(id)?.dob ?? null),
          income:
            only.gains.stEquity +
            only.gains.stSlab +
            only.gains.ltEquity +
            only.gains.ltOther +
            only.fdInterest +
            only.savingsInterest,
        };
      }),
    };
  });

  const minorsNow = i.people
    .filter((p) => minorOn(p.id, cutoff))
    .map((p) => ({ id: p.id, name: p.name, adultOn: adultOn(p.dob), parentId: parentOf(p.id) }));

  const people: PersonTax[] = drafts.map((d) => {
    const other = drafts.find(
      (o) => o.p.id !== d.p.id && (o.p.role === 'primary' || o.p.role === 'spouse'),
    );
    const h = i.harvest[d.p.id] ?? { unbookedLongGain: 0, standingLoss: 0 };
    return {
      ownerId: d.p.id,
      name: d.p.name,
      residency: d.residency,
      residencyFrom: d.set.residencyAsked ? 'answer' : d.set.residency ? 'earlier' : 'people',
      treaty: d.treaty,
      treatyTdsCut: d.treatyTdsCut,
      settings: d.set,
      soFar: d.soFar,
      year: d.year,
      otherRegime: d.otherRegime,
      advance: d.advance,
      advice: taxAdvice({
        rule,
        payer: d.payer,
        year: d.year,
        otherRegime: d.otherRegime,
        unbookedLongGain: h.unbookedLongGain,
        standingLoss: h.standingLoss,
        advance: d.advance,
        partner:
          other && (d.p.role === 'primary' || d.p.role === 'spouse')
            ? {
                name: other.p.name,
                nilBandLeft: other.year.nilBandLeft,
                marginalRate: other.year.marginalRate,
              }
            : null,
        // every minor taxed with this person, with or without income this year
        children: minorsNow
          .filter((m) => m.parentId === d.p.id)
          .map((m) => ({ name: m.name, adultOn: m.adultOn })),
        treaty: d.treaty
          ? {
              name: d.treaty.name,
              rate: d.treaty.interestRate,
              tdsAtTreaty: d.treaty.tdsAtTreaty,
              tdsCut: d.treatyTdsCut,
            }
          : null,
      }),
      sales: d.mineSales,
      interest: d.mineInterest,
      children: d.children,
      unknownCost: unknownCost.get(d.p.id) ?? 0,
      uncertainFunds: [...new Set(d.mineSales.filter((s) => !s.certain).map((s) => s.fund))],
      accountsToCheck: d.mineInterest.filter((x) => x.treatment === 'check').length,
    };
  });
  return { ...base, people, minors: minorsNow };
}
