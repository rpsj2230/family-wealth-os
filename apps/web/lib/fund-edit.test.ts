import { describe, expect, it } from 'vitest';
import {
  buildAddFund,
  buildFundSave,
  buildTxn,
  txnToSend,
  draftOf,
  EMPTY_FUND,
  savedMessage,
  typed,
  type FundEditRow,
} from './fund-edit';

const row: FundEditRow = {
  id: 'a',
  name: 'Sample Flexi Cap Fund',
  label: '',
  ownerId: 'p1',
  ownerName: 'Anil',
  units: 100.5,
  nav: 50,
  value: 5025,
  invested: 4000,
  sipMonthly: 1000,
  sipStopped: false,
  startedOn: '2022-07-05',
  plan: 'direct',
  goalIds: ['g1'],
  closed: false,
  exitLoadPct: 0.01,
  exitLoadDays: 365,
  amfiCode: '1',
  hasStatement: true,
};
const TODAY = '2026-10-26';

describe('typed', () => {
  it('reads numbers typed with commas and rupee signs', () => {
    expect(typed('₹1,25,000.50')).toBe(125000.5);
    expect(typed('')).toBeNull();
    expect(typed('abc')).toBeNaN();
  });
});

describe('buildFundSave', () => {
  it('saves the nominee only when it changed, offers it only when it was loaded, and an empty box clears it', () => {
    expect(draftOf(row).nominee).toBeUndefined();
    const withN = { ...row, nominee: 'Ragini' };
    expect(buildFundSave(withN, draftOf(withN), TODAY).payload).toBeNull();
    const r = buildFundSave(withN, { ...draftOf(withN), nominee: ' Kiran ' }, TODAY);
    expect(r.changes).toEqual(['nominee']);
    expect(r.payload).toEqual({ assetId: 'a', nominee: 'Kiran' });
    expect(buildFundSave(withN, { ...draftOf(withN), nominee: '' }, TODAY).payload).toEqual({
      assetId: 'a',
      nominee: null,
    });
    expect(
      buildFundSave(withN, { ...draftOf(withN), nominee: 'x'.repeat(201) }, TODAY).problems,
    ).toEqual(['the nominee is longer than 200 letters']);
  });

  it('has no changes when nothing was touched', () => {
    const r = buildFundSave(row, draftOf(row), TODAY);
    expect(r.changes).toEqual([]);
    expect(r.payload).toBeNull();
    expect(r.problems).toEqual([]);
  });

  it('works the value out from the units and the live price', () => {
    const d = { ...draftOf(row), units: '120' };
    const r = buildFundSave(row, d, TODAY);
    expect(r.payload).toMatchObject({
      assetId: 'a',
      units: 120,
      nav: 50,
      value: 6000,
      asOf: TODAY,
    });
    expect(r.changes).toEqual(['units']);
  });

  it('asks for the value when the fund has no live price', () => {
    const noPrice = { ...row, nav: null };
    const d = { ...draftOf(noPrice), units: '120' };
    expect(buildFundSave(noPrice, d, TODAY).problems[0]).toContain('current value');
    const ok = buildFundSave(noPrice, { ...d, value: '6,100' }, TODAY);
    expect(ok.payload).toMatchObject({ units: 120, nav: null, value: 6100 });
  });

  it('collects each changed field and names it in words', () => {
    const d = {
      ...draftOf(row),
      label: 'Our flexi fund',
      invested: '4500',
      sip: '1500',
      startedOn: '2022-08-05',
      goals: [],
      plan: 'regular',
      exitPct: '0.5',
      exitDays: '180',
    };
    const r = buildFundSave(row, d, TODAY);
    expect(r.changes).toEqual([
      'name',
      'amount invested',
      'SIP',
      'start date',
      'goal',
      'plan',
      'exit load',
    ]);
    expect(r.payload).toMatchObject({
      label: 'Our flexi fund',
      invested: 4500,
      sipMonthly: 1500,
      startedOn: '2022-08-05',
      goals: [],
      planType: 'regular',
      exitLoadPct: 0.005,
      exitLoadDays: 180,
    });
    expect(savedMessage(r.changes)).toBe(
      'Saved: name, amount invested, SIP, start date, goal, plan, exit load.',
    );
  });

  it('stops and resumes the SIP, and a cleared SIP is not left stopped', () => {
    expect(buildFundSave(row, { ...draftOf(row), sipStopped: true }, TODAY).payload).toMatchObject({
      sipStopped: true,
    });
    const cleared = buildFundSave(row, { ...draftOf(row), sip: '' }, TODAY);
    expect(cleared.payload).toMatchObject({ sipMonthly: null });
    const stoppedRow = { ...row, sipStopped: true };
    expect(
      buildFundSave(stoppedRow, { ...draftOf(stoppedRow), sipStopped: false }, TODAY).changes,
    ).toEqual(['SIP running']);
  });

  it('marks a fund with no SIP amount saved as stopped', () => {
    const none = { ...row, sipMonthly: null };
    const r = buildFundSave(none, { ...draftOf(none), sipStopped: true }, TODAY);
    expect(r.problems).toEqual([]);
    expect(r.payload).toMatchObject({ sipStopped: true });
    expect(r.payload?.sipMonthly).toBeUndefined();
    expect(r.changes).toEqual(['SIP stopped']);
  });

  it('marks a fund sold or closed, and active again', () => {
    expect(buildFundSave(row, { ...draftOf(row), closed: true }, TODAY).payload).toMatchObject({
      status: 'closed',
    });
    const closed = { ...row, closed: true };
    expect(
      buildFundSave(closed, { ...draftOf(closed), closed: false }, TODAY).payload,
    ).toMatchObject({
      status: 'active',
    });
  });

  it('saves a split between goals: a percentage goal follows the SIP, a rupee goal keeps its typed SIP', () => {
    const G1 = '11111111-1111-1111-1111-111111111111';
    const G2 = '22222222-2222-2222-2222-222222222222';
    const withSip = { ...row, sipMonthly: 75_000, sipStopped: false };
    const r = buildFundSave(
      withSip,
      {
        ...draftOf(withSip),
        goals: [
          { goalId: G1, method: 'percent', value: '60', sip: '45000' },
          { goalId: G2, method: 'amount', value: '2000', sip: '30000' },
        ],
      },
      TODAY,
    );
    expect(r.problems).toEqual([]);
    expect(r.payload?.goals).toEqual([
      { goalId: G1, method: 'percent', value: 60, sip: null },
      { goalId: G2, method: 'amount', value: 2_000, sip: 30_000 },
    ]);
  });

  it('refuses a split over 100% or a SIP split over the SIP', () => {
    const G1 = '11111111-1111-1111-1111-111111111111';
    const G2 = '22222222-2222-2222-2222-222222222222';
    const withSip = { ...row, sipMonthly: 10_000, sipStopped: false };
    const r = buildFundSave(
      withSip,
      {
        ...draftOf(withSip),
        goals: [
          { goalId: G1, method: 'percent', value: '70', sip: '8000' },
          { goalId: G2, method: 'percent', value: '40', sip: '5000' },
        ],
      },
      TODAY,
    );
    expect(r.payload).toBeNull();
    expect(r.problems.join(' ')).toMatch(/110%/);
    // the percentages' share of the SIP: 110% of ₹10,000
    expect(r.problems.join(' ')).toMatch(/SIP split adds up to ₹11,000/);
  });

  it('leaves an unchanged split alone', () => {
    const split = {
      ...row,
      goalIds: ['g1', 'g2'],
      goalShares: [
        { goalId: 'g1', method: 'percent' as const, value: 50, sip: null },
        { goalId: 'g2', method: 'amount' as const, value: 1_000, sip: null },
      ],
    };
    expect(buildFundSave(split, draftOf(split), TODAY).payload).toBeNull();
  });

  it('refuses what cannot be saved, and says which box to look at', () => {
    const r = buildFundSave(
      row,
      {
        ...draftOf(row),
        units: 'many',
        invested: '-5',
        sip: '0',
        startedOn: '2030-01-01',
        exitPct: '50',
        label: 'x'.repeat(121),
      },
      TODAY,
    );
    expect(r.payload).toBeNull();
    expect(r.problems).toEqual(
      expect.arrayContaining([
        'units held',
        'amount invested',
        'SIP amount',
        'start date (today or earlier)',
      ]),
    );
    expect(r.problems.some((p) => p.startsWith('exit load'))).toBe(true);
    expect(r.problems.some((p) => p.includes('120 characters'))).toBe(true);
  });

  it('clears the exit load when both boxes are emptied', () => {
    const r = buildFundSave(row, { ...draftOf(row), exitPct: '', exitDays: '' }, TODAY);
    expect(r.payload).toMatchObject({ exitLoadPct: null, exitLoadDays: null });
  });
});

describe('buildAddFund', () => {
  it('needs a name, a person, the amount invested and the value', () => {
    const r = buildAddFund(EMPTY_FUND, TODAY);
    expect(r.payload).toBeNull();
    expect(r.problems).toEqual(
      expect.arrayContaining([
        'the fund name (2 to 120 characters)',
        'whose fund it is',
        'the amount invested',
        'the current value',
      ]),
    );
  });
  it('builds the payload from what was typed', () => {
    const r = buildAddFund(
      {
        ...EMPTY_FUND,
        ownerId: 'p1',
        name: ' New Fund ',
        invested: '1,00,000',
        value: '1,10,000',
        units: '500',
        sip: '5000',
        plan: 'direct',
        startedOn: '2024-01-05',
      },
      TODAY,
    );
    expect(r.payload).toEqual({
      ownerId: 'p1',
      name: 'New Fund',
      invested: 100000,
      value: 110000,
      units: 500,
      startedOn: '2024-01-05',
      sipMonthly: 5000,
      planType: 'direct',
      goals: [],
      amfiCode: null,
    });
  });
});

describe('buildTxn', () => {
  const ok = {
    asset: 'a',
    date: '2026-10-01',
    kind: 'sip',
    amount: '5000',
    units: '',
    nav: '125.5',
  };
  it('accepts units or a price', () => {
    expect(buildTxn(ok, TODAY).values).toMatchObject({ amount: '5000', nav: '125.5', units: '' });
    expect(buildTxn({ ...ok, nav: '', units: '39.8' }, TODAY).problems).toEqual([]);
  });
  it('refuses a missing amount, a future date and an unknown type', () => {
    expect(buildTxn({ ...ok, amount: '' }, TODAY).problems).toContain('the amount');
    // neither units nor a price is fine: the day's published price is looked up when it is saved
    expect(buildTxn({ ...ok, nav: '' }, TODAY).problems).toEqual([]);
    expect(buildTxn({ ...ok, date: '2027-01-01' }, TODAY).problems).toContain(
      'the date (today or earlier)',
    );
    expect(buildTxn({ ...ok, kind: 'gift' }, TODAY).problems).toContain('the type');
  });
  it('takes a price day for a purchase, on or after the date; other kinds ignore it', () => {
    const buy = { ...ok, kind: 'purchase', date: '2026-10-01' };
    expect(buildTxn({ ...buy, priceOn: '2026-10-05' }, TODAY).values).toMatchObject({
      price_on: '2026-10-05',
    });
    expect(buildTxn({ ...buy, priceOn: '2026-09-30' }, TODAY).problems).toContain(
      'the price day (the date or a later day)',
    );
    expect(buildTxn(buy, TODAY).values).not.toHaveProperty('price_on');
    const sale = buildTxn({ ...ok, kind: 'redeem', priceOn: '2026-10-05' }, TODAY);
    expect(sale.problems).toEqual([]);
    expect(sale.values).not.toHaveProperty('price_on');
  });
  it('leaves out a price the panel filled in for a purchase, so the server takes the price of its day', () => {
    const v = {
      asset: 'a',
      date: '2026-10-01',
      kind: 'purchase',
      amount: '5000',
      units: '',
      nav: '125.5',
    };
    expect(txnToSend(v, false).nav).toBe('');
    // typed by the person, typed units, or a sale: sent as they are
    expect(txnToSend(v, true).nav).toBe('125.5');
    expect(txnToSend({ ...v, units: '39.8' }, false).nav).toBe('125.5');
    expect(txnToSend({ ...v, kind: 'redeem' }, false).nav).toBe('125.5');
  });
  it('a sale of every unit needs only the amount received: the units are what is held on the date', () => {
    const r = buildTxn({ ...ok, kind: 'redeem', nav: '', units: '12', all: true }, TODAY);
    expect(r.problems).toEqual([]);
    expect(r.values).toMatchObject({ kind: 'redeem', units: '', all: '1' });
    expect(buildTxn({ ...ok, kind: 'sip', all: true }, TODAY).problems).toContain(
      'a sale or switch out (only those can be for every unit)',
    );
  });
});

describe('the SIP date in the edit panel', () => {
  const row = {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Sample Fund',
    label: '',
    ownerId: 'o1',
    ownerName: 'Anil',
    units: 10,
    nav: 100,
    value: 1000,
    invested: 900,
    sipMonthly: 5000,
    sipStopped: false,
    startedOn: '2026-10-25',
    plan: 'direct' as const,
    goalIds: [],
    closed: false,
    exitLoadPct: null,
    exitLoadDays: null,
    amfiCode: '100',
    hasStatement: false,
  };
  it('saves a day of the month, clears it when emptied, and refuses anything else', () => {
    const draft = draftOf(row);
    expect(draft.sipDay).toBe('');
    expect(buildFundSave(row, { ...draft, sipDay: '4' }, '2026-11-18').payload?.sipDay).toBe(4);
    expect(
      buildFundSave(
        { ...row, sipDay: 4 },
        { ...draftOf({ ...row, sipDay: 4 }), sipDay: '' },
        '2026-11-18',
      ).payload?.sipDay,
    ).toBeNull();
    for (const bad of ['0', '32', '4th', '1.5'])
      expect(buildFundSave(row, { ...draft, sipDay: bad }, '2026-11-18').problems).toContain(
        'SIP date (a day of the month, 1 to 31)',
      );
  });
});
