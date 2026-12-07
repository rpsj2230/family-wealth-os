import { describe, expect, it } from 'vitest';
import {
  addIncome,
  adultOn,
  advancePlan,
  computeIncomeTax,
  estimateTds,
  isMinorOn,
  marginalRate,
  nilBand,
  NO_INCOME,
  slabTax,
  taxAdvice,
  type TaxIncome,
  type TaxPayer,
} from '../src/income-tax';
import { RULES } from '../src/tax';
import {
  configFromJson,
  mergeRules,
  parseSlabLines,
  parseSurchargeLines,
  personTaxFor,
  slabLines,
  withIncomeYears,
} from '../src/config';

const rule = RULES.find((r) => r.fy === '2026-27')!;
const inc = rule.income!;
const income = (
  o: Omit<Partial<TaxIncome>, 'gains'> & { gains?: Partial<TaxIncome['gains']> } = {},
): TaxIncome => ({
  ...NO_INCOME,
  ...o,
  gains: { ...NO_INCOME.gains, ...(o.gains ?? {}) },
});
const nri: TaxPayer = {
  residency: 'nri',
  regime: 'new',
  deductions: 0,
  carry: { stcl: 0, ltcl: 0 },
};
const resident: TaxPayer = { ...nri, residency: 'resident' };
const line = (r: NonNullable<ReturnType<typeof computeIncomeTax>>, k: string) =>
  r.lines.find((l) => l.key === k)!;

describe('slabs', () => {
  it('taxes each band at its own rate', () => {
    expect(slabTax(400_000, inc.new.slabs)).toBe(0);
    expect(slabTax(1_000_000, inc.new.slabs)).toBe(20_000 + 20_000);
    expect(slabTax(3_000_000, inc.new.slabs)).toBe(
      20_000 + 40_000 + 60_000 + 80_000 + 100_000 + 180_000,
    );
    expect(slabTax(600_000, inc.old.slabs)).toBe(12_500 + 20_000);
  });
  it('knows the nil band and the rate of the next rupee', () => {
    expect(nilBand(inc.new.slabs)).toBe(400_000);
    expect(marginalRate(399_999, inc.new.slabs)).toBe(0);
    expect(marginalRate(400_000, inc.new.slabs)).toBe(0.05);
    expect(marginalRate(9_999_999, inc.new.slabs)).toBe(0.3);
  });
});

describe('a non-resident', () => {
  it('pays nothing on interest inside the nil band, and gets the tax at source back', () => {
    const r = computeIncomeTax(
      income({ fdInterest: 300_000, exemptInterest: 900_000 }),
      nri,
      rule,
      {
        tds: { fd_interest: 93_600 },
        advance: 0,
        tdsActual: null,
      },
    )!;
    expect(r.tax).toBe(0);
    expect(r.net).toBe(-93_600);
    expect(r.nilBandLeft).toBe(100_000);
    expect(r.exemptInterest).toBe(900_000);
  });
  it('cannot use the nil band against equity gains, but has the yearly allowance', () => {
    const r = computeIncomeTax(
      income({ gains: { stEquity: 100_000, ltEquity: 200_000 } }),
      nri,
      rule,
    )!;
    expect(line(r, 'equity_stcg').tax).toBeCloseTo(100_000 * 0.2 * 1.04, 6);
    expect(line(r, 'equity_ltcg').taxable).toBe(75_000);
    expect(line(r, 'equity_ltcg').tax).toBeCloseTo(75_000 * 0.125 * 1.04, 6);
    expect(r.allowanceLeft).toBe(0);
    expect(r.allowanceUsed).toBe(125_000);
    expect(r.rebate).toBe(0);
  });
  it('shares the slab tax between its sources in proportion', () => {
    const r = computeIncomeTax(
      income({ fdInterest: 600_000, savingsInterest: 200_000, gains: { stSlab: 200_000 } }),
      nri,
      rule,
    )!;
    const slab = slabTax(1_000_000, inc.new.slabs) * 1.04;
    expect(r.tax).toBeCloseTo(slab, 6);
    expect(line(r, 'fd_interest').tax).toBeCloseTo(slab * 0.6, 6);
    expect(line(r, 'savings_interest').tax).toBeCloseTo(slab * 0.2, 6);
    expect(line(r, 'slab_gains').tax).toBeCloseTo(slab * 0.2, 6);
    expect(r.lines.reduce((a, l) => a + l.tax, 0)).toBeCloseTo(r.tax, 6);
  });
});

describe('a resident', () => {
  it('uses what is left of the nil band against gains, the highest rate first', () => {
    const r = computeIncomeTax(
      income({ fdInterest: 100_000, gains: { stEquity: 200_000, ltEquity: 400_000 } }),
      resident,
      rule,
    )!;
    // 3,00,000 of room: all the short-term gain, then 1,00,000 of the long-term gain above the allowance
    expect(line(r, 'equity_stcg').taxable).toBe(0);
    expect(line(r, 'equity_ltcg').taxable).toBe(400_000 - 125_000 - 100_000);
  });
  it('gets the rebate on slab income up to the limit, not on gains at special rates', () => {
    const r = computeIncomeTax(
      income({ fdInterest: 900_000, gains: { stEquity: 100_000 } }),
      resident,
      rule,
    )!;
    expect(r.rebate).toBe(slabTax(900_000, inc.new.slabs));
    expect(r.tax).toBeCloseTo(100_000 * 0.2 * 1.04, 6);
  });
  it('just above the limit never pays more than the income above it', () => {
    const r = computeIncomeTax(income({ otherIncome: 1_210_000 }), resident, rule)!;
    expect(r.baseTax).toBe(10_000);
    const far = computeIncomeTax(income({ otherIncome: 1_500_000 }), resident, rule)!;
    expect(far.rebate).toBe(0);
    expect(far.baseTax).toBe(slabTax(1_500_000, inc.new.slabs));
  });
  it('under the old regime counts deductions, and the rebate covers short-term equity tax too', () => {
    const old: TaxPayer = { ...resident, regime: 'old', deductions: 150_000 };
    const r = computeIncomeTax(income({ otherIncome: 600_000 }), old, rule)!;
    expect(r.slabIncome).toBe(450_000);
    expect(r.tax).toBe(0);
    const g = computeIncomeTax(
      income({ otherIncome: 250_000, gains: { stEquity: 50_000 } }),
      old,
      rule,
    )!;
    expect(g.tax).toBe(0);
  });
});

describe('losses', () => {
  it('a short-term loss goes against gains, never against interest', () => {
    const r = computeIncomeTax(
      income({ fdInterest: 500_000, gains: { stEquity: -80_000, ltEquity: 50_000 } }),
      nri,
      rule,
    )!;
    expect(line(r, 'equity_ltcg').taxable).toBe(0);
    expect(r.lossCarried).toEqual({ stcl: 30_000, ltcl: 0 });
    expect(r.slabIncome).toBe(500_000);
  });
  it('a long-term loss goes against long-term gains only', () => {
    const r = computeIncomeTax(
      income({ gains: { stEquity: 100_000, ltEquity: -60_000, ltOther: 40_000 } }),
      nri,
      rule,
    )!;
    expect(line(r, 'equity_stcg').taxable).toBe(100_000);
    expect(line(r, 'other_ltcg').taxable).toBe(0);
    expect(r.lossCarried).toEqual({ stcl: 0, ltcl: 20_000 });
  });
  it('losses brought forward come after this year’s', () => {
    const r = computeIncomeTax(
      income({ gains: { stEquity: 100_000, ltEquity: 300_000 } }),
      { ...nri, carry: { stcl: 150_000, ltcl: 100_000 } },
      rule,
    )!;
    // 1,00,000 of the short-term loss clears the short-term gain, 50,000 and the long-term loss reduce the long-term gain
    expect(line(r, 'equity_stcg').taxable).toBe(0);
    expect(line(r, 'equity_ltcg').taxable).toBe(300_000 - 50_000 - 100_000 - 125_000);
  });
  it('takes the cheaper order for a short-term loss', () => {
    // in the nil band a slab gain costs nothing, so the loss is better used against the equity gain
    const low = computeIncomeTax(
      income({ gains: { stEquity: 100_000, stSlab: 100_000, ltOther: -0 }, fdInterest: 0 }),
      { ...nri, carry: { stcl: 100_000, ltcl: 0 } },
      rule,
    )!;
    expect(low.tax).toBe(0);
    // at the top slab the slab gain costs more than the flat rate
    const high = computeIncomeTax(
      income({ otherIncome: 3_000_000, gains: { stEquity: 100_000, stSlab: 100_000 } }),
      { ...nri, carry: { stcl: 100_000, ltcl: 0 } },
      rule,
    )!;
    expect(line(high, 'slab_gains').taxable).toBe(0);
    expect(line(high, 'equity_stcg').taxable).toBe(100_000);
  });
});

describe('surcharge and cess', () => {
  it('adds the surcharge by total income, capped on gains at special rates', () => {
    const r = computeIncomeTax(
      income({ otherIncome: 1_000_000, gains: { ltEquity: 30_125_000 } }),
      nri,
      rule,
    )!;
    const slab = slabTax(1_000_000, inc.new.slabs);
    const lt = 30_000_000 * 0.125;
    // total income is above 2 crore (25%), but the gains stop at 15% and so does the rest: without the gains it is under 50 lakh
    expect(r.surcharge).toBeCloseTo((slab + lt) * 0.15, 4);
    expect(r.cess).toBeCloseTo((slab + lt) * 1.15 * 0.04, 4);
  });
});

describe('tax at source', () => {
  const rates = {
    nriInterest: 0.3,
    nriStcg: 0.2,
    nriLtcg: 0.125,
    nriOtherGains: 0.3,
    residentInterest: 0.1,
    residentInterestFloor: 50_000,
  };
  it('for a non-resident is taken sale by sale and on every rupee of NRO interest', () => {
    const t = estimateTds(
      {
        residency: 'nri',
        sales: [
          { bucket: 'stEquity', gain: 10_000 },
          { bucket: 'stEquity', gain: -50_000 },
          { bucket: 'ltEquity', gain: 100_000 },
        ],
        fdInterestByBank: { A: 100_000 },
        savingsInterest: 1_000,
      },
      rates,
      0.04,
    );
    expect(t.equity_stcg).toBeCloseTo(2_080, 6);
    expect(t.equity_ltcg).toBeCloseTo(13_000, 6);
    expect(t.fd_interest).toBeCloseTo(31_200, 6);
    expect(t.savings_interest).toBeCloseTo(312, 6);
  });
  it('for a resident only on a bank’s deposit interest above the floor', () => {
    const t = estimateTds(
      {
        residency: 'resident',
        sales: [{ bucket: 'stEquity', gain: 10_000 }],
        fdInterestByBank: { A: 40_000, B: 60_000 },
        savingsInterest: 9_000,
      },
      rates,
      0.04,
    );
    expect(t).toEqual({ fd_interest: 6_000 });
  });
  it('a Form 26AS figure replaces the estimate', () => {
    const r = computeIncomeTax(income({ fdInterest: 500_000 }), nri, rule, {
      tds: { fd_interest: 156_000 },
      advance: 1_000,
      tdsActual: 150_000,
    })!;
    expect(r.tds).toBe(150_000);
    expect(r.tdsEstimated).toBe(false);
    expect(r.net).toBeCloseTo(5_000 * 1.04 - 150_000 - 1_000, 6);
  });
});

describe('advance tax', () => {
  it('lists the dates and what is still to pay by the next one', () => {
    const p = advancePlan({
      tax: 100_000,
      tds: 20_000,
      paid: 12_000,
      fy: '2026-27',
      today: '2026-12-07',
      floor: 10_000,
      rule: inc,
    });
    expect(p.applies).toBe(true);
    expect(p.steps.map((s) => s.due)).toEqual([
      '2026-06-15',
      '2026-09-15',
      '2026-12-15',
      '2027-03-15',
    ]);
    expect(p.next).toMatchObject({ due: '2026-12-15', target: 60_000, toPay: 48_000 });
  });
  it('does not apply under the floor', () => {
    const p = advancePlan({
      tax: 29_000,
      tds: 20_000,
      paid: 0,
      fy: '2026-27',
      today: '2026-12-07',
      floor: 10_000,
      rule: inc,
    });
    expect(p.applies).toBe(false);
    expect(p.next).toBeNull();
  });
});

describe('minors', () => {
  it('finds the 18th birthday', () => {
    expect(adultOn('2010-05-17')).toBe('2028-05-17');
    expect(adultOn('2008-02-29')).toBe('2026-03-01');
    expect(adultOn(null)).toBeNull();
    expect(isMinorOn('2028-05-16', '2010-05-17', false)).toBe(true);
    expect(isMinorOn('2028-05-17', '2010-05-17', true)).toBe(false);
    expect(isMinorOn('2028-05-17', null, true)).toBe(true);
  });
  it('a child’s income is added to the parent’s; the old regime leaves a little out per child', () => {
    const parent = income({ fdInterest: 300_000 });
    const child = income({ fdInterest: 50_000, minors: 1 });
    const both = addIncome(parent, child);
    expect(both.fdInterest).toBe(350_000);
    const old = computeIncomeTax(both, { ...resident, regime: 'old' }, rule)!;
    expect(old.slabIncome).toBe(350_000 - 1_500);
    const fresh = computeIncomeTax(both, resident, rule)!;
    expect(fresh.slabIncome).toBe(350_000);
  });
});

describe('advice', () => {
  const base = (inp: TaxIncome, payer = nri) => {
    const year = computeIncomeTax(inp, payer, rule, {
      tds: { fd_interest: inp.fdInterest * 0.312 },
      advance: 0,
      tdsActual: null,
    })!;
    return {
      rule,
      payer,
      year,
      otherRegime: computeIncomeTax(inp, { ...payer, regime: 'old' as const }, rule),
      unbookedLongGain: 0,
      standingLoss: 0,
      advance: advancePlan({
        tax: year.tax,
        tds: year.tds,
        paid: 0,
        fy: '2026-27',
        today: '2026-12-07',
        floor: 10_000,
        rule: inc,
      }),
      partner: null,
      children: [],
    };
  };
  it('offers the unused allowance, worth the long-term rate with cess', () => {
    const a = taxAdvice({
      ...base(income({ gains: { ltEquity: 25_000 } })),
      unbookedLongGain: 300_000,
    });
    const hit = a.find((x) => x.key === 'allowance')!;
    expect(hit.amount).toBe(100_000);
    expect(hit.saving).toBeCloseTo(100_000 * 0.125 * 1.04, 6);
  });
  it('says the refund comes back through a return, and names the treaty and the nil band', () => {
    const a = taxAdvice(base(income({ fdInterest: 300_000 })));
    expect(a.find((x) => x.key === 'refund')!.amount).toBeCloseTo(93_600, 6);
    expect(a.some((x) => x.key === 'treaty')).toBe(true);
    expect(a.find((x) => x.key === 'nil_band')!.amount).toBe(100_000);
    expect(a.some((x) => x.key === 'nre')).toBe(false);
  });
  it('points interest above the nil band to NRE and to a partner with room', () => {
    const a = taxAdvice({
      ...base(income({ fdInterest: 1_000_000 })),
      partner: { name: 'B', nilBandLeft: 250_000, marginalRate: 0 },
    });
    const tax = slabTax(1_000_000, inc.new.slabs) * 1.04;
    expect(a.find((x) => x.key === 'nre')!.saving).toBeCloseTo(tax, 6);
    const s = a.find((x) => x.key === 'spread')!;
    expect(s.amount).toBe(250_000);
    expect(s.saving).toBeCloseTo(tax * 0.25, 6);
  });
  it('suggests losses only when gains are actually taxed', () => {
    const none = taxAdvice({
      ...base(income({ gains: { ltEquity: 100_000 } })),
      standingLoss: 50_000,
    });
    expect(none.some((x) => x.key === 'losses')).toBe(false);
    const some = taxAdvice({
      ...base(income({ gains: { stEquity: 100_000 } })),
      standingLoss: 50_000,
    });
    expect(some.find((x) => x.key === 'losses')!.saving).toBeCloseTo(50_000 * 0.2 * 1.04, 6);
  });
  it('names each child and the day they are taxed on their own', () => {
    const a = taxAdvice({
      ...base(income({ fdInterest: 1 })),
      children: [{ name: 'C', adultOn: '2030-01-02' }],
    });
    expect(a.find((x) => x.key === 'minor')).toMatchObject({ name: 'C', date: '2030-01-02' });
  });
  it('puts the most valuable first', () => {
    const a = taxAdvice({
      ...base(income({ fdInterest: 1_000_000, gains: { ltEquity: 1 } })),
      unbookedLongGain: 10,
    });
    const savings = a.map((x) => x.saving ?? -1);
    expect([...savings].sort((x, y) => y - x)).toEqual(savings);
  });
});

describe('settings', () => {
  it('reads slabs typed one per line, and writes them back', () => {
    const s = parseSlabLines('4,00,000 0\n800000: 5%\nabove 30');
    expect(s).toEqual([
      { upTo: 400_000, rate: 0 },
      { upTo: 800_000, rate: 0.05 },
      { upTo: null, rate: 0.3 },
    ]);
    expect(parseSlabLines(slabLines(inc.new.slabs))).toEqual(inc.new.slabs);
    expect(parseSlabLines('400000 0\n300000 5\nabove 30')).toHaveProperty('error');
    expect(parseSlabLines('400000 0')).toHaveProperty('error');
    expect(parseSurchargeLines('5000000 10\n\n10000000 15')).toEqual([
      { above: 5_000_000, rate: 0.1 },
      { above: 10_000_000, rate: 0.15 },
    ]);
    expect(parseSurchargeLines('')).toEqual([]);
  });
  it('a year typed in Settings replaces the built-in slabs of that year only', () => {
    const cfg = configFromJson({
      incomeTax: {
        years: {
          '2026-27': {
            newSlabs: [
              { upTo: 500_000, rate: 0 },
              { upTo: null, rate: 0.1 },
            ],
            oldSlabs: inc.old.slabs,
            newSurcharge: [],
            oldSurcharge: [],
            newRebateLimit: 0,
            newRebateMax: 0,
            oldRebateLimit: 0,
            oldRebateMax: 0,
            gainsSurchargeCap: 0.15,
            otherLongMonths: 36,
            otherLongRate: 0.2,
          },
          'bad-year': {},
        },
      },
    });
    expect(Object.keys(cfg.incomeTax.years)).toEqual(['2026-27']);
    const rules = withIncomeYears(RULES, cfg.incomeTax.years);
    expect(rules.find((r) => r.fy === '2026-27')!.income!.new.slabs).toHaveLength(2);
    expect(rules.find((r) => r.fy === '2026-27')!.income!.otherLong).toEqual({
      months: 36,
      rate: 0.2,
    });
    expect(rules.find((r) => r.fy === '2025-26')!.income!.new.slabs).toHaveLength(7);
  });
  it('a year from the tax-rules table keeps the slabs', () => {
    const merged = mergeRules([
      {
        fy: '2027-28',
        holding_months_long: 12,
        stcg_rate: 0.2,
        ltcg_rate: 0.125,
        ltcg_exemption: 150_000,
        cess: 0.04,
        verified: true,
        source_note: null,
      },
    ]);
    expect(merged.find((r) => r.fy === '2027-28')!.income).toBe(inc);
  });
  it('a person keeps last year’s regime and other income, not what was paid', () => {
    const cfg = configFromJson({
      incomeTax: {
        people: {
          '2025-26:p1': {
            regime: 'old',
            otherIncome: 120_000,
            deductions: 50_000,
            advancePaid: 9_000,
            carryStcl: 5,
          },
          nonsense: { regime: 'old' },
        },
      },
    });
    expect(Object.keys(cfg.incomeTax.people)).toEqual(['2025-26:p1']);
    expect(personTaxFor(cfg.incomeTax.people, '2025-26', 'p1')).toMatchObject({
      advancePaid: 9_000,
      entered: true,
    });
    expect(personTaxFor(cfg.incomeTax.people, '2026-27', 'p1')).toMatchObject({
      regime: 'old',
      otherIncome: 120_000,
      deductions: 50_000,
      advancePaid: 0,
      carryStcl: 0,
      entered: false,
    });
    expect(personTaxFor(cfg.incomeTax.people, '2026-27', 'p2', 7)).toMatchObject({
      regime: 'new',
      otherIncome: 7,
    });
  });
  it('reads the residency answer and the treaty, and carries them to the next year unanswered', () => {
    const cfg = configFromJson({
      incomeTax: {
        people: {
          '2025-26:p1': { residency: 'nri', treaty: 'SG', treatyTds: true, treatyGains: true },
          '2025-26:p2': { residency: 'elsewhere', treaty: 'singapore' },
        },
        treaties: { SG: { interestRate: 0.1 }, zz: { name: 'Nowhere' }, AE: { name: 'UAE' } },
      },
    });
    expect(cfg.incomeTax.people['2025-26:p2']).toMatchObject({ residency: null, treaty: '' });
    expect(cfg.incomeTax.treaties.SG).toEqual({
      name: 'Singapore',
      interestRate: 0.1,
      fundGainsAbroad: true,
    });
    expect(cfg.incomeTax.treaties.AE).toMatchObject({ name: 'UAE', fundGainsAbroad: false });
    expect(Object.keys(cfg.incomeTax.treaties).sort()).toEqual(['AE', 'SG']);
    expect(configFromJson({}).incomeTax.treaties.SG!.interestRate).toBe(0.15);
    expect(personTaxFor(cfg.incomeTax.people, '2025-26', 'p1')).toMatchObject({
      residency: 'nri',
      residencyAsked: true,
    });
    expect(personTaxFor(cfg.incomeTax.people, '2026-27', 'p1')).toMatchObject({
      residency: 'nri',
      treaty: 'SG',
      treatyTds: true,
      treatyGains: true,
      residencyAsked: false,
    });
  });
  it('deducts a non-resident’s interest at the treaty rate, with no cess, when the banks have the papers', () => {
    const args = {
      residency: 'nri' as const,
      sales: [],
      fdInterestByBank: { one: 100_000 },
      savingsInterest: 10_000,
    };
    const rates = {
      nriInterest: 0.3,
      nriStcg: 0.2,
      nriLtcg: 0.125,
      nriOtherGains: 0.3,
      residentInterest: 0.1,
      residentInterestFloor: 50_000,
    };
    expect(estimateTds(args, rates, 0.04).fd_interest).toBeCloseTo(31_200, 6);
    expect(estimateTds(args, rates, 0.04, 0.15)).toMatchObject({
      fd_interest: 15_000,
      savings_interest: 1_500,
    });
  });
  it('returns nothing, not zero, when the year has no income rule', () => {
    const { income: _left, ...bare } = rule;
    void _left;
    expect(computeIncomeTax(income(), nri, bare)).toBeNull();
    expect(computeIncomeTax(income(), nri, null)).toBeNull();
  });
});
