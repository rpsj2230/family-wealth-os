import { describe, expect, it } from 'vitest';
import {
  buildTaxEstimate,
  DEFAULT_CONFIG,
  personTaxFor,
  RULES,
  schedule112aCsv,
  tablesToXlsx,
  type Advice,
} from '@fwos/core';
import {
  adviceWords,
  gainWindow,
  LINE_ORDER,
  lineHow,
  longTermLines,
  shownLines,
  taxReturnTables,
  treatyChoices,
} from './tax-now';

const rule = RULES.find((r) => r.fy === '2026-27')!;
const details = (o: Record<string, unknown>) => ({
  residency: 'nri' as const,
  treaty: 'SG',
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
const estimate = (own: Record<string, unknown> | null = null) =>
  buildTaxEstimate({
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
        id: 'c',
        name: 'C',
        dob: '2012-06-01',
        isMinor: true,
        guardianId: 'a',
        residency: 'NRI',
        role: 'child',
      },
    ],
    sales: [
      {
        ownerId: 'a',
        fund: 'Sample Flexi Cap Fund',
        category: 'Equity Scheme - Flexi Cap Fund',
        isin: 'INF000A01AB1',
        soldOn: '2026-08-12',
        acquiredOn: '2024-02-10',
        units: 1000,
        proceeds: 250_000,
        cost: 160_000,
      },
      {
        ownerId: 'c',
        fund: 'Sample Flexi Cap Fund',
        category: 'Equity Scheme - Flexi Cap Fund',
        isin: 'INF000A01AB1',
        soldOn: '2026-06-10',
        acquiredOn: '2024-02-10',
        units: 100,
        proceeds: 30_000,
        cost: 20_000,
      },
      {
        ownerId: 'a',
        fund: 'Sample Small Cap Fund',
        category: 'Equity Scheme - Small Cap Fund',
        isin: 'INF000A01CD2',
        soldOn: '2026-09-20',
        acquiredOn: '2026-01-15',
        units: 400,
        proceeds: 200_000,
        cost: 120_000,
      },
    ],
    interest: [
      {
        ownerId: 'a',
        kind: 'deposit',
        bank: 'Bank',
        label: 'NRO deposit',
        accountKind: 'NRO',
        soFar: 520_000,
        year: 780_000,
      },
      {
        ownerId: 'a',
        kind: 'deposit',
        bank: 'Bank',
        label: 'NRE deposit',
        accountKind: 'NRE',
        soFar: 300_000,
        year: 450_000,
      },
      {
        ownerId: 'a',
        kind: 'savings',
        bank: 'Bank',
        label: 'Savings',
        accountKind: null,
        soFar: 9_000,
        year: 13_000,
      },
    ],
    settings: (id) =>
      personTaxFor(own ? ({ '2026-27:a': details(own) } as never) : {}, '2026-27', id),
    treaties: DEFAULT_CONFIG.incomeTax.treaties,
    tdsRates: {
      nriInterest: DEFAULT_CONFIG.rates.nroTaxRate,
      nriStcg: DEFAULT_CONFIG.incomeTax.nriStcgTds,
      nriLtcg: DEFAULT_CONFIG.incomeTax.nriLtcgTds,
      nriOtherGains: DEFAULT_CONFIG.incomeTax.nriOtherGainsTds,
      residentInterest: DEFAULT_CONFIG.incomeTax.residentInterestTds,
      residentInterestFloor: DEFAULT_CONFIG.incomeTax.residentInterestTdsFloor,
    },
    advanceFloor: DEFAULT_CONFIG.incomeTax.advanceTaxFloor,
    harvest: { a: { unbookedLongGain: 200_000, standingLoss: 60_000 } },
  });

describe('the rows of the breakdown', () => {
  it('shows only sources with something in them, in a fixed order', () => {
    const p = estimate().people[0]!;
    expect(shownLines(p.soFar, p.year)).toEqual([
      'equity_stcg',
      'equity_ltcg',
      'fd_interest',
      'savings_interest',
    ]);
    expect(LINE_ORDER).toHaveLength(7);
  });
  it('says how each is taxed from the year’s rules', () => {
    const p = estimate().people[0]!;
    const of = (k: string) => p.soFar.lines.find((l) => l.key === k)!;
    expect(lineHow(of('equity_stcg'), rule)).toBe('20% flat');
    expect(lineHow(of('equity_ltcg'), rule)).toBe('12.5% above the first ₹1,25,000 a year');
    expect(lineHow(of('fd_interest'), rule)).toBe('slab rates');
  });
});

describe('advice in words', () => {
  const ctx = { rule, fyEnd: '2027-03-31', nri: true };
  it('writes every kind of advice the engine can give, with its amounts', () => {
    const p = estimate().people[0]!;
    const keys = p.advice.map((a) => a.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        'allowance',
        'losses',
        'nre',
        'treaty',
        'refund',
        'short_term',
        'minor',
      ]),
    );
    for (const a of p.advice) {
      const w = adviceWords(a, ctx);
      expect(w.title.length).toBeGreaterThan(5);
      expect(w.text.length).toBeGreaterThan(20);
      expect(w.text).not.toMatch(/undefined|NaN/);
      expect(w.title).not.toMatch(/undefined|NaN/);
    }
    const allow = adviceWords(
      p.advice.find((a) => a.key === 'allowance')!,
      ctx,
    );
    expect(allow.text).toContain('₹25,000 of long-term gains');
    expect(allow.text).toContain('31 Mar 2027');
    expect(allow.saving).toBe('about ₹3,250');
    expect(allow.href).toBe('/tax?tab=harvest');
    const minor = adviceWords(
      p.advice.find((a) => a.key === 'minor')!,
      ctx,
    );
    expect(minor.title).toBe('C is taxed with you until 1 Jun 2030');
  });
  it('covers the kinds the sample does not reach', () => {
    const all: Advice[] = [
      { key: 'allowance_used', amount: 10, rate: 0.125, saving: null },
      { key: 'regime', saving: 1200, other: 'old' },
      { key: 'spread', name: 'B', amount: 1000, saving: 50 },
      { key: 'refund', amount: 900, saving: 900 },
      { key: 'nil_band', amount: 400, saving: null },
      { key: 'form15', amount: 30, saving: 30 },
      { key: 'carry', amount: 77, saving: null },
      { key: 'minor', name: 'C', saving: null },
    ];
    for (const a of all) {
      const w = adviceWords(a, { ...ctx, nri: false });
      expect(w.title).not.toBe('');
      expect(`${w.title} ${w.text}`).not.toMatch(/undefined|NaN/);
    }
    expect(adviceWords(all[1]!, ctx).title).toBe('The old tax regime would cost less this year');
    expect(adviceWords(all[7]!, ctx).title).toBe('C is taxed with you until the 18th birthday');
  });
});

describe('the sheets for the return', () => {
  it('splits gains into the five windows by the date of sale', () => {
    expect(
      [
        '2026-04-01',
        '2026-06-15',
        '2026-06-16',
        '2026-09-15',
        '2026-09-16',
        '2026-12-15',
        '2026-12-16',
        '2027-03-15',
        '2027-03-16',
        '2027-03-31',
      ].map(gainWindow),
    ).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4]);
  });
  it('lays the year out schedule by schedule, and the figures agree with the engine', () => {
    const e = estimate();
    const p = e.people[0]!;
    const t = taxReturnTables(p, e, rule, { a: 'A', c: 'C' });
    expect(t.map((x) => x.id)).toEqual([
      'computation',
      'gains',
      'special',
      'interest',
      'tds',
      'sales',
    ]);
    const row = (item: string) => t[0]!.rows.find((r) => r.item === item)!;
    expect(row('Tax for the year').amount).toBe(Math.round(p.year.tax));
    expect(row('Interest on fixed deposits').amount).toBe(780_000);
    expect(row('Interest not taxed in India (NRE, FCNR)').amount).toBe(450_000);
    const lt = t[1]!.rows.find((r) => String(r.kind).startsWith('Long-term, equity'))!;
    // the child's sale in June and the parent's in August
    expect(lt).toMatchObject({
      sales: 2,
      sale: 280_000,
      cost: 180_000,
      gain: 100_000,
      w0: 10_000,
      w1: 90_000,
    });
    expect(t[5]!.rows[0]).toMatchObject({ whose: 'C', window: 'Up to 15 Jun' });
    expect(t[3]!.rows.find((r) => r.account === 'Savings')!.treatment).toMatch(
      /check the account type/,
    );
    // an Excel file can be made from them
    expect(tablesToXlsx(t, ['x']).byteLength).toBeGreaterThan(1000);
  });
  it('feeds the long-term equity sales to the utility’s CSV, the child’s included', () => {
    const p = estimate().people[0]!;
    const out = schedule112aCsv(longTermLines(p, rule), '2026-27');
    expect(out.csv.trim().split('\r\n')[1]).toBe(
      'AE,INNOTREQUIRD,CONSOLIDATED,0,0,280000,180000,180000,0,0,0,0,180000,100000',
    );
  });
});

describe('the Singapore treaty in words and in the working paper', () => {
  const ctx = { rule, fyEnd: '2027-03-31', nri: true };
  it('names the treaty where it decides a line, and offers the choices from Settings', () => {
    const p = estimate({ treatyGains: true }).people[0]!;
    const of = (k: string) => p.soFar.lines.find((l) => l.key === k)!;
    expect(lineHow(of('equity_stcg'), rule, 'Singapore')).toBe(
      'not taxed in India: Singapore treaty, as claimed',
    );
    expect(lineHow({ ...of('fd_interest'), treaty: 'rate', rate: 0.15 }, rule, 'Singapore')).toBe(
      '15% of the gross amount: Singapore treaty',
    );
    expect(treatyChoices(DEFAULT_CONFIG.incomeTax.treaties)).toEqual([
      { code: 'SG', name: 'Singapore', interestRate: 0.15, fundGainsAbroad: true },
    ]);
  });
  it('says what the papers at the bank and the claim on fund gains are worth', () => {
    const p = estimate({}).people[0]!;
    const tds = adviceWords(
      p.advice.find((a) => a.key === 'treaty_tds')!,
      ctx,
    );
    expect(tds.title).toMatch(/^Give your banks the Singapore treaty papers: about ₹[\d,]+ less/);
    expect(tds.text).toContain('15%');
    expect(tds.text).toContain('tax residency certificate');
    expect(tds.saving).toBeNull();
    const gains = adviceWords(
      p.advice.find((a) => a.key === 'treaty_gains')!,
      ctx,
    );
    expect(gains.title).toBe('The Singapore treaty may take fund gains out of Indian tax');
    expect(gains.text).toContain('Ask a tax adviser first');
    expect(gains.saving).toMatch(/^about ₹/);
    // with no country named, the general line points at "Your details"
    const none = estimate().people[0]!;
    expect(
      adviceWords(
        none.advice.find((a) => a.key === 'treaty')!,
        ctx,
      ).text,
    ).toContain('Your details');
  });
  it('puts the claim, and what comes back source by source, into the working paper', () => {
    const e = estimate({ treatyGains: true, treatyTds: true });
    const p = e.people[0]!;
    const tables = taxReturnTables(p, e, rule, { a: 'A', c: 'C' });
    const comp = tables.find((t) => t.id === 'computation')!;
    expect(comp.note).toContain('living in Singapore');
    expect(
      comp.rows.find((r) => String(r.item).startsWith('Fund gains claimed as not taxable')),
    ).toBeDefined();
    const tds = tables.find((t) => t.id === 'tds')!;
    expect(tds.columns.map((c) => c.key)).toEqual(['from', 'head', 'income', 'tds', 'tax', 'back']);
    // gains are not taxed, so everything the fund houses deducted comes back
    const st = tds.rows.find((r) => String(r.from).startsWith('Equity funds sold within'))!;
    expect(st.tax).toBe(0);
    expect(st.back).toBe(st.tds);
    expect(Number(tds.total!.back)).toBeCloseTo(p.year.tds - p.year.tax, 0);
  });
});
