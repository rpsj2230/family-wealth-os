import { describe, expect, it } from 'vitest';
import {
  bankSaleRef,
  bankSalesToSetAside,
  fundHouse,
  narrationNames,
  planBankPurchases,
  planBankSales,
  saleNav,
  unitsHeldOn,
  type BankSaleFund,
  type BankPurchaseLine,
  type BankSaleLine,
} from './fund-bank-sale';
import { matchLines } from './fund-import-diff';
import { isProvisionalSource, statementOutranks } from './fund-precedence';

const settings = {
  today: '2026-11-20',
  days: 60,
  fullShare: 0.9,
  settleDays: 2,
  navGapDays: 10,
};

/** prices every weekday from 1 Oct to 19 Nov 2026 at a fixed level */
const navsAt = (nav: number) => {
  const out: { date: string; nav: number }[] = [];
  for (
    let t = Date.parse('2026-10-01T00:00:00Z');
    t <= Date.parse('2026-11-19T00:00:00Z');
    t += 86_400_000
  ) {
    const d = new Date(t);
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    out.push({ date: d.toISOString().slice(0, 10), nav });
  }
  return out;
};

const fund = (over: Partial<BankSaleFund> & { assetId: string }): BankSaleFund => ({
  ownerId: 'rupash',
  names: ['HDFC Mid Cap Opportunities Fund'],
  status: 'active',
  units: 1000,
  unitsAsOf: '2026-10-31',
  coveredTo: '2026-10-31',
  lines: [],
  navs: navsAt(100),
  ...over,
});

const credit = (over: Partial<BankSaleLine> = {}): BankSaleLine => ({
  id: 'line-1',
  accountId: 'acct-1',
  ownerId: 'rupash',
  date: '2026-11-12',
  amount: 25_000,
  narration: 'NEFT CR HDFC MUTUAL FUND REDEMPTION',
  ...over,
});

describe('planBankSales', () => {
  it('records a partial sale against the one fund that fits, at the price of the sale day', () => {
    const plan = planBankSales({
      lines: [credit()],
      funds: [fund({ assetId: 'f1' })],
      recordedRefs: new Set(),
      settings,
    });
    expect(plan.ask).toEqual([]);
    expect(plan.record).toHaveLength(1);
    const r = plan.record[0]!;
    expect(r.fundId).toBe('f1');
    // credit Thu 12 Nov, two working days to settle: the price of Tue 10 Nov
    expect(r.date).toBe('2026-11-10');
    expect(r.units).toBe(250);
    expect(r.all).toBe(false);
    expect(r.held).toBe(1000);
    expect(r.ref).toBe(bankSaleRef('line-1'));
    expect(r.note).toMatch(/^Estimated from a bank credit, awaiting the fund statement/);
  });

  it('takes a credit of nearly the whole value as every unit sold (exit load and tax withheld)', () => {
    const plan = planBankSales({
      lines: [credit({ amount: 93_500 })],
      funds: [fund({ assetId: 'f1' })],
      recordedRefs: new Set(),
      settings,
    });
    expect(plan.record[0]).toMatchObject({ fundId: 'f1', all: true, units: 1000 });
  });

  it('counts the SIP instalments after the last count in the units held', () => {
    const f = fund({
      assetId: 'f1',
      lines: [{ date: '2026-11-05', units: 50, source: 'estimate', sourceRef: 'est:2026-11-05' }],
    });
    expect(unitsHeldOn(f, '2026-11-10')).toBe(1050);
    expect(unitsHeldOn(f, '2026-11-04')).toBe(1000);
    const plan = planBankSales({
      lines: [credit({ amount: 100_000 })],
      funds: [f],
      recordedRefs: new Set(),
      settings,
    });
    expect(plan.record[0]).toMatchObject({ all: true, units: 1050, held: 1050 });
  });

  it('a named fund house narrows the funds that fit', () => {
    const plan = planBankSales({
      lines: [credit({ narration: 'NEFT-ICICI PRUDENTIAL MF-REDEMPTION' })],
      funds: [
        fund({ assetId: 'hdfc' }),
        fund({ assetId: 'icici', names: ['ICICI Prudential Bluechip Fund'] }),
      ],
      recordedRefs: new Set(),
      settings,
    });
    expect(plan.record.map((r) => r.fundId)).toEqual(['icici']);
  });

  it('asks when several funds fit and nothing tells them apart', () => {
    const plan = planBankSales({
      lines: [credit({ narration: 'NEFT CR BSE LIMITED' })],
      funds: [
        fund({ assetId: 'a', names: ['Axis Large Cap Fund'] }),
        fund({ assetId: 'b', names: ['Kotak Small Cap Fund'] }),
      ],
      recordedRefs: new Set(),
      settings,
    });
    expect(plan.record).toEqual([]);
    expect(plan.ask).toHaveLength(1);
    expect(plan.ask[0]!.candidates.sort()).toEqual(['a', 'b']);
    expect(plan.ask[0]!.why).toMatch(/2 funds could have paid/);
  });

  it('several fit, but only one is worth the whole credit: that one, every unit', () => {
    const plan = planBankSales({
      lines: [credit({ narration: 'NEFT CR CAMS', amount: 19_000 })],
      funds: [
        fund({ assetId: 'small', names: ['Axis Large Cap Fund'], units: 200 }),
        fund({ assetId: 'big', names: ['Kotak Small Cap Fund'], units: 5000 }),
      ],
      recordedRefs: new Set(),
      settings,
    });
    expect(plan.record[0]).toMatchObject({ fundId: 'small', all: true, units: 200 });
  });

  it('never picks a fund a statement already covers on that day, nor another person’s fund', () => {
    const plan = planBankSales({
      lines: [credit()],
      funds: [
        fund({ assetId: 'covered', coveredTo: '2026-11-15' }),
        fund({ assetId: 'ragini', ownerId: 'ragini' }),
      ],
      recordedRefs: new Set(),
      settings,
    });
    expect(plan.record).toEqual([]);
    expect(plan.ask[0]!.candidates).toEqual([]);
    expect(plan.ask[0]!.why).toMatch(/on a fund statement/);
  });

  it('a credit larger than any fund held is asked about, not forced on a fund', () => {
    const plan = planBankSales({
      lines: [credit({ amount: 500_000 })],
      funds: [fund({ assetId: 'f1' })],
      recordedRefs: new Set(),
      settings,
    });
    expect(plan.record).toEqual([]);
    expect(plan.ask[0]!.why).toMatch(/No fund of the holder held/);
  });

  it('passes over a line already recorded, an old line, a dividend, and everything when switched off', () => {
    const lines = [
      credit({ id: 'done' }),
      credit({ id: 'old', date: '2026-08-01' }),
      credit({ id: 'div', narration: 'HDFC MF IDCW PAYOUT' }),
    ];
    const plan = planBankSales({
      lines,
      funds: [fund({ assetId: 'f1' })],
      recordedRefs: new Set([bankSaleRef('done')]),
      settings,
    });
    expect(plan.record).toEqual([]);
    expect(plan.ask).toEqual([]);
    expect(plan.passed).toEqual({
      'already recorded': 1,
      'outside the window': 1,
      'a dividend': 1,
    });
    const off = planBankSales({
      lines: [credit()],
      funds: [fund({ assetId: 'f1' })],
      recordedRefs: new Set(),
      settings: { ...settings, days: 0 },
    });
    expect(off.record).toEqual([]);
  });

  it('two credits from one fund never sell the same units twice', () => {
    const plan = planBankSales({
      lines: [
        credit({ id: 'a', amount: 60_000 }),
        credit({ id: 'b', date: '2026-11-13', amount: 60_000 }),
      ],
      funds: [fund({ assetId: 'f1' })],
      recordedRefs: new Set(),
      settings,
    });
    expect(plan.record).toHaveLength(1);
    expect(plan.record[0]!.units).toBe(600);
    // 400 units left at ₹100 is ₹40,000: the second credit does not fit
    expect(plan.ask[0]!.lineId).toBe('b');
  });
});

describe('fund house words', () => {
  it('reads the house from a fund name and finds it in a narration in its other spellings', () => {
    expect(fundHouse(['Parag Parikh Flexi Cap Fund'])).toBe('parag');
    expect(fundHouse(['My retirement', 'Aditya Birla Sun Life Frontline Equity'])).toBe('aditya');
    expect(narrationNames('NEFT PPFAS MUTUAL FUND', 'parag')).toBe(true);
    expect(narrationNames('ABSLMF REDEMPTION PAYOUT', 'aditya')).toBe(true);
    expect(narrationNames('NEFT IDFCMF REDEMPTION', 'bandhan')).toBe(true);
    expect(narrationNames('NEFT CR BSE LIMITED', 'hdfc')).toBe(false);
  });
});

describe('saleNav', () => {
  const navs = navsAt(100);
  it('uses the price the settlement days before the credit, skipping the weekend', () => {
    expect(saleNav(navs, '2026-11-16', 2, 10)?.date).toBe('2026-11-12'); // Mon → Thu
    expect(saleNav(navs, '2026-11-16', 1, 10)?.date).toBe('2026-11-13'); // Mon → Fri
    expect(saleNav(navs, '2026-11-16', 0, 10)?.date).toBe('2026-11-13'); // at least the day before
  });
  it('gives no price when the last one is too old', () => {
    expect(saleNav(navs, '2027-01-30', 2, 10)).toBeNull();
  });
});

describe('bankSalesToSetAside', () => {
  const lines = [
    { assetId: 'f1', date: '2026-11-10', source: 'bank', sourceRef: 'bank:line-1' },
    { assetId: 'f1', date: '2026-11-05', source: 'bank', sourceRef: 'est:2026-11-05' },
    { assetId: 'f2', date: '2026-11-11', source: 'bank', sourceRef: 'bank:gone' },
    { assetId: 'f2', date: '2026-11-11', source: 'cas', sourceRef: 'x' },
  ];
  it('a statement covering the day sets the estimate and its instalments aside; a lost bank line undoes it', () => {
    const out = bankSalesToSetAside({
      funds: [
        { assetId: 'f1', coveredTo: '2026-11-30' },
        { assetId: 'f2', coveredTo: '2026-10-31' },
      ],
      lines,
      bankLineIds: new Set(['line-1']),
    });
    expect(out.map((o) => [o.ref, o.undo])).toEqual([
      ['bank:line-1', false],
      ['est:2026-11-05', false],
      ['bank:gone', true],
    ]);
  });
  it('nothing while no statement covers the day and the bank line is there', () => {
    expect(
      bankSalesToSetAside({
        funds: [{ assetId: 'f1', coveredTo: '2026-10-31' }],
        lines: lines.slice(0, 2),
        bankLineIds: new Set(['line-1']),
      }),
    ).toEqual([]);
  });
});

describe('a fund statement and an estimated sale', () => {
  it('the estimate is provisional and outranked', () => {
    expect(isProvisionalSource('bank')).toBe(true);
    expect(isProvisionalSource('cas')).toBe(false);
    expect(statementOutranks('bank')).toBe(true);
  });
  it('is never taken for the statement’s own line, even with the same date, units and amount', () => {
    const m = matchLines(
      [{ key: 'cas-1', date: '2026-11-10', kind: 'redeem', units: -250, amount: -25_000 } as never],
      [
        {
          key: 'bank:line-1',
          date: '2026-11-10',
          kind: 'redeem',
          units: -250,
          amount: -25_000,
          source: 'bank',
        } as never,
      ],
      { units: 0.001, money: 1 },
    );
    expect(m.fresh).toHaveLength(1);
    expect(m.unmatched).toHaveLength(0);
  });
});

describe('planBankPurchases', () => {
  const debit = (over: Partial<BankPurchaseLine> = {}): BankPurchaseLine => ({
    id: 'deb-1',
    accountId: 'acct-1',
    ownerId: 'ragini',
    date: '2026-11-18',
    amount: 99_995,
    narration: 'ACH DR INDIAN CLEARING CORP NIPPON INDIA MF',
    ...over,
  });
  const buySettings = { ...settings, stampDutyPct: 0.00005 };
  const nippon = fund({
    assetId: 'nippon',
    ownerId: 'ragini',
    names: ['Nippon India Small Cap Fund'],
    navs: navsAt(200),
  });
  const bandhan = fund({
    assetId: 'bandhan',
    ownerId: 'ragini',
    names: ['Bandhan Small Cap Fund'],
    navs: navsAt(50),
  });

  it('records a debit to a fund house as an estimated purchase of the one fund of that house', () => {
    const plan = planBankPurchases({
      lines: [debit()],
      funds: [nippon, bandhan],
      recordedRefs: new Set(),
      settings: buySettings,
    });
    expect(plan.ask).toEqual([]);
    expect(plan.record).toHaveLength(1);
    const r = plan.record[0]!;
    expect(r).toMatchObject({ fundId: 'nippon', date: '2026-11-18', amount: 99_995, nav: 200 });
    // the amount less stamp duty, at the day's price
    expect(r.units).toBeCloseTo((99_995 * (1 - 0.00005)) / 200, 4);
    expect(r.ref).toBe(bankSaleRef('deb-1'));
  });

  it('records a line once, and leaves a fund a statement already covers for that day', () => {
    expect(
      planBankPurchases({
        lines: [debit()],
        funds: [nippon],
        recordedRefs: new Set([bankSaleRef('deb-1')]),
        settings: buySettings,
      }).record,
    ).toEqual([]);
    const covered = { ...nippon, coveredTo: '2026-11-20' };
    const plan = planBankPurchases({
      lines: [debit()],
      funds: [covered],
      recordedRefs: new Set(),
      settings: buySettings,
    });
    expect(plan.record).toEqual([]);
    expect(plan.ask).toHaveLength(1);
  });

  it('asks when the narration names no house and several funds fit; takes the one bought before for that amount', () => {
    const plain = debit({ narration: 'ACH DR INDIAN CLEARING CORP' });
    const ask = planBankPurchases({
      lines: [plain],
      funds: [nippon, bandhan],
      recordedRefs: new Set(),
      settings: buySettings,
    });
    expect(ask.record).toEqual([]);
    expect(ask.ask[0]!.candidates.sort()).toEqual(['bandhan', 'nippon']);
    const before = {
      ...bandhan,
      lines: [{ date: '2026-10-06', units: 1999.9, source: 'csv', amount: 99_995 }],
    };
    const pick = planBankPurchases({
      lines: [plain],
      funds: [nippon, before],
      recordedRefs: new Set(),
      settings: buySettings,
    });
    expect(pick.record.map((r) => r.fundId)).toEqual(['bandhan']);
  });

  it('passes over a SIP instalment the plan already assumed', () => {
    const sip = {
      ...nippon,
      lines: [{ date: '2026-11-17', units: 50, source: 'estimate', amount: 10_000 }],
    };
    const plan = planBankPurchases({
      lines: [debit({ amount: 10_000 })],
      funds: [sip],
      recordedRefs: new Set(),
      settings: buySettings,
    });
    expect(plan.record).toEqual([]);
    expect(plan.ask).toEqual([]);
    expect(plan.passed['a SIP instalment already assumed']).toBe(1);
  });
});
