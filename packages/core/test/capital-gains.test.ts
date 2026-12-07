import { describe, expect, it } from 'vitest';
import {
  classifyGains,
  looksLikeDebtFund,
  schedule112aCsv,
  summariseGains,
  type RealisedRow,
} from '../src/capital-gains';
import { RULES } from '../src/tax';

const row = (o: Partial<RealisedRow> = {}): RealisedRow => ({
  ownerId: 'p',
  fund: 'Sample Flexi Cap Fund',
  isin: 'INF000A01AB1',
  soldOn: '2026-08-01',
  acquiredOn: '2024-01-01',
  units: 100,
  proceeds: 20_000,
  cost: 12_000,
  ...o,
});
const rule = RULES.find((r) => r.fy === '2026-27') ?? RULES[RULES.length - 1]!;

describe('classifyGains', () => {
  it('splits short and long term at the holding period', () => {
    const [a, b] = classifyGains([row(), row({ acquiredOn: '2026-03-01' })], 12);
    expect(a!.term).toBe('long');
    expect(b!.term).toBe('short');
    expect(a!.gain).toBe(8000);
  });
  it('leaves the gain empty when the cost is unknown and flags old units', () => {
    const [a] = classifyGains([row({ cost: null, acquiredOn: '2017-05-01' })], 12);
    expect(a!.gain).toBeNull();
    expect(a!.beforeFeb2018).toBe(true);
  });
  it('recognises debt-fund names', () => {
    expect(looksLikeDebtFund('Sample Liquid Fund - Direct')).toBe(true);
    expect(looksLikeDebtFund('Sample Flexi Cap Fund')).toBe(false);
  });
});

describe('summariseGains', () => {
  it('sums equity gains per person, applies the allowance and keeps debt funds apart', () => {
    const lines = classifyGains(
      [
        row(),
        row({ soldOn: '2026-08-02', acquiredOn: '2026-06-01', proceeds: 11_000, cost: 10_000 }),
        row({ fund: 'Sample Liquid Fund', proceeds: 10_500, cost: 10_000 }),
        row({ ownerId: 'q', cost: null }),
      ],
      12,
    );
    const [p, q] = summariseGains(lines, rule);
    expect(p!.ltcg).toBe(8000);
    expect(p!.stcg).toBe(1000);
    expect(p!.debtGains).toBe(500);
    expect(p!.position!.exemptionUsed).toBe(8000); // inside the allowance: no long-term tax
    expect(p!.position!.taxableLtcg).toBe(0);
    expect(q!.unknownCost).toBe(1);
    expect(q!.ltcg).toBe(0);
  });
  it('still reports the totals when no rule is available', () => {
    expect(summariseGains(classifyGains([row()], 12), null)[0]!.position).toBeNull();
  });
});

describe('schedule112aCsv', () => {
  const lines = (fmv: number | null = 150) =>
    classifyGains(
      [
        row(),
        row({ proceeds: 30000, cost: 10000 }),
        row({ acquiredOn: '2017-06-01', fmv2018: fmv }),
        row({ acquiredOn: '2026-05-01' }),
        row({ fund: 'Sample Liquid Fund' }),
        row({ cost: null }),
      ],
      12,
    );
  it('uses the utility’s header, whole rupees, old units sale by sale and later ones as one total', () => {
    const r = schedule112aCsv(lines(), '2026-27');
    const csv = r.csv.trim().split('\r\n');
    expect(csv[0]).toBe(
      'Share/Unit acquired(1a),ISIN Code(2),Name of the Share/Unit(3),No. of Shares/Units(4),Sale-price per Share/Unit(5),Full Value of Consideration(Total Sale Value)(6) = 4 * 5,Cost of acquisition without indexation(7),Cost of acquisition(8),If the long term capital asset was acquired before 01.02.2018(9),Fair Market Value per share/unit as on 31st January 2018(10),Total Fair Market Value of capital asset as per section 55(2)(ac)(11) = 4 * 10,Expenditure wholly and exclusively in connection with transfer(12),Total deductions(13) = 7 + 12,Balance(14) = 6 - 13',
    );
    expect(csv).toHaveLength(1 + 2);
    // bought before February 2018: paid 12,000, worth 15,000 on 31 January 2018, sold for 20,000: the cost allowed is 15,000
    expect(csv[1]).toBe(
      'BE,INF000A01AB1,Sample Flexi Cap Fund,100,200,20000,12000,15000,15000,150,15000,0,15000,5000',
    );
    // the two later sales as one row: units and price are not given, only totals
    expect(csv[2]).toBe('AE,INNOTREQUIRD,CONSOLIDATED,0,0,50000,22000,22000,0,0,0,0,22000,28000');
    expect(r).toMatchObject({ rows: 2, leftOut: 0 });
  });
  it('leaves out an old sale whose 31 January 2018 price is not on file, and says so', () => {
    const r = schedule112aCsv(lines(null), '2026-27');
    expect(r).toMatchObject({ rows: 1, leftOut: 1 });
  });
  it('before 2025-26 lists later units fund by fund, and 2024-25 has the extra column', () => {
    const old = schedule112aCsv(
      classifyGains([row({ soldOn: '2024-01-10', acquiredOn: '2022-01-01' })], 12),
      '2023-24',
    ).csv.split('\r\n');
    expect(old[1]!.startsWith('AE,INF000A01AB1,Sample Flexi Cap Fund,0,0,')).toBe(true);
    const split = schedule112aCsv(
      classifyGains(
        [
          row({ soldOn: '2024-06-10', acquiredOn: '2022-01-01' }),
          row({ soldOn: '2024-09-10', acquiredOn: '2022-01-01' }),
        ],
        12,
      ),
      '2024-25',
    ).csv.split('\r\n');
    expect(
      split[0]!.startsWith('Share/Unit acquired(1a),Share/Unit Transferred(1b),ISIN Code(2)'),
    ).toBe(true);
    expect(split[1]!.startsWith('AE,BE,')).toBe(true);
    expect(split[2]!.startsWith('AE,AE,')).toBe(true);
  });
  it('the protected cost lowers the gain that is taxed', () => {
    const l = classifyGains([row({ acquiredOn: '2017-06-01', fmv2018: 150 })], 12)[0]!;
    expect(l.gain).toBe(5000);
    expect(summariseGains([l], RULES[0]!)[0]!.needsFmv).toBe(0);
  });
  it('neutralises spreadsheet formulas in names', () => {
    const r = schedule112aCsv(
      classifyGains([row({ fund: '=cmd|x', soldOn: '2024-01-10', acquiredOn: '2022-01-01' })], 12),
      '2023-24',
    );
    expect(r.csv).toContain("'=cmd|x");
  });
});
