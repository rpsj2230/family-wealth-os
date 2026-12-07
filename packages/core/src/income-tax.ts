/**
 * Indian income tax for one person and one financial year, from the income this app knows about: gains on fund sales, interest on
 * deposits and savings accounts, and any other income typed in Settings. It answers "how much tax so far, and from what" with one
 * line per source, takes off the tax already deducted or paid, and says what is still to pay or to come back.
 *
 * Rules
 *  - Every rate, slab, limit and date is data (`TaxRuleSet.income`, replaceable in Settings). Nothing is hard-coded here.
 *  - One person at a time. Allowances and losses never move between people; a minor's income is added to the parent's before
 *    this module is called (`clubMinor`).
 *  - A non-resident gets the slabs but not the rebate, and the nil band cannot be used against gains taxed at special rates.
 *  - A non-resident who lives in a treaty country may be taxed by the treaty or by the Act, whichever costs less: interest is
 *    worked out both ways (the Act's slabs against the treaty's flat rate on the gross amount, with no surcharge or cess) and
 *    the cheaper is used. The treaty's reading that fund gains are taxed only abroad is applied only when the person claims it.
 *  - Capital losses are set against gains only (a short-term loss against any gain, a long-term loss against long-term gains),
 *    never against interest. What is left is carried forward.
 *  - This is an estimate for planning, not a tax return. The assumptions are returned with the figures.
 *
 * Pure: no I/O.
 */
import type { IncomeRule, RegimeRule, Slab, TaxRuleSet } from './tax';

export type Residency = 'nri' | 'resident';
export type Regime = 'new' | 'old';

/** Gains realised in the year, by the way they are taxed. A loss is a negative number. */
export interface GainBuckets {
  /** equity funds sold within the short-term period: a flat rate */
  stEquity: number;
  /** gains taxed at the person's slab: debt funds, and other funds sold before they are long-term */
  stSlab: number;
  /** equity funds held long: a flat rate above the yearly allowance */
  ltEquity: number;
  /** international, gold and fund-of-funds units held long: a flat rate, no allowance */
  ltOther: number;
}

export interface TaxIncome {
  gains: GainBuckets;
  /** taxable interest on deposits and on savings accounts, before tax at source */
  fdInterest: number;
  savingsInterest: number;
  /** other taxable income in India typed in Settings (rent, salary, dividends) */
  otherIncome: number;
  /** interest that is not taxed in India (NRE and FCNR accounts of a non-resident): shown, never taxed */
  exemptInterest: number;
  /** minors whose income is inside these figures */
  minors?: number;
}

export interface TaxPayer {
  residency: Residency;
  regime: Regime;
  /** deductions claimed under the old regime (ignored under the new one) */
  deductions: number;
  /** losses brought forward from earlier years, as positive numbers */
  carry: { stcl: number; ltcl: number };
  /** the treaty of the country a non-resident lives in, when they use one */
  treaty?: PayerTreaty | null;
}

export interface PayerTreaty {
  name: string;
  /** the treaty's flat rate on gross interest */
  interestRate: number;
  /** the treaty can be read as taxing gains on fund units only abroad */
  fundGainsAbroad: boolean;
  /** the person claims that reading */
  gainsExempt: boolean;
}

/** What the treaty did to the year's tax. */
export interface TreatyEffect {
  name: string;
  interestRate: number;
  /** the tax under the Act alone, with no treaty */
  taxWithout: number;
  /** interest is taxed at the treaty's rate (it came out cheaper than the slabs) */
  interestAtTreaty: boolean;
  /** fund gains are left out of Indian tax, as claimed */
  gainsExempt: boolean;
  /** tax the treaty takes off this year: `taxWithout` less the tax charged */
  saving: number;
  /** tax that claiming the treaty on fund gains would take off, when it is not claimed (0 otherwise) */
  gainsPotential: number;
}

export type TaxLineKey =
  | 'equity_stcg'
  | 'equity_ltcg'
  | 'other_ltcg'
  | 'slab_gains'
  | 'fd_interest'
  | 'savings_interest'
  | 'other_income';

/** Tax already deducted at source, by the line it was deducted from, and tax paid in advance. */
export interface TaxPaid {
  tds: Partial<Record<TaxLineKey, number>>;
  advance: number;
  /** the figure from Form 26AS typed in Settings: it replaces the estimate above */
  tdsActual: number | null;
}

export interface TaxLine {
  key: TaxLineKey;
  /** what was earned or realised (a loss is negative) */
  income: number;
  /** what tax is charged on, after losses, the allowance and the nil band */
  taxable: number;
  /** the rate as a fraction; null when the line is taxed across several slabs */
  rate: number | null;
  /** tax on this line, with surcharge and cess */
  tax: number;
  /** tax already deducted from this line (an estimate unless a Form 26AS figure was typed in) */
  tds: number;
  /** the treaty decided this line: its flat rate, or not taxed in India at all */
  treaty?: 'rate' | 'exempt';
}

export interface TaxResult {
  regime: Regime;
  residency: Residency;
  lines: TaxLine[];
  exemptInterest: number;
  /** income taxed at slab rates, after deductions */
  slabIncome: number;
  /** all taxable income of the year, gains included (the figure the rebate and the surcharge look at) */
  totalIncome: number;
  /** tax before surcharge and cess, after the rebate */
  baseTax: number;
  rebate: number;
  surcharge: number;
  cess: number;
  /** tax for the year on the income above */
  tax: number;
  tds: number;
  /** true when `tds` is an estimate from the usual rates, false when it is the Form 26AS figure */
  tdsEstimated: boolean;
  advance: number;
  /** tax − tds − advance: positive is still to pay, negative comes back as a refund */
  net: number;
  /** what is left of the yearly allowance for long-term gains on equity funds */
  allowanceLeft: number;
  allowanceUsed: number;
  /** more income at slab rates that would still be taxed at nothing */
  nilBandLeft: number;
  /** the slab rate the next rupee of interest would be taxed at */
  marginalRate: number;
  /** losses left over, to carry to next year */
  lossCarried: { stcl: number; ltcl: number };
  /** the treaty's effect, for a non-resident who uses one */
  treaty: TreatyEffect | null;
  assumptions: string[];
}

const pos = (n: number) => (n > 0 ? n : 0);

/** Tax on `income` across the slabs. */
export function slabTax(income: number, slabs: Slab[]): number {
  let tax = 0;
  let floor = 0;
  for (const s of slabs) {
    const top = s.upTo ?? Infinity;
    if (income > floor) tax += (Math.min(income, top) - floor) * s.rate;
    floor = top;
    if (income <= floor) break;
  }
  return tax;
}

/** The rate the next rupee above `income` is taxed at. */
export function marginalRate(income: number, slabs: Slab[]): number {
  for (const s of slabs) if (s.upTo === null || income < s.upTo) return s.rate;
  return slabs[slabs.length - 1]?.rate ?? 0;
}

/** Income up to this amount is taxed at nothing (the top of the leading zero-rate slabs). */
export function nilBand(slabs: Slab[]): number {
  let top = 0;
  for (const s of slabs) {
    if (s.rate !== 0) break;
    top = s.upTo ?? Infinity;
  }
  return top;
}

const surchargeRate = (income: number, r: RegimeRule) =>
  [...r.surcharge]
    .sort((a, b) => a.above - b.above)
    .reduce((rate, s) => (income > s.above ? s.rate : rate), 0);

interface Settled {
  g: GainBuckets;
  lossOut: { stcl: number; ltcl: number };
}

/**
 * Losses against gains. This year's losses first, then those brought forward. A short-term loss is used against the short-term
 * buckets in the order given, then long-term gains without an allowance, then long-term equity gains; a long-term loss only
 * against long-term gains, those without an allowance first.
 */
function settle(
  g: GainBuckets,
  carry: { stcl: number; ltcl: number },
  stOrder: ('stEquity' | 'stSlab')[],
): Settled {
  const out: GainBuckets = {
    stEquity: pos(g.stEquity),
    stSlab: pos(g.stSlab),
    ltEquity: pos(g.ltEquity),
    ltOther: pos(g.ltOther),
  };
  const use = (loss: number, keys: (keyof GainBuckets)[]) => {
    let left = loss;
    for (const k of keys) {
      const take = Math.min(left, out[k]);
      out[k] -= take;
      left -= take;
    }
    return left;
  };
  const stKeys: (keyof GainBuckets)[] = [...stOrder, 'ltOther', 'ltEquity'];
  const ltKeys: (keyof GainBuckets)[] = ['ltOther', 'ltEquity'];
  const stNow = use(pos(-g.stEquity) + pos(-g.stSlab), stKeys);
  const ltNow = use(pos(-g.ltEquity) + pos(-g.ltOther), ltKeys);
  const stOld = use(pos(carry.stcl), stKeys);
  const ltOld = use(pos(carry.ltcl), ltKeys);
  return { g: out, lossOut: { stcl: stNow + stOld, ltcl: ltNow + ltOld } };
}

type Computed = Omit<
  TaxResult,
  'tds' | 'tdsEstimated' | 'advance' | 'net' | 'assumptions' | 'treaty'
>;

function compute(
  income: TaxIncome,
  payer: TaxPayer,
  rule: TaxRuleSet,
  inc: IncomeRule,
  stOrder: ('stEquity' | 'stSlab')[],
): Computed {
  const r = inc[payer.regime];
  const { g, lossOut } = settle(income.gains, payer.carry, stOrder);
  const minorOut = Math.min(
    (income.minors ?? 0) * r.minorExemption,
    pos(income.fdInterest) + pos(income.savingsInterest),
  );
  // income at slab rates: interest, other income and the gains taxed at slab, less the old regime's deductions
  const parts = {
    fd_interest: pos(income.fdInterest),
    savings_interest: pos(income.savingsInterest),
    other_income: pos(income.otherIncome),
    slab_gains: g.stSlab,
  };
  const slabGross = parts.fd_interest + parts.savings_interest + parts.other_income + g.stSlab;
  const deductions =
    Math.min(slabGross, (payer.regime === 'old' ? pos(payer.deductions) : 0) + minorOut) || 0;
  const slabIncome = slabGross - deductions;

  // a resident may use what is left of the nil band against gains at special rates, the highest rate first
  let room = payer.residency === 'resident' ? pos(nilBand(r.slabs) - slabIncome) : 0;
  const shelter = (amount: number) => {
    const take = Math.min(room, amount);
    room -= take;
    return amount - take;
  };
  const eq = rule.equity;
  const order: ('st' | 'other' | 'lt')[] =
    eq.stcgRate >= inc.otherLong.rate ? ['st', 'other', 'lt'] : ['other', 'st', 'lt'];
  let taxSt = g.stEquity;
  let taxOther = g.ltOther;
  const allowanceUsed = Math.min(g.ltEquity, eq.ltcgExemption);
  let taxLt = g.ltEquity - allowanceUsed;
  for (const k of order) {
    if (k === 'st') taxSt = shelter(taxSt);
    else if (k === 'other') taxOther = shelter(taxOther);
    else taxLt = shelter(taxLt);
  }

  const totalIncome = slabIncome + g.stEquity + g.ltOther + g.ltEquity;
  let slab = slabTax(slabIncome, r.slabs);
  let stTax = taxSt * eq.stcgRate;
  let otherTax = taxOther * inc.otherLong.rate;
  const ltTax = taxLt * eq.ltcgRate;

  // the rebate: residents only, by total income
  let rebate = 0;
  if (payer.residency === 'resident') {
    if (totalIncome <= r.rebateLimit) {
      const covered = slab + (r.rebateOnSpecialRates ? stTax + otherTax : 0);
      rebate = Math.min(r.rebateMax, covered);
      const fromSlab = Math.min(rebate, slab);
      slab -= fromSlab;
      if (r.rebateOnSpecialRates) {
        let left = rebate - fromSlab;
        const a = Math.min(left, stTax);
        stTax -= a;
        left -= a;
        otherTax -= Math.min(left, otherTax);
      }
    } else if (r.rebateMarginalRelief && slab > totalIncome - r.rebateLimit) {
      const capped = Math.max(0, totalIncome - r.rebateLimit);
      rebate = slab - capped;
      slab = capped;
    }
  }

  // surcharge by total income; on gains at special rates it stops at the cap, and so does the rest unless the income without
  // those gains is itself in a higher band
  const sAll = surchargeRate(totalIncome, r);
  const sGains = Math.min(sAll, inc.gainsSurchargeCap);
  const sSlab = Math.max(sGains, surchargeRate(slabIncome, r));
  const baseTax = slab + stTax + otherTax + ltTax;
  const surcharge = slab * sSlab + (stTax + otherTax + ltTax) * sGains;
  const cess = (baseTax + surcharge) * rule.cess;
  const withAll = (tax: number, s: number) => tax * (1 + s) * (1 + rule.cess);

  const share = (part: number) => (slabGross > 0 ? part / slabGross : 0);
  const slabLine = (key: keyof typeof parts, gross: number): TaxLine => ({
    key,
    income: gross,
    taxable: parts[key] - deductions * share(parts[key]),
    rate: null,
    tax: withAll(slab * share(parts[key]), sSlab),
    tds: 0,
  });
  const lines: TaxLine[] = [
    {
      key: 'equity_stcg',
      income: income.gains.stEquity,
      taxable: taxSt,
      rate: eq.stcgRate,
      tax: withAll(stTax, sGains),
      tds: 0,
    },
    {
      key: 'equity_ltcg',
      income: income.gains.ltEquity,
      taxable: taxLt,
      rate: eq.ltcgRate,
      tax: withAll(ltTax, sGains),
      tds: 0,
    },
    {
      key: 'other_ltcg',
      income: income.gains.ltOther,
      taxable: taxOther,
      rate: inc.otherLong.rate,
      tax: withAll(otherTax, sGains),
      tds: 0,
    },
    slabLine('slab_gains', income.gains.stSlab),
    slabLine('fd_interest', income.fdInterest),
    slabLine('savings_interest', income.savingsInterest),
    slabLine('other_income', income.otherIncome),
  ];
  return {
    regime: payer.regime,
    residency: payer.residency,
    lines,
    exemptInterest: income.exemptInterest,
    slabIncome,
    totalIncome,
    baseTax,
    rebate,
    surcharge,
    cess,
    tax: baseTax + surcharge + cess,
    allowanceLeft: eq.ltcgExemption - allowanceUsed,
    allowanceUsed,
    nilBandLeft: pos(nilBand(r.slabs) - slabIncome),
    marginalRate: marginalRate(slabIncome, r.slabs),
    lossCarried: lossOut,
  };
}

/**
 * The year's tax for one person. Returns null when the year has no income rule (an old fixture, or a year before the built-in
 * rules), so a page says "rules missing" instead of showing a quiet zero.
 */
export function computeIncomeTax(
  income: TaxIncome,
  payer: TaxPayer,
  rule: TaxRuleSet | null,
  paid: TaxPaid = { tds: {}, advance: 0, tdsActual: null },
): TaxResult | null {
  const inc = rule?.income;
  if (!rule || !inc) return null;
  // a short-term loss may go against either kind of short-term gain first: the cheaper way is taken
  const pick = (x: TaxIncome): Computed => {
    const a = compute(x, payer, rule, inc, ['stEquity', 'stSlab']);
    const b = compute(x, payer, rule, inc, ['stSlab', 'stEquity']);
    return b.tax < a.tax ? b : a;
  };
  const treatyOf = payer.residency === 'nri' ? (payer.treaty ?? null) : null;
  const noGains: GainBuckets = { stEquity: 0, stSlab: 0, ltEquity: 0, ltOther: 0 };
  /** the year with the treaty applied as asked: fund gains left out when claimed, interest the cheaper of the two ways */
  const withTreaty = (t: PayerTreaty, gainsOut: boolean): { r: Computed; atRate: boolean } => {
    const base = gainsOut ? { ...income, gains: noGains } : income;
    let r = pick(base);
    let atRate = false;
    const interest = pos(base.fdInterest) + pos(base.savingsInterest);
    if (interest > 0) {
      const rest = pick({ ...base, fdInterest: 0, savingsInterest: 0 });
      const flat = interest * t.interestRate;
      if (rest.tax + flat < r.tax - 0.5) {
        atRate = true;
        const flatLine = (l: TaxLine, amount: number): TaxLine => ({
          ...l,
          income: amount,
          taxable: pos(amount),
          rate: t.interestRate,
          tax: pos(amount) * t.interestRate,
          treaty: 'rate',
        });
        r = {
          ...rest,
          lines: rest.lines.map((l) =>
            l.key === 'fd_interest'
              ? flatLine(l, base.fdInterest)
              : l.key === 'savings_interest'
                ? flatLine(l, base.savingsInterest)
                : l,
          ),
          totalIncome: rest.totalIncome + interest,
          baseTax: rest.baseTax + flat,
          tax: rest.tax + flat,
        };
      }
    }
    if (gainsOut) {
      const shown: Partial<Record<TaxLineKey, number>> = {
        equity_stcg: income.gains.stEquity,
        equity_ltcg: income.gains.ltEquity,
        other_ltcg: income.gains.ltOther,
        slab_gains: income.gains.stSlab,
      };
      r = {
        ...r,
        lines: r.lines.map((l) =>
          l.key in shown
            ? { ...l, income: shown[l.key] ?? 0, taxable: 0, tax: 0, treaty: 'exempt' as const }
            : l,
        ),
      };
    }
    return { r, atRate };
  };
  const plain = pick(income);
  let best = plain;
  let treaty: TreatyEffect | null = null;
  if (treatyOf) {
    const used = withTreaty(treatyOf, treatyOf.gainsExempt);
    best = used.r;
    const couldClaim = treatyOf.fundGainsAbroad && !treatyOf.gainsExempt;
    treaty = {
      name: treatyOf.name,
      interestRate: treatyOf.interestRate,
      taxWithout: plain.tax,
      interestAtTreaty: used.atRate,
      gainsExempt: treatyOf.gainsExempt,
      saving: pos(plain.tax - best.tax),
      gainsPotential: couldClaim ? pos(best.tax - withTreaty(treatyOf, true).r.tax) : 0,
    };
  }
  const lines = best.lines.map((l) => ({ ...l, tds: pos(paid.tds[l.key] ?? 0) }));
  const estimate = lines.reduce((s, l) => s + l.tds, 0);
  const tds = paid.tdsActual ?? estimate;
  const r = inc[payer.regime];
  const assumptions = [
    payer.residency === 'nri'
      ? 'Taxed as a non-resident: the slabs apply to interest and other income, there is no rebate, and the nil band cannot be used against fund gains taxed at special rates.'
      : 'Taxed as a resident: what is left of the nil band is used against fund gains, and the rebate applies when total income is within its limit.',
    payer.regime === 'new'
      ? 'New tax regime: no deductions are counted.'
      : 'Old tax regime: the deductions typed in Settings are counted; the higher nil bands for people aged 60 and over are not.',
    'Losses on funds are set against gains only, never against interest. What is left over is carried forward if the return is filed on time.',
    ...(treaty
      ? [
          treaty.interestAtTreaty
            ? `Interest is taxed at the ${treaty.name} treaty’s rate on the gross amount, with no surcharge or cess, because that costs less than the slabs this year. A treaty needs a tax residency certificate for the year and the treaty form filed with the return.`
            : `The ${treaty.name} treaty is not used for interest in the return: the slabs cost less this year. It still lowers what a bank deducts once the bank has the tax residency certificate and the treaty form.`,
          ...(treaty.gainsExempt
            ? [
                `Gains on fund units are left out of Indian tax under the ${treaty.name} treaty, as claimed in “Your details”. A tribunal has accepted this reading; the tax department can still dispute it, so confirm it with a tax adviser before filing.`,
              ]
            : []),
        ]
      : []),
    ...(surchargeRate(best.totalIncome, r) > 0
      ? [
          'Surcharge is added; the marginal relief just above each surcharge limit is not worked out.',
        ]
      : []),
    paid.tdsActual === null
      ? 'Tax deducted at source is estimated from the usual rates. Type the Form 26AS figure in “Your details” to use the real one.'
      : 'Tax deducted at source is the Form 26AS figure typed in “Your details”.',
  ];
  return {
    ...best,
    lines,
    treaty,
    tds,
    tdsEstimated: paid.tdsActual === null,
    advance: pos(paid.advance),
    net: best.tax - tds - pos(paid.advance),
    assumptions,
  };
}

// -------------------------------------------------------------------------------------------------
// Tax deducted at source: the usual rates
// -------------------------------------------------------------------------------------------------
export interface TdsRates {
  /** a non-resident: on NRO interest, and on fund gains by kind, each before cess */
  nriInterest: number;
  nriStcg: number;
  nriLtcg: number;
  nriOtherGains: number;
  /** a resident: on deposit interest, once one bank's interest for the year is above the floor */
  residentInterest: number;
  residentInterestFloor: number;
}

export interface TdsInput {
  residency: Residency;
  /** each sale's gain by bucket: tax is deducted sale by sale, with no netting of losses */
  sales: { bucket: keyof GainBuckets; gain: number }[];
  /** taxable deposit interest by bank */
  fdInterestByBank: Record<string, number>;
  savingsInterest: number;
}

/**
 * The tax a bank and a fund house are expected to have deducted, by line. With `treatyInterestRate`, a non-resident's banks
 * deduct at the treaty's rate on interest (no cess on top) instead of the usual one.
 */
export function estimateTds(
  i: TdsInput,
  rates: TdsRates,
  cess: number,
  treatyInterestRate: number | null = null,
): TaxPaid['tds'] {
  if (i.residency === 'resident') {
    const fd = Object.values(i.fdInterestByBank)
      .filter((v) => v > rates.residentInterestFloor)
      .reduce((a, v) => a + v * rates.residentInterest, 0);
    return { fd_interest: fd };
  }
  const up = 1 + cess;
  const onInterest = treatyInterestRate ?? rates.nriInterest * up;
  const by = (bucket: keyof GainBuckets, rate: number) =>
    i.sales
      .filter((s) => s.bucket === bucket && s.gain > 0)
      .reduce((a, s) => a + s.gain * rate * up, 0);
  return {
    equity_stcg: by('stEquity', rates.nriStcg),
    equity_ltcg: by('ltEquity', rates.nriLtcg),
    other_ltcg: by('ltOther', rates.nriLtcg),
    slab_gains: by('stSlab', rates.nriOtherGains),
    fd_interest: Object.values(i.fdInterestByBank).reduce((a, v) => a + pos(v), 0) * onInterest,
    savings_interest: pos(i.savingsInterest) * onInterest,
  };
}

// -------------------------------------------------------------------------------------------------
// Advance tax
// -------------------------------------------------------------------------------------------------
export interface AdvanceStep {
  due: string;
  /** the share of the year's tax to have paid by this date */
  share: number;
  /** tax to have paid by this date, after tax at source */
  target: number;
  /** still to pay by this date */
  toPay: number;
  past: boolean;
}

export interface AdvancePlan {
  /** the year's tax after tax at source */
  liability: number;
  /** advance tax applies: the liability reaches the floor */
  applies: boolean;
  steps: AdvanceStep[];
  /** the next date with something to pay, if any */
  next: AdvanceStep | null;
}

/**
 * The dates advance tax falls due, from the year's expected tax after tax at source. Below the floor none is due and the tax is
 * paid with the return.
 */
export function advancePlan(args: {
  /** the whole year's expected tax and the tax at source expected on it */
  tax: number;
  tds: number;
  paid: number;
  fy: string;
  today: string;
  floor: number;
  rule: IncomeRule;
}): AdvancePlan {
  const liability = pos(args.tax - args.tds);
  const y = Number(args.fy.slice(0, 4));
  const steps = args.rule.advance.map((s): AdvanceStep => {
    const month = Number(s.due.slice(0, 2));
    const due = `${month >= 4 ? y : y + 1}-${s.due}`;
    const target = liability * s.share;
    return { due, share: s.share, target, toPay: pos(target - args.paid), past: due < args.today };
  });
  const applies = liability >= args.floor && liability > 0;
  return {
    liability,
    applies,
    steps,
    next: applies ? (steps.find((s) => !s.past && s.toPay > 0) ?? null) : null,
  };
}

// -------------------------------------------------------------------------------------------------
// Minors
// -------------------------------------------------------------------------------------------------
/** The day a person turns 18; null when the date of birth is not known. */
export function adultOn(dob: string | null): string | null {
  if (!dob || !/^\d{4}-\d{2}-\d{2}$/.test(dob)) return null;
  const y = Number(dob.slice(0, 4)) + 18;
  const md = dob.slice(5);
  // born on 29 February: the birthday in a common year is taken as 1 March
  const leap = (n: number) => (n % 4 === 0 && n % 100 !== 0) || n % 400 === 0;
  return md === '02-29' && !leap(y) ? `${y}-03-01` : `${y}-${md}`;
}

/** Is the person a minor on that day? Without a date of birth, the "minor" tick in Settings decides. */
export function isMinorOn(day: string, dob: string | null, flag: boolean): boolean {
  const a = adultOn(dob);
  return a ? day < a : flag;
}

export const addIncome = (a: TaxIncome, b: TaxIncome): TaxIncome => ({
  gains: {
    stEquity: a.gains.stEquity + b.gains.stEquity,
    stSlab: a.gains.stSlab + b.gains.stSlab,
    ltEquity: a.gains.ltEquity + b.gains.ltEquity,
    ltOther: a.gains.ltOther + b.gains.ltOther,
  },
  fdInterest: a.fdInterest + b.fdInterest,
  savingsInterest: a.savingsInterest + b.savingsInterest,
  otherIncome: a.otherIncome + b.otherIncome,
  exemptInterest: a.exemptInterest + b.exemptInterest,
  minors: (a.minors ?? 0) + (b.minors ?? 0),
});

export const NO_INCOME: TaxIncome = {
  gains: { stEquity: 0, stSlab: 0, ltEquity: 0, ltOther: 0 },
  fdInterest: 0,
  savingsInterest: 0,
  otherIncome: 0,
  exemptInterest: 0,
  minors: 0,
};

export const incomeTotal = (i: TaxIncome) =>
  i.gains.stEquity +
  i.gains.stSlab +
  i.gains.ltEquity +
  i.gains.ltOther +
  i.fdInterest +
  i.savingsInterest +
  i.otherIncome;

// -------------------------------------------------------------------------------------------------
// What to do about it
// -------------------------------------------------------------------------------------------------
export type AdviceKey =
  | 'allowance'
  | 'allowance_used'
  | 'losses'
  | 'refund'
  | 'nil_band'
  | 'nre'
  | 'regime'
  | 'advance'
  | 'spread'
  | 'minor'
  | 'treaty'
  | 'treaty_tds'
  | 'treaty_gains'
  | 'treaty_interest'
  | 'short_term'
  | 'carry'
  | 'form15';

export interface Advice {
  key: AdviceKey;
  /** rupees a year this is worth, when it can be worked out */
  saving: number | null;
  /** numbers the page puts into the sentence */
  amount?: number;
  rate?: number;
  date?: string;
  name?: string;
  other?: Regime;
}

export interface AdviceInput {
  rule: TaxRuleSet;
  payer: TaxPayer;
  /** the whole year as it stands: realised gains so far, interest through 31 March */
  year: TaxResult;
  /** the same year under the other regime */
  otherRegime: TaxResult | null;
  /** long-term gains on equity funds not yet booked, and losses standing on funds, from the harvest planner */
  unbookedLongGain: number;
  standingLoss: number;
  advance: AdvancePlan;
  /** the other adult: their room at no tax and their rate on the next rupee of interest */
  partner: { name: string; nilBandLeft: number; marginalRate: number } | null;
  /** children whose income is taxed with this person, and the day each turns 18 (null when unknown) */
  children: { name: string; adultOn: string | null }[];
  /**
   * The treaty the person uses, whether the banks already deduct at its rate, and how much less they would deduct from this
   * year's interest at that rate than at the usual one.
   */
  treaty?: { name: string; rate: number; tdsAtTreaty: boolean; tdsCut: number } | null;
}

/**
 * Ways to pay less tax this year, from the person's own figures, the most valuable first. Each one is a fact the page turns into a
 * sentence; none is advice to act without checking.
 */
export function taxAdvice(i: AdviceInput): Advice[] {
  const out: Advice[] = [];
  const y = i.year;
  const eq = i.rule.equity;
  const up = 1 + i.rule.cess;
  const line = (k: TaxLineKey) => y.lines.find((l) => l.key === k)!;
  const st = line('equity_stcg');
  const lt = line('equity_ltcg');
  const interestTax = line('fd_interest').tax + line('savings_interest').tax;
  const interest = line('fd_interest').income + line('savings_interest').income;

  // 1. the yearly allowance for long-term gains on equity funds
  if (y.allowanceLeft > 0 && i.unbookedLongGain > 0) {
    const amount = Math.min(y.allowanceLeft, i.unbookedLongGain);
    out.push({ key: 'allowance', amount, saving: amount * eq.ltcgRate * up });
  } else if (y.allowanceLeft <= 0 && lt.taxable > 0) {
    out.push({ key: 'allowance_used', amount: lt.taxable, saving: null, rate: eq.ltcgRate });
  }
  // 2. losses standing on funds against gains already taxed this year
  const taxedGains = st.tax + lt.tax + line('other_ltcg').tax + line('slab_gains').tax;
  if (taxedGains > 0 && i.standingLoss > 0) {
    const taxable = st.taxable + lt.taxable + line('other_ltcg').taxable;
    const amount = Math.min(i.standingLoss, taxable || i.standingLoss);
    const rate = st.taxable > 0 ? eq.stcgRate : eq.ltcgRate;
    out.push({ key: 'losses', amount, saving: Math.min(taxedGains, amount * rate * up) });
  }
  // 3. the other regime
  if (i.otherRegime && i.otherRegime.tax < y.tax - 1)
    out.push({ key: 'regime', saving: y.tax - i.otherRegime.tax, other: i.otherRegime.regime });
  // 4. interest taxed at slab while the other adult has room at no tax
  if (i.partner && interestTax > 0 && i.partner.nilBandLeft > 0 && interest > 0) {
    const amount = Math.min(i.partner.nilBandLeft, interest);
    out.push({
      key: 'spread',
      name: i.partner.name,
      amount,
      saving: interestTax * (amount / interest),
    });
  }
  // 5. a non-resident's interest above the nil band: NRE interest is not taxed
  if (i.payer.residency === 'nri' && interestTax > 0)
    out.push({ key: 'nre', amount: interest, saving: interestTax, rate: y.marginalRate });
  // 6. a refund comes back only through a return
  if (y.net < -1) out.push({ key: 'refund', amount: -y.net, saving: -y.net });
  // 7. advance tax
  if (i.advance.next)
    out.push({
      key: 'advance',
      amount: i.advance.next.toPay,
      date: i.advance.next.due,
      saving: null,
    });
  // 8. room left at no tax
  if (y.nilBandLeft > 0 && y.nilBandLeft !== Infinity)
    out.push({ key: 'nil_band', amount: y.nilBandLeft, saving: null });
  // 9. tax deducted on a non-resident's interest: a treaty rate
  const interestTds = line('fd_interest').tds + line('savings_interest').tds;
  if (i.payer.residency === 'nri' && !i.treaty && interestTds > 0)
    out.push({ key: 'treaty', amount: interestTds, saving: null });
  // 9a. the treaty is chosen but the banks still deduct at the usual rate
  if (i.treaty && !i.treaty.tdsAtTreaty && i.treaty.tdsCut > 1)
    out.push({
      key: 'treaty_tds',
      name: i.treaty.name,
      amount: i.treaty.tdsCut,
      rate: i.treaty.rate,
      saving: null,
    });
  // 9b. the treaty's reading on fund gains, not claimed
  if (y.treaty && y.treaty.gainsPotential > 1)
    out.push({
      key: 'treaty_gains',
      name: y.treaty.name,
      amount: y.treaty.gainsPotential,
      saving: y.treaty.gainsPotential,
    });
  // 9c. interest taxed at the treaty's rate because it costs less than the slabs
  if (y.treaty?.interestAtTreaty)
    out.push({
      key: 'treaty_interest',
      name: y.treaty.name,
      rate: y.treaty.interestRate,
      amount: interest,
      saving: null,
    });
  // 10. a resident with no tax to pay but tax deducted on interest
  if (i.payer.residency === 'resident' && y.tax < 1 && line('fd_interest').tds > 0)
    out.push({ key: 'form15', amount: line('fd_interest').tds, saving: line('fd_interest').tds });
  // 11. short-term gains taxed at the higher rate
  if (st.taxable > 0)
    out.push({ key: 'short_term', amount: st.taxable, rate: eq.stcgRate, saving: null });
  // 12. losses to carry forward
  const carried = y.lossCarried.stcl + y.lossCarried.ltcl;
  if (carried > 0) out.push({ key: 'carry', amount: carried, saving: null });
  // 13. children: taxed with the parent until 18, then on their own
  for (const c of i.children)
    out.push({
      key: 'minor',
      name: c.name,
      saving: null,
      ...(c.adultOn ? { date: c.adultOn } : {}),
    });
  return out.sort((a, b) => (b.saving ?? -1) - (a.saving ?? -1));
}
