import { describe, expect, it } from 'vitest';
import { personTaxFor } from '../src/config';
import { savingsInterestByAccount } from '../src/interest-check';
import { RULES } from '../src/tax';
import {
  buildTaxEstimate,
  gainBucket,
  residencyOf,
  type TaxEstimateInput,
  type TaxInterestInput,
  type TaxSaleInput,
} from '../src/tax-estimate';

const rule = RULES.find((r) => r.fy === '2026-27')!;
const rates = {
  nriInterest: 0.3,
  nriStcg: 0.2,
  nriLtcg: 0.125,
  nriOtherGains: 0.3,
  residentInterest: 0.1,
  residentInterestFloor: 50_000,
};
const sale = (o: Partial<TaxSaleInput> = {}): TaxSaleInput => ({
  ownerId: 'a',
  fund: 'Sample Nifty 50 Index Fund',
  category: 'Equity Scheme - Large Cap Fund',
  isin: 'INF000000001',
  soldOn: '2026-10-01',
  acquiredOn: '2024-01-01',
  units: 10,
  proceeds: 3_000,
  cost: 2_000,
  ...o,
});
const interest = (o: Partial<TaxInterestInput> = {}): TaxInterestInput => ({
  ownerId: 'a',
  kind: 'deposit',
  bank: 'Bank One',
  label: 'Deposit',
  accountKind: 'NRO',
  soFar: 60_000,
  year: 100_000,
  ...o,
});
const input = (o: Partial<TaxEstimateInput> = {}): TaxEstimateInput => ({
  fy: '2026-27',
  today: '2026-12-07',
  rule,
  people: [
    {
      id: 'a',
      name: 'A',
      dob: '1985-01-01',
      isMinor: false,
      guardianId: null,
      residency: 'NRI',
      role: 'primary',
    },
    {
      id: 'b',
      name: 'B',
      dob: '1987-01-01',
      isMinor: false,
      guardianId: null,
      residency: 'NRI',
      role: 'spouse',
    },
    {
      id: 'c',
      name: 'C',
      dob: '2012-06-01',
      isMinor: true,
      guardianId: 'b',
      residency: 'NRI',
      role: 'child',
    },
  ],
  sales: [],
  interest: [],
  settings: (id) => personTaxFor({}, '2026-27', id),
  tdsRates: rates,
  advanceFloor: 10_000,
  harvest: {},
  ...o,
});

describe('how a sale is taxed', () => {
  it('equity funds by the one-year line', () => {
    expect(gainBucket(sale(), rule).bucket).toBe('ltEquity');
    expect(gainBucket(sale({ acquiredOn: '2025-10-01' }), rule).bucket).toBe('stEquity');
    expect(gainBucket(sale({ acquiredOn: '2025-09-30' }), rule).bucket).toBe('ltEquity');
  });
  it('gold and international funds by the two-year line, short ones at slab', () => {
    const gold = { fund: 'Sample Gold Fund', category: 'Other Scheme - Gold ETF' };
    expect(gainBucket(sale({ ...gold, acquiredOn: '2024-01-01' }), rule).bucket).toBe('ltOther');
    expect(gainBucket(sale({ ...gold, acquiredOn: '2025-06-01' }), rule).bucket).toBe('stSlab');
  });
  it('debt funds bought from April 2023 always at slab, older ones by the two-year line', () => {
    const debt = { fund: 'Sample Liquid Fund', category: 'Debt Scheme - Liquid Fund' };
    expect(gainBucket(sale({ ...debt, acquiredOn: '2023-04-01' }), rule).bucket).toBe('stSlab');
    expect(gainBucket(sale({ ...debt, acquiredOn: '2023-03-31' }), rule).bucket).toBe('ltOther');
  });
  it('flags a class guessed from the name', () => {
    expect(gainBucket(sale({ fund: 'Sample Mystery Plan', category: null }), rule).certain).toBe(
      false,
    );
    expect(gainBucket(sale(), rule).certain).toBe(true);
  });
});

describe('residency', () => {
  it('reads the box in Settings', () => {
    expect(residencyOf('NRI')).toBe('nri');
    expect(residencyOf('Non-resident')).toBe('nri');
    expect(residencyOf('Resident')).toBe('resident');
    expect(residencyOf('Resident Indian')).toBe('resident');
    expect(residencyOf(null)).toBe('nri');
  });
});

describe('the household', () => {
  it('gives each adult their own figures, so far and for the year', () => {
    const e = buildTaxEstimate(
      input({
        sales: [
          sale({ proceeds: 400_000, cost: 100_000 }),
          sale({ ownerId: 'b', soldOn: '2027-01-05' }),
        ],
        interest: [interest(), interest({ accountKind: 'NRE', soFar: 10, year: 20 })],
      }),
    );
    expect(e.people.map((p) => p.name)).toEqual(['A', 'B']);
    const a = e.people[0]!;
    expect(a.soFar.lines.find((l) => l.key === 'equity_ltcg')!.taxable).toBe(175_000);
    expect(a.soFar.lines.find((l) => l.key === 'fd_interest')!.income).toBe(60_000);
    expect(a.year.lines.find((l) => l.key === 'fd_interest')!.income).toBe(100_000);
    expect(a.soFar.exemptInterest).toBe(10);
    expect(a.year.exemptInterest).toBe(20);
    // tax at source: on the gain sale by sale, and on the NRO interest
    expect(a.soFar.tds).toBeCloseTo(300_000 * 0.125 * 1.04 + 60_000 * 0.3 * 1.04, 6);
    // a sale dated after today is not counted yet
    expect(e.people[1]!.sales).toHaveLength(0);
    expect(e.partialYear).toBe(true);
  });
  it('taxes a child with the guardian, and names the day that ends', () => {
    const e = buildTaxEstimate(
      input({
        sales: [sale({ ownerId: 'c', proceeds: 50_000, cost: 20_000 })],
        interest: [interest({ ownerId: 'c', accountKind: 'NRO', soFar: 5_000, year: 9_000 })],
      }),
    );
    const b = e.people.find((p) => p.ownerId === 'b')!;
    expect(b.sales[0]).toMatchObject({ childId: 'c', gain: 30_000 });
    expect(b.children).toEqual([{ id: 'c', name: 'C', adultOn: '2030-06-01', income: 39_000 }]);
    expect(b.year.lines.find((l) => l.key === 'fd_interest')!.income).toBe(9_000);
    expect(b.advice.find((x) => x.key === 'minor')).toMatchObject({
      name: 'C',
      date: '2030-06-01',
    });
    expect(e.minors).toEqual([{ id: 'c', name: 'C', adultOn: '2030-06-01', parentId: 'b' }]);
    expect(e.people.find((p) => p.ownerId === 'a')!.children).toEqual([]);
  });
  it('from the 18th birthday the child is a taxpayer; a sale before it stays with the parent', () => {
    const e = buildTaxEstimate(
      input({
        people: [
          {
            id: 'a',
            name: 'A',
            dob: '1985-01-01',
            isMinor: false,
            guardianId: null,
            residency: 'NRI',
            role: 'primary',
          },
          {
            id: 'c',
            name: 'C',
            dob: '2008-09-01',
            isMinor: true,
            guardianId: null,
            residency: 'NRI',
            role: 'child',
          },
        ],
        sales: [
          sale({ ownerId: 'c', soldOn: '2026-08-31', proceeds: 50_000, cost: 20_000 }),
          sale({ ownerId: 'c', soldOn: '2026-09-01', proceeds: 70_000, cost: 20_000 }),
        ],
      }),
    );
    expect(e.people.map((p) => p.name)).toEqual(['A', 'C']);
    expect(e.people[0]!.sales.map((s) => s.gain)).toEqual([30_000]);
    expect(e.people[1]!.sales.map((s) => s.gain)).toEqual([50_000]);
    expect(e.minors).toEqual([]);
  });
  it('a resident is taxed on every account; a non-resident’s unlabelled account is counted and flagged', () => {
    const e = buildTaxEstimate(
      input({
        people: [
          {
            id: 'a',
            name: 'A',
            dob: null,
            isMinor: false,
            guardianId: null,
            residency: 'Resident',
            role: 'primary',
          },
          {
            id: 'b',
            name: 'B',
            dob: null,
            isMinor: false,
            guardianId: null,
            residency: 'NRI',
            role: 'spouse',
          },
        ],
        interest: [
          interest({ accountKind: 'NRE' }),
          interest({ ownerId: 'b', accountKind: null, kind: 'savings', soFar: 100, year: 200 }),
        ],
      }),
    );
    expect(e.people[0]!.residency).toBe('resident');
    expect(e.people[0]!.interest[0]!.treatment).toBe('taxable');
    // one bank's interest for the year is above the floor: 10% is deducted
    expect(e.people[0]!.year.tds).toBeCloseTo(10_000, 6);
    expect(e.people[1]!.accountsToCheck).toBe(1);
    expect(e.people[1]!.year.lines.find((l) => l.key === 'savings_interest')!.income).toBe(200);
  });
  it('counts a sale with no known cost apart, and uses each person’s own details', () => {
    const e = buildTaxEstimate(
      input({
        sales: [sale({ cost: null })],
        interest: [interest({ soFar: 500_000, year: 900_000 })],
        settings: (id) =>
          personTaxFor(
            {
              '2026-27:a': {
                residency: null,
                treaty: '',
                treatyTds: false,
                treatyGains: false,
                regime: 'new',
                otherIncome: 100_000,
                deductions: 0,
                advancePaid: 5_000,
                tdsActual: 1_000,
                carryStcl: 0,
                carryLtcl: 0,
              },
            },
            '2026-27',
            id,
          ),
        harvest: { a: { unbookedLongGain: 400_000, standingLoss: 0 } },
      }),
    );
    const a = e.people[0]!;
    expect(a.unknownCost).toBe(1);
    expect(a.year.lines.find((l) => l.key === 'other_income')!.income).toBe(100_000);
    expect(a.year.tds).toBe(1_000);
    expect(a.year.advance).toBe(5_000);
    expect(a.advice.find((x) => x.key === 'allowance')!.amount).toBe(125_000);
    // the partner has the whole nil band free
    expect(a.advice.find((x) => x.key === 'spread')!.name).toBe('B');
    expect(a.advance.applies).toBe(true);
  });
  it('says the rules are missing instead of showing zero', () => {
    const e = buildTaxEstimate(input({ rule: null }));
    expect(e.rulesMissing).toBe(true);
    expect(e.people).toEqual([]);
  });
});

describe('savings interest by account', () => {
  it('is nothing for an empty span', () => {
    expect(
      savingsInterestByAccount(
        { assets: [], config: { today: '2026-12-07' } as never },
        '2026-04-01',
        '2026-04-01',
      ),
    ).toEqual({});
  });
});

describe('the residency answer and the treaty', () => {
  const SG = { SG: { name: 'Singapore', interestRate: 0.15, fundGainsAbroad: true } };
  const details = (o: Record<string, unknown> = {}) => ({
    residency: null,
    treaty: '',
    treatyTds: false,
    treatyGains: false,
    regime: 'new' as const,
    otherIncome: 0,
    deductions: 0,
    advancePaid: 0,
    tdsActual: null,
    carryStcl: 0,
    carryLtcl: 0,
    ...o,
  });
  const withDetails = (rec: Record<string, ReturnType<typeof details>>, o = {}) =>
    buildTaxEstimate(
      input({
        interest: [interest({ soFar: 300_000, year: 500_000 })],
        settings: (id) => personTaxFor(rec as never, '2026-27', id),
        treaties: SG,
        ...o,
      }),
    );

  it('takes the person’s own answer for the year over the People page, and says where it came from', () => {
    const none = withDetails({});
    expect(none.people[0]).toMatchObject({ residency: 'nri', residencyFrom: 'people' });
    const asked = withDetails({ '2026-27:a': details({ residency: 'resident' }) });
    expect(asked.people[0]).toMatchObject({ residency: 'resident', residencyFrom: 'answer' });
    // a resident's NRO interest: 10% above the bank's floor, not the non-resident rate
    expect(asked.people[0]!.year.tds).toBeCloseTo(50_000, 6);
    const earlier = withDetails({ '2025-26:a': details({ residency: 'resident' }) });
    expect(earlier.people[0]).toMatchObject({ residency: 'resident', residencyFrom: 'earlier' });
    expect(earlier.people[0]!.settings.residencyAsked).toBe(false);
  });

  it('keeps the slabs for the return when they cost less, and lowers the tax at source once the banks have the papers', () => {
    const chosen = withDetails({ '2026-27:a': details({ residency: 'nri', treaty: 'SG' }) });
    const a = chosen.people[0]!;
    expect(a.treaty).toMatchObject({ code: 'SG', name: 'Singapore', tdsAtTreaty: false });
    // ₹5,00,000 at slabs: 5% of ₹1,00,000 and cess = ₹5,200, far below 15% flat
    expect(a.year.treaty).toMatchObject({ interestAtTreaty: false, saving: 0 });
    expect(a.year.tax).toBeCloseTo(5_200, 6);
    // still deducted at 30% and cess: ₹1,56,000; the treaty rate would hold back ₹75,000
    expect(a.year.tds).toBeCloseTo(156_000, 6);
    expect(a.treatyTdsCut).toBeCloseTo(81_000, 6);
    expect(a.advice.find((x) => x.key === 'treaty_tds')).toMatchObject({ amount: 81_000 });
    expect(a.advice.find((x) => x.key === 'treaty')).toBeUndefined();

    const papers = withDetails({
      '2026-27:a': details({ residency: 'nri', treaty: 'SG', treatyTds: true }),
    });
    expect(papers.people[0]!.year.tds).toBeCloseTo(75_000, 6);
    expect(papers.people[0]!.soFar.tds).toBeCloseTo(45_000, 6);
    expect(papers.people[0]!.advice.find((x) => x.key === 'treaty_tds')).toBeUndefined();
    // the refund is what was deducted over the tax due
    expect(papers.people[0]!.year.net).toBeCloseTo(5_200 - 75_000, 6);
  });

  it('uses the treaty rate in the return when the slabs would cost more', () => {
    const big = withDetails(
      { '2026-27:a': details({ residency: 'nri', treaty: 'SG' }) },
      { interest: [interest({ soFar: 3_000_000, year: 5_000_000 })] },
    );
    const y = big.people[0]!.year;
    expect(y.treaty!.interestAtTreaty).toBe(true);
    expect(y.tax).toBeCloseTo(750_000, 6);
    expect(y.treaty!.saving).toBeGreaterThan(300_000);
    expect(y.lines.find((l) => l.key === 'fd_interest')).toMatchObject({
      treaty: 'rate',
      rate: 0.15,
      tax: 750_000,
    });
    expect(big.people[0]!.advice.find((x) => x.key === 'treaty_interest')).toBeDefined();
  });

  it('leaves fund gains out only when the person claims the treaty on them, and says what a claim is worth', () => {
    const sales = [sale({ acquiredOn: '2026-06-01', proceeds: 300_000, cost: 200_000 })];
    const open = withDetails(
      { '2026-27:a': details({ residency: 'nri', treaty: 'SG' }) },
      { sales, interest: [] },
    );
    const a = open.people[0]!;
    // ₹1,00,000 short-term at 20% and cess
    expect(a.year.tax).toBeCloseTo(20_800, 6);
    expect(a.year.treaty!.gainsPotential).toBeCloseTo(20_800, 6);
    expect(a.advice.find((x) => x.key === 'treaty_gains')).toMatchObject({ saving: 20_800 });

    const claimed = withDetails(
      { '2026-27:a': details({ residency: 'nri', treaty: 'SG', treatyGains: true }) },
      { sales, interest: [] },
    );
    const c = claimed.people[0]!;
    expect(c.year.tax).toBe(0);
    expect(c.year.lines.find((l) => l.key === 'equity_stcg')).toMatchObject({
      income: 100_000,
      taxable: 0,
      tax: 0,
      treaty: 'exempt',
    });
    // the fund house still deducts, so all of it comes back
    expect(c.year.tds).toBeCloseTo(20_800, 6);
    expect(c.year.net).toBeCloseTo(-20_800, 6);
    expect(c.advice.find((x) => x.key === 'treaty_gains')).toBeUndefined();
  });

  it('ignores a treaty for a resident and for a country that is not in Settings', () => {
    const resident = withDetails({
      '2026-27:a': details({ residency: 'resident', treaty: 'SG', treatyTds: true }),
    });
    expect(resident.people[0]!.treaty).toBeNull();
    expect(resident.people[0]!.year.treaty).toBeNull();
    const unknown = withDetails({ '2026-27:a': details({ residency: 'nri', treaty: 'ZZ' }) });
    expect(unknown.people[0]!.treaty).toBeNull();
  });
});
