/**
 * Words and tables for the "Tax so far" view and its downloads. The figures come from `buildTaxEstimate` (@fwos/core); this file
 * only names them, turns each piece of advice into a sentence, and lays the same figures out in the order of the income-tax
 * return's schedules. Pure: no database, no React.
 */
import {
  classifyGains,
  formatInr,
  shortDate,
  type Advice,
  type AppConfig,
  type GainBuckets,
  type PersonTax,
  type ReportTable,
  type TaxEstimate,
  type TaxLine,
  type TaxLineKey,
  type TaxResult,
  type TaxRuleSet,
} from '@fwos/core';

const inr = (n: number) => formatInr(Math.round(n));
const pct = (r: number) => `${Math.round(r * 1000) / 10}%`;

export const LINE_LABEL: Record<TaxLineKey, { label: string; group: string }> = {
  equity_stcg: { label: 'Equity funds sold within a year (short-term)', group: 'Mutual funds' },
  equity_ltcg: { label: 'Equity funds held over a year (long-term)', group: 'Mutual funds' },
  other_ltcg: {
    label: 'Gold, international and other funds held long (long-term)',
    group: 'Mutual funds',
  },
  slab_gains: { label: 'Debt funds and other short-term fund gains', group: 'Mutual funds' },
  fd_interest: { label: 'Interest on fixed deposits', group: 'Deposits' },
  savings_interest: { label: 'Interest on savings accounts', group: 'Accounts' },
  other_income: { label: 'Other income in India', group: 'Other' },
};

export const LINE_ORDER: TaxLineKey[] = [
  'equity_stcg',
  'equity_ltcg',
  'other_ltcg',
  'slab_gains',
  'fd_interest',
  'savings_interest',
  'other_income',
];

/** The treaties in Settings as the choices of the "Your details" form. */
export const treatyChoices = (treaties: AppConfig['incomeTax']['treaties']) =>
  Object.entries(treaties)
    .map(([code, t]) => ({
      code,
      name: t.name,
      interestRate: t.interestRate,
      fundGainsAbroad: t.fundGainsAbroad,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

/** How a line is taxed, in a few words. `treaty` names the country whose treaty decided the line. */
export function lineHow(l: TaxLine, rule: TaxRuleSet, treaty: string | null = null): string {
  const under = treaty ? `${treaty} treaty` : 'tax treaty';
  if (l.treaty === 'exempt') return `not taxed in India: ${under}, as claimed`;
  if (l.treaty === 'rate') return `${pct(l.rate ?? 0)} of the gross amount: ${under}`;
  if (l.key === 'equity_ltcg')
    return `${pct(l.rate ?? 0)} above the first ${inr(rule.equity.ltcgExemption)} a year`;
  if (l.rate !== null) return `${pct(l.rate)} flat`;
  return 'slab rates';
}

/** The lines worth a row: anything earned, taxed or deducted in either span. */
export function shownLines(soFar: TaxResult, year: TaxResult): TaxLineKey[] {
  const has = (r: TaxResult, k: TaxLineKey) => {
    const l = r.lines.find((x) => x.key === k)!;
    return Math.abs(l.income) >= 0.5 || l.tax >= 0.5 || l.tds >= 0.5;
  };
  return LINE_ORDER.filter((k) => has(soFar, k) || has(year, k));
}

export interface AdviceWords {
  key: string;
  title: string;
  text: string;
  /** "saves about ₹…" when it can be worked out */
  saving: string | null;
  href?: string;
}

/** One piece of advice as a heading and a sentence or two. Amounts come from the person's own figures and the year's rules. */
export function adviceWords(
  a: Advice,
  ctx: { rule: TaxRuleSet; fyEnd: string; nri: boolean },
): AdviceWords {
  const eq = ctx.rule.equity;
  const amount = inr(a.amount ?? 0);
  const end = shortDate(ctx.fyEnd);
  const saving = a.saving !== null && a.saving >= 1 ? `about ${inr(a.saving)}` : null;
  const allowance = inr(eq.ltcgExemption);
  const w = (title: string, text: string, href?: string): AdviceWords => ({
    key: a.key,
    title,
    text,
    saving,
    ...(href ? { href } : {}),
  });
  switch (a.key) {
    case 'allowance':
      return w(
        'Use the rest of this year’s tax-free allowance on fund gains',
        `${amount} of long-term gains on equity funds can still be booked at no tax before ${end}. Selling and buying back raises the cost on record, so that gain is not taxed later either. “What to sell” lists the funds and the units.${ctx.nri ? ' As a non-resident the fund house still deducts tax on the sale; it comes back when you file.' : ''}`,
        '/tax?tab=harvest',
      );
    case 'allowance_used':
      return w(
        `The ${allowance} allowance is used up`,
        `${amount} of long-term gains is already taxed at ${pct(a.rate ?? eq.ltcgRate)} this year. A further sale that can wait until after ${end} starts next year’s allowance instead.`,
      );
    case 'losses':
      return w(
        'Set losses against the gains already taxed',
        `Some funds stand at a loss. Booking up to ${amount} of it before ${end} is set against this year’s taxed gains. A loss saves most against short-term gains (taxed at ${pct(eq.stcgRate)}); against long-term gains it helps only once they are above ${allowance}, because losses are used before the allowance. The loss section of “What to sell” has the detail.`,
        '/tax?tab=harvest',
      );
    case 'regime':
      return w(
        `The ${a.other === 'old' ? 'old' : 'new'} tax regime would cost less this year`,
        'Change the regime under “Your details” to see every figure under it. The choice is made each year when the return is filed.',
      );
    case 'spread':
      return w(
        `${a.name} has room at no tax`,
        `${a.name} can still earn ${amount} this year before any tax, while your interest is taxed. New deposits from ${a.name}’s own money are better held in ${a.name}’s name. Income from money given to a husband or wife is still taxed in the giver’s hands, so this works only with each person’s own money.`,
      );
    case 'nre':
      return w(
        'Interest above the tax-free band is taxed; NRE interest is not',
        `${amount} of taxable interest takes your income past the band taxed at nothing, and the next rupee is taxed at ${pct(a.rate ?? 0)}. Interest on NRE deposits is not taxed in India, so money that qualifies for an NRE account earns more after tax there than in an NRO one.`,
      );
    case 'refund':
      return w(
        'A refund is due, and it needs a return',
        `${amount} more was deducted at source than the tax due for the year. It comes back only by filing a return for this year; the Refunds tab keeps track of it.`,
        '/tax?tab=refunds',
      );
    case 'advance':
      return w(
        `Advance tax: ${amount} by ${a.date ? shortDate(a.date) : 'the next date'}`,
        'The year’s tax, after what is deducted at source, is large enough for advance tax. Paying by each date avoids interest; gains made later in the year can be paid for at the next date.',
      );
    case 'nil_band':
      return w(
        'Room left at no tax',
        `${amount} more of interest or debt-fund gains this year would still be taxed at nothing.${ctx.nri ? ' A bank still deducts tax from NRO interest; the return brings it back.' : ''}`,
      );
    case 'treaty':
      return w(
        'A tax treaty can lower what the bank deducts',
        `About ${amount} is deducted from NRO interest this year. If the country you live in has a tax treaty with India, the bank can deduct at the treaty’s rate, so less is held back until the refund. Name the country under “Your details” to see what it changes.`,
      );
    case 'treaty_tds':
      return w(
        `Give your banks the ${a.name} treaty papers: about ${amount} less is held back`,
        `Your banks deduct tax from NRO interest at the usual non-resident rate. Under the India–${a.name} treaty the most they may deduct is ${pct(a.rate ?? 0)} of the interest, with no cess on top, which is about ${amount} less on this year’s interest. Each bank needs your tax residency certificate from ${a.name} for the year, the treaty form (Form 10F, filed on the income-tax website; it carries a new number under the new Act) and its own declaration. The tax for the year does not change: less is deducted, so less has to come back as a refund. Tick the box under “Your details” once the banks have the papers.`,
      );
    case 'treaty_gains':
      return w(
        `The ${a.name} treaty may take fund gains out of Indian tax`,
        `The treaty taxes gains on property other than shares and land only in the country you live in, and units of a mutual fund are not shares. A tribunal accepted this for a Singapore resident in 2025 (Mumbai); a higher court has not ruled and the tax department can still dispute it. Claimed, it would take about ${amount} off this year’s tax; the fund house still deducts tax on each sale, which then comes back as a refund. It needs the tax residency certificate and the treaty form with the return. Ask a tax adviser first; to see the figures that way, tick the claim under “Your details”.`,
      );
    case 'treaty_interest':
      return w(
        `Interest is taxed at the ${a.name} treaty’s ${pct(a.rate ?? 0)}`,
        `On ${amount} of interest this year the treaty’s flat rate costs less than the slabs, so the figures use it. In the return the interest is shown as income taxed at a treaty rate, with the country, the article and the tax residency certificate.`,
      );
    case 'form15':
      return w(
        'No tax is due, yet the bank deducts some',
        `About ${amount} is deducted from deposit interest although no tax is due. A resident can give the bank a declaration (Form 121, earlier 15G or 15H) so that nothing is deducted.`,
      );
    case 'short_term':
      return w(
        'Short-term gains are taxed at the higher rate',
        `${amount} of gains on equity fund units held a year or less is taxed at ${pct(a.rate ?? eq.stcgRate)}. Units held for more than ${eq.holdingMonthsLong} months are taxed at ${pct(eq.ltcgRate)} and share the ${allowance} allowance; a fund’s page shows the age of every purchase before you sell.`,
      );
    case 'carry':
      return w(
        'Losses to carry forward',
        `${amount} of losses has no gain to meet this year. It can be set against gains of the next eight years, but only if this year’s return is filed by its due date.`,
      );
    case 'minor':
      return w(
        `${a.name} is taxed with you until ${a.date ? shortDate(a.date) : 'the 18th birthday'}`,
        `A child’s income is added to a parent’s. From ${a.date ? shortDate(a.date) : 'the 18th birthday (add the date of birth in Settings to see the day)'} ${a.name} is a taxpayer alone, with a tax-free band and a ${allowance} allowance of their own: gains on ${a.name}’s funds booked from that day use ${a.name}’s allowances, not yours.`,
      );
    default:
      return w('', '');
  }
}

// ------------------------------------------------------------------------------------------------
// The same figures in the order of the return's schedules
// ------------------------------------------------------------------------------------------------
/** The five windows the return asks capital gains to be split into (they follow the advance-tax dates). */
export const GAIN_WINDOWS = [
  'Up to 15 Jun',
  '16 Jun to 15 Sep',
  '16 Sep to 15 Dec',
  '16 Dec to 15 Mar',
  '16 to 31 Mar',
];

export function gainWindow(soldOn: string): number {
  const md = soldOn.slice(5);
  if (md <= '03-15') return 3;
  if (md <= '03-31') return 4;
  if (md <= '06-15') return 0;
  if (md <= '09-15') return 1;
  if (md <= '12-15') return 2;
  return 3;
}

const BUCKET: Record<keyof GainBuckets, { label: string; schedule: string }> = {
  stEquity: {
    label: 'Short-term, equity funds (flat rate)',
    schedule: 'Schedule CG, part A: equity-oriented fund units on which STT is paid',
  },
  stSlab: {
    label: 'Short-term, taxed at slab rates (debt and other funds)',
    schedule: 'Schedule CG, part A: other assets, at applicable rates',
  },
  ltEquity: {
    label: 'Long-term, equity funds',
    schedule:
      'Schedule 112A (resident) or Schedule 115AD(1)(b)(iii) (non-resident), carried to Schedule CG, part B',
  },
  ltOther: {
    label: 'Long-term, other funds (flat rate, no allowance)',
    schedule: 'Schedule CG, part B: other assets',
  },
};
const BUCKETS: (keyof GainBuckets)[] = ['stEquity', 'stSlab', 'ltEquity', 'ltOther'];

/**
 * One person's year as sheets that follow the return: the computation, then each schedule's figures in the return's own words, then
 * the sale-by-sale and account-by-account detail behind them. Amounts are whole rupees.
 */
export function taxReturnTables(
  p: PersonTax,
  e: TaxEstimate,
  rule: TaxRuleSet,
  names: Record<string, string>,
): ReportTable[] {
  const r = p.year;
  const line = (k: TaxLineKey) => r.lines.find((l) => l.key === k)!;
  const money = (n: number) => Math.round(n);
  const sumBucket = (b: keyof GainBuckets) => {
    const set = p.sales.filter((s) => s.bucket === b);
    return {
      sale: set.reduce((a, s) => a + s.proceeds, 0),
      cost: set.reduce((a, s) => a + s.costUsed, 0),
      gain: set.reduce((a, s) => a + s.gain, 0),
      count: set.length,
    };
  };
  const two = [
    { key: 'item', label: 'Item', kind: 'text' as const },
    { key: 'where', label: 'Where it goes in the return', kind: 'text' as const },
    { key: 'amount', label: 'Amount (₹)', kind: 'money' as const },
  ];
  const interestOf = (kind: 'deposit' | 'savings', treatment: 'taxed' | 'exempt') =>
    p.interest
      .filter((x) => x.kind === kind && (treatment === 'exempt') === (x.treatment === 'exempt'))
      .reduce((a, x) => a + x.year, 0);

  const computation: ReportTable = {
    id: 'computation',
    title: `Computation ${e.fy}`,
    note: `${p.name}, ${p.residency === 'nri' ? 'non-resident' : 'resident'}${p.treaty ? ` living in ${p.treaty.name} (treaty with India)` : ''}, ${r.regime} regime. An estimate from this app's records${e.partialYear ? ', with interest run to 31 March and the sales made so far' : ''}. Check every figure against the bank certificates and Form 26AS before filing.`,
    columns: two,
    rows: [
      {
        item: 'Interest on savings accounts',
        where: 'Schedule OS: interest from savings bank',
        amount: money(line('savings_interest').income),
      },
      {
        item: 'Interest on fixed deposits',
        where: 'Schedule OS: interest from deposits',
        amount: money(line('fd_interest').income),
      },
      {
        item: 'Other income in India',
        where: 'Its own schedule (salary, house property or other sources)',
        amount: money(line('other_income').income),
      },
      ...BUCKETS.map((b) => ({
        item: `Capital gains: ${BUCKET[b].label}`,
        where: BUCKET[b].schedule,
        amount: money(sumBucket(b).gain),
      })),
      {
        item: 'Long-term equity gains inside the yearly allowance',
        where: 'Not taxed',
        amount: money(r.allowanceUsed),
      },
      {
        item: 'Losses carried to next year: short-term',
        where: 'Schedule CFL',
        amount: money(r.lossCarried.stcl),
      },
      {
        item: 'Losses carried to next year: long-term',
        where: 'Schedule CFL',
        amount: money(r.lossCarried.ltcl),
      },
      ...(r.treaty?.interestAtTreaty
        ? [
            {
              item: `Interest taxed at the ${r.treaty.name} treaty rate (${pct(r.treaty.interestRate)} of the gross amount)`,
              where:
                'Schedule OS: income chargeable at a treaty rate (country, article, rate, tax residency certificate); Schedule SI',
              amount: money(line('fd_interest').income + line('savings_interest').income),
            },
          ]
        : []),
      ...(r.treaty?.gainsExempt
        ? [
            {
              item: `Fund gains claimed as not taxable in India under the ${r.treaty.name} treaty`,
              where:
                'Schedule CG: the rows for gains not chargeable to tax in India under a treaty (with the tax residency certificate)',
              amount: money(BUCKETS.reduce((a, b) => a + sumBucket(b).gain, 0)),
            },
          ]
        : []),
      ...(r.treaty
        ? [
            {
              item: `Tax the ${r.treaty.name} treaty takes off this year`,
              where: 'For information (tax under the Act alone, less the tax above)',
              amount: money(r.treaty.saving),
            },
          ]
        : []),
      { item: 'Income taxed at slab rates', where: 'Part B-TI', amount: money(r.slabIncome) },
      { item: 'Total income', where: 'Part B-TI', amount: money(r.totalIncome) },
      { item: 'Rebate', where: 'Part B-TTI', amount: money(r.rebate) },
      { item: 'Tax before surcharge and cess', where: 'Part B-TTI', amount: money(r.baseTax) },
      { item: 'Surcharge', where: 'Part B-TTI', amount: money(r.surcharge) },
      { item: 'Health and education cess', where: 'Part B-TTI', amount: money(r.cess) },
      { item: 'Tax for the year', where: 'Part B-TTI', amount: money(r.tax) },
      {
        item: r.tdsEstimated
          ? 'Tax deducted at source (estimated)'
          : 'Tax deducted at source (Form 26AS figure)',
        where: 'Schedule TDS',
        amount: money(r.tds),
      },
      { item: 'Advance tax paid', where: 'Schedule IT', amount: money(r.advance) },
      {
        item: r.net >= 0 ? 'Still to pay' : 'Refund due',
        where: 'Part B-TTI',
        amount: money(Math.abs(r.net)),
      },
      {
        item: 'Interest not taxed in India (NRE, FCNR)',
        where: 'Schedule EI: exempt income',
        amount: money(r.exemptInterest),
      },
    ],
  };

  const special: ReportTable = {
    id: 'special',
    title: 'Schedule SI special rates',
    note: 'Income taxed at a flat rate, with the tax before surcharge and cess.',
    columns: [
      { key: 'kind', label: 'Income', kind: 'text' },
      { key: 'rate', label: 'Rate', kind: 'pct' },
      { key: 'income', label: 'Taxable income (₹)', kind: 'money' },
      { key: 'tax', label: 'Tax (₹)', kind: 'money' },
    ],
    rows: (['equity_stcg', 'equity_ltcg', 'other_ltcg'] as TaxLineKey[]).map((k) => ({
      kind: LINE_LABEL[k].label,
      rate: line(k).rate ?? 0,
      income: money(line(k).taxable),
      tax: money(line(k).taxable * (line(k).rate ?? 0)),
    })),
  };

  const gains: ReportTable = {
    id: 'gains',
    title: 'Schedule CG capital gains',
    note: 'Each kind of gain with its sale value and cost, then split by the date of sale into the five windows the return asks for.',
    columns: [
      { key: 'kind', label: 'Kind of gain', kind: 'text' },
      { key: 'where', label: 'Where it goes', kind: 'text' },
      { key: 'sales', label: 'Sales', kind: 'int' },
      { key: 'sale', label: 'Full value of consideration (₹)', kind: 'money' },
      { key: 'cost', label: 'Cost of acquisition (₹)', kind: 'money' },
      { key: 'gain', label: 'Gain (₹)', kind: 'money' },
      ...GAIN_WINDOWS.map((label, k) => ({
        key: `w${k}`,
        label: `${label} (₹)`,
        kind: 'money' as const,
      })),
    ],
    rows: BUCKETS.map((b) => {
      const t = sumBucket(b);
      const win = [0, 0, 0, 0, 0];
      for (const s of p.sales.filter((x) => x.bucket === b)) win[gainWindow(s.soldOn)]! += s.gain;
      return {
        kind: BUCKET[b].label,
        where: BUCKET[b].schedule,
        sales: t.count,
        sale: money(t.sale),
        cost: money(t.cost),
        gain: money(t.gain),
        ...Object.fromEntries(win.map((v, k) => [`w${k}`, money(v)])),
      };
    }),
  };

  const interest: ReportTable = {
    id: 'interest',
    title: 'Schedule OS and EI interest',
    note: 'Interest for the whole year, account by account. A joint account’s interest is shared equally between its holders; the bank reports it under the first holder.',
    columns: [
      { key: 'bank', label: 'Bank', kind: 'text' },
      { key: 'account', label: 'Account or deposit', kind: 'text' },
      { key: 'kind', label: 'Kind', kind: 'text' },
      { key: 'type', label: 'Account type', kind: 'text' },
      { key: 'whose', label: 'Whose', kind: 'text' },
      { key: 'treatment', label: 'Treatment', kind: 'text' },
      { key: 'sofar', label: 'So far (₹)', kind: 'money' },
      { key: 'year', label: 'Whole year (₹)', kind: 'money' },
    ],
    rows: p.interest.map((x) => ({
      bank: x.bank,
      account: x.label,
      kind: x.kind === 'deposit' ? 'Fixed deposit' : 'Savings account',
      type: x.accountKind ?? 'not recorded',
      whose: x.childId ? (names[x.childId] ?? 'child') : p.name,
      treatment:
        x.treatment === 'exempt'
          ? 'Not taxed in India (Schedule EI)'
          : x.treatment === 'check'
            ? 'Counted as taxable: check the account type'
            : 'Taxable (Schedule OS)',
      sofar: money(x.soFar),
      year: money(x.year),
    })),
    total: {
      bank: 'Taxable: savings / deposits; not taxed: savings / deposits',
      account: `${inr(interestOf('savings', 'taxed'))} / ${inr(interestOf('deposit', 'taxed'))}; ${inr(interestOf('savings', 'exempt'))} / ${inr(interestOf('deposit', 'exempt'))}`,
      year: money(p.interest.reduce((a, x) => a + x.year, 0)),
    },
  };

  const tds: ReportTable = {
    id: 'tds',
    title: 'Schedule TDS tax deducted',
    note: r.tdsEstimated
      ? 'Estimated from the usual rates. The return takes the figures of Form 26AS, deductor by deductor.'
      : 'The total is the Form 26AS figure typed in “Your details”; the split below is the estimate.',
    columns: [
      { key: 'from', label: 'Deducted from', kind: 'text' },
      { key: 'head', label: 'Head of income', kind: 'text' },
      { key: 'income', label: 'Income (₹)', kind: 'money' },
      { key: 'tds', label: 'Tax deducted, estimate (₹)', kind: 'money' },
      { key: 'tax', label: 'Tax due on it (₹)', kind: 'money' },
      { key: 'back', label: 'Comes back; a minus is still to pay (₹)', kind: 'money' },
    ],
    rows: r.lines
      .filter((l) => l.tds >= 0.5 || l.tax >= 0.5)
      .map((l) => ({
        from: LINE_LABEL[l.key].label,
        head: l.key.endsWith('interest') ? 'Other sources' : 'Capital gains',
        income: money(l.income),
        tds: money(l.tds),
        tax: money(l.tax),
        back: money(l.tds - l.tax),
      })),
    total: {
      from: 'Total used in the computation',
      tds: money(r.tds),
      tax: money(r.tax),
      back: money(r.tds + r.advance - r.tax),
    },
  };

  const sales: ReportTable = {
    id: 'sales',
    title: 'Fund sales',
    note: 'Every sale matched to the purchase it used (oldest units first). For equity units bought before 1 February 2018 the cost is the protected value.',
    columns: [
      { key: 'fund', label: 'Fund', kind: 'text' },
      { key: 'isin', label: 'ISIN', kind: 'text' },
      { key: 'whose', label: 'Whose', kind: 'text' },
      { key: 'bought', label: 'Bought', kind: 'date' },
      { key: 'sold', label: 'Sold', kind: 'date' },
      { key: 'units', label: 'Units', kind: 'rate' },
      { key: 'sale', label: 'Sale value (₹)', kind: 'money' },
      { key: 'cost', label: 'Cost (₹)', kind: 'money' },
      { key: 'gain', label: 'Gain (₹)', kind: 'money' },
      { key: 'kind', label: 'Taxed as', kind: 'text' },
      { key: 'window', label: 'Window', kind: 'text' },
    ],
    rows: [...p.sales]
      .sort((a, b) => a.soldOn.localeCompare(b.soldOn) || a.fund.localeCompare(b.fund))
      .map((s) => ({
        fund: s.fund,
        isin: s.isin ?? '',
        whose: s.childId ? (names[s.childId] ?? 'child') : p.name,
        bought: s.acquiredOn,
        sold: s.soldOn,
        units: Math.round(s.units * 1000) / 1000,
        sale: money(s.proceeds),
        cost: money(s.costUsed),
        gain: money(s.gain),
        kind: BUCKET[s.bucket].label,
        window: GAIN_WINDOWS[gainWindow(s.soldOn)]!,
      })),
  };
  void rule;
  return [computation, gains, special, interest, tds, sales];
}

/** The long-term equity sales of one person as lines for the utility's CSV (schedule 112A / 115AD). */
export function longTermLines(p: PersonTax, rule: TaxRuleSet) {
  return classifyGains(
    p.sales
      .filter((s) => s.bucket === 'ltEquity')
      .map((s) => ({
        ownerId: p.ownerId,
        fund: s.fund,
        isin: s.isin,
        soldOn: s.soldOn,
        acquiredOn: s.acquiredOn,
        units: s.units,
        proceeds: s.proceeds,
        cost: s.cost,
        category: s.category ?? null,
        fmv2018: s.fmv2018 ?? null,
      })),
    rule.equity.holdingMonthsLong,
  );
}
