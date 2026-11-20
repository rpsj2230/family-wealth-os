import { beforeEach, describe, expect, it } from 'vitest';
import { parseNavAll, type AmfiScheme } from '@fwos/ingest';
import {
  estimateFigures,
  lookupFund,
  navOn,
  schemeKind,
  toCard,
  txnNav,
  type LookupIo,
  type NavPoint,
} from './fund-lookup';
import { buildAddFund, EMPTY_FUND } from './fund-edit';
import { clearFetchedHistory, dbLookupIo } from './fund-lookup-io';

/**
 * Finding a fund's official scheme and price as it is typed. The list is written the way AMFI's file is; the Motilal Oswal index
 * funds are the ones a fund was added with by hand and never matched.
 */
const LIST: AmfiScheme[] =
  parseNavAll(`Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Plan;Option;Net Asset Value;Date

Open Ended Schemes(Other Scheme - Index Funds)

Motilal Oswal Mutual Fund

147621;INF247L01AA1;-;Motilal Oswal Nifty Midcap 150 Index Fund;Regular Plan;Growth Option;20.1;13-Nov-2026
147622;INF247L01AB9;-;Motilal Oswal Nifty Midcap 150 Index Fund;Direct Plan;Growth Option;21.1;13-Nov-2026
153694;INF247L01AC7;-;Motilal Oswal Nifty Midcap 150 Momentum 50 ETF;;;21.1;13-Nov-2026

Open Ended Schemes(Equity Scheme - Large Cap Fund)

Axis Mutual Fund

120465;INF000A01AA1;-;Axis Large Cap Fund;Direct Plan;Growth Option;66.5;13-Nov-2026
120466;INF000A01AB9;INF000A01AC7;Axis Large Cap Fund;Direct Plan;IDCW Option;24.1;13-Nov-2026
112277;INF000A01AD5;-;Axis Large Cap Fund;Regular Plan;Growth Option;57.2;13-Nov-2026
`);

/** a price a day for the dates given, rising by a rupee a day from `start` */
const series = (from: string, days: number, start = 20): NavPoint[] =>
  Array.from({ length: days }, (_, i) => {
    const t = new Date(`${from}T00:00:00Z`);
    t.setUTCDate(t.getUTCDate() + i);
    return { date: t.toISOString().slice(0, 10), nav: start + i };
  });

const io = (
  over: Partial<LookupIo> = {},
  navs: NavPoint[] = series('2026-10-01', 44),
): LookupIo => ({
  haveList: async () => true,
  schemes: async () => LIST,
  scheme: async (code) => LIST.find((s) => s.code === code) ?? null,
  navs: async (_c, from) => navs.filter((n) => n.date >= from),
  ...over,
});
const TODAY = '2026-11-13';

describe('what kind of fund a scheme is', () => {
  it('reads it from the category the official list gives, and from the name when the list does not say', () => {
    expect(
      schemeKind({ name: 'X', category: 'Open Ended Schemes(Other Scheme - Index Funds)' }),
    ).toBe('Index Funds');
    expect(
      schemeKind({ name: 'X', category: 'Open Ended Schemes(Equity Scheme - Mid Cap Fund)' }),
    ).toBe('Mid Cap Fund');
    expect(schemeKind({ name: 'Nifty 50 Index Fund', category: '' })).toBe('Index Fund');
    expect(schemeKind({ name: 'Plain Fund', category: '' })).toBe('');
  });
  it('flags index funds and ETFs, and gives the plan and option', () => {
    const c = toCard(LIST.find((s) => s.code === '147622')!);
    expect(c).toMatchObject({ plan: 'Direct', option: 'Growth', index: true, kind: 'Index Funds' });
    expect(toCard(LIST.find((s) => s.code === '120465')!).index).toBe(false);
  });
});

describe('the price of a day', () => {
  const s: NavPoint[] = [
    { date: '2026-11-06', nav: 10 },
    { date: '2026-11-09', nav: 11 },
  ];
  it('is that day’s, or the last one before it (weekends and holidays have no price)', () => {
    expect(navOn(s, '2026-11-09')).toEqual({ date: '2026-11-09', nav: 11 });
    expect(navOn(s, '2026-11-08')).toEqual({ date: '2026-11-06', nav: 10 });
    expect(navOn(s, '2026-11-20')).toEqual({ date: '2026-11-09', nav: 11 });
  });
  it('is nothing before the scheme’s first price', () => expect(navOn(s, '2026-11-01')).toBeNull());
});

describe('the figures that follow from the official prices', () => {
  const flat: NavPoint[] = series('2026-01-01', 400, 10).map((p) => ({ ...p, nav: 10 }));
  it('buys each SIP instalment at its day’s price and values the units at the latest price', () => {
    const e = estimateFigures(flat, {
      startedOn: '2026-07-05',
      sipMonthly: 1000,
      today: '2026-11-13',
    })!;
    // 5 Jul, 5 Aug, 5 Sep, 5 Oct, 5 Nov
    expect(e.instalments).toBe(5);
    expect(e.invested).toBe(5000);
    expect(e.units).toBe(500);
    expect(e.value).toBe(5000);
    expect(e.basis).toBe('sip');
  });
  it('values the units that were typed, and still works out the amount put in', () => {
    const e = estimateFigures(flat, {
      startedOn: '2026-07-05',
      sipMonthly: 1000,
      units: 123.4567,
      today: '2026-11-13',
    })!;
    expect(e).toMatchObject({ units: 123.4567, value: 1234.57, basis: 'units', invested: 5000 });
  });
  it('values typed units with no SIP at all, and works nothing out from nothing', () => {
    expect(estimateFigures(flat, { units: 10, today: '2026-11-13' })).toMatchObject({
      value: 100,
      invested: null,
      instalments: 0,
    });
    expect(estimateFigures(flat, { today: '2026-11-13' })).toBeNull();
  });
  it('leaves out an instalment from before the scheme had a price', () => {
    const late = series('2026-09-01', 74, 10);
    const e = estimateFigures(late, {
      startedOn: '2026-07-05',
      sipMonthly: 1000,
      today: '2026-11-13',
    })!;
    expect(e.instalments).toBe(3); // 5 Sep, 5 Oct, 5 Nov
  });
});

describe('looking a fund up by its name', () => {
  it('matches the name that was never matched, to the Direct plan, and shows the price, the kind and that it is an index fund', async () => {
    const r = await lookupFund(io(), {
      name: 'Motilal Oswal Nifty Midcap 150 Index Growth Direct Plan',
      today: TODAY,
    });
    expect(r.state).toBe('ok');
    expect(r.scheme).toMatchObject({
      code: '147622',
      plan: 'Direct',
      option: 'Growth',
      index: true,
    });
    expect(r.certainty).toBe('high');
    expect(r.nav).toEqual({ date: '2026-11-13', nav: 63 });
    expect(r.estimate).toBeNull();
  });
  it('uses the plan saved on the fund when the name does not say', async () => {
    const r = await lookupFund(io(), {
      name: 'Motilal Oswal Nifty Midcap 150 Index Fund',
      plan: 'regular',
      today: TODAY,
    });
    expect(r.scheme?.code).toBe('147621');
    expect(r.certainty).toBe('medium');
  });
  it('chooses nothing when the name does not say Direct or Regular, and lists the closest schemes instead', async () => {
    const r = await lookupFund(io(), {
      name: 'Motilal Oswal Nifty Midcap 150 Index Fund',
      today: TODAY,
    });
    expect(r.scheme).toBeNull();
    expect(r.note).toMatch(/Direct or Regular/);
    expect(r.choices.map((c) => c.scheme.code)).toContain('147622');
    expect(r.nav).toBeNull();
  });
  it('never crosses to IDCW for a Growth name', async () => {
    const r = await lookupFund(io(), { name: 'Axis Large Cap Fund Direct Growth', today: TODAY });
    expect(r.scheme?.code).toBe('120465');
  });
  it('takes the scheme the person picked, whatever the name says', async () => {
    const r = await lookupFund(io(), {
      name: 'Motilal Oswal Nifty Midcap 150 Index Fund',
      code: '147621',
      today: TODAY,
    });
    expect(r.scheme?.code).toBe('147621');
    expect(r.reason).toBe('You chose this scheme.');
  });
  it('works out units, the amount put in and the value from the start date and the SIP', async () => {
    const flat = series('2026-01-01', 400, 10).map((p) => ({ ...p, nav: 10 }));
    const r = await lookupFund(io({}, flat), {
      name: 'Motilal Oswal Nifty Midcap 150 Index Growth Direct Plan',
      startedOn: '2026-07-05',
      sipMonthly: 1000,
      today: TODAY,
    });
    expect(r.estimate).toMatchObject({ units: 500, invested: 5000, value: 5000, instalments: 5 });
  });
  it('says so when the official list is not loaded yet, and does nothing for a name too short to look up', async () => {
    const none = await lookupFund(io({ haveList: async () => false }), {
      name: 'Motilal Oswal',
      today: TODAY,
    });
    expect(none.state).toBe('no_list');
    expect((await lookupFund(io(), { name: 'Mo', today: TODAY })).state).toBe('short');
  });
  it('still names the scheme when its prices cannot be fetched', async () => {
    const r = await lookupFund(io({}, []), {
      name: 'Motilal Oswal Nifty Midcap 150 Index Growth Direct Plan',
      today: TODAY,
    });
    expect(r.scheme?.code).toBe('147622');
    expect(r.nav).toBeNull();
    expect(r.note).toMatch(/tonight/);
  });
});

describe('the price a transaction is at', () => {
  it('is the official price of that day', async () => {
    const r = await txnNav(io(), '147622', '2026-11-10');
    expect(r).toMatchObject({ state: 'ok', navDate: '2026-11-10', nav: 60 });
    expect(r.note).toBe('The official price of 2026-11-10.');
  });
  it('is the last price before a day that had none, and says which day it is from', async () => {
    const gappy = series('2026-10-01', 44).filter(
      (p) => p.date !== '2026-11-08' && p.date !== '2026-11-09',
    );
    const r = await txnNav(io({}, gappy), '147622', '2026-11-09');
    expect(r.navDate).toBe('2026-11-07');
    expect(r.note).toMatch(/last day on or before 2026-11-09/);
  });
  it('says so when no price is known', async () => {
    const r = await txnNav(io({}, []), '147622', '2026-11-10');
    expect(r.state).toBe('none');
    expect(r.nav).toBeNull();
  });
});

describe('adding a fund that was matched while it was typed', () => {
  const d = {
    ...EMPTY_FUND,
    name: 'Motilal Oswal Nifty Midcap 150 Index Growth Direct Plan',
    ownerId: 'p1',
    invested: '5000',
    value: '5200',
  };
  it('carries the scheme, and has none when nothing was matched', () => {
    expect(buildAddFund(d, TODAY, '147622').payload?.amfiCode).toBe('147622');
    expect(buildAddFund(d, TODAY).payload?.amfiCode).toBeNull();
  });
});

describe('reading prices: stored first, the public history when they are missing or old', () => {
  beforeEach(() => clearFetchedHistory());
  const NOW = Date.parse('2026-11-13T12:00:00Z');
  /** a database with only the price table: select, eq, gte, order and range */
  const fakeDb = (rows: { nav_date: string; nav: number }[]) =>
    ({
      from: () => {
        const q: Record<string, unknown> = {
          select: () => q,
          eq: () => q,
          gte: (_c: string, v: string) => {
            q.min = v;
            return q;
          },
          order: () => q,
          range: () =>
            Promise.resolve({ data: rows.filter((r) => r.nav_date >= String(q.min)), error: null }),
        };
        return q;
      },
    }) as never;
  const mfapi = (n: number) => ({
    data: Array.from({ length: n }, (_, i) => {
      const t = new Date(Date.UTC(2026, 10, 13 - i));
      return {
        date: `${String(t.getUTCDate()).padStart(2, '0')}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${t.getUTCFullYear()}`,
        nav: String(100 - i),
      };
    }),
  });

  it('uses the stored prices when they are recent, without the network', async () => {
    let calls = 0;
    const l = dbLookupIo(fakeDb([{ nav_date: '2026-11-12', nav: 50 }]), {
      fetchJson: async () => (calls++, mfapi(5)),
      now: () => NOW,
    });
    expect(await l.navs('147622', '2026-11-01')).toEqual([{ date: '2026-11-12', nav: 50 }]);
    expect(calls).toBe(0);
  });
  it('fetches the public history for a scheme nobody holds yet, oldest first, and keeps it for the next call', async () => {
    let calls = 0;
    const l = dbLookupIo(fakeDb([]), {
      fetchJson: async () => (calls++, mfapi(20)),
      now: () => NOW,
    });
    const a = await l.navs('147622', '2026-11-05');
    expect(a[0]!.date).toBe('2026-11-05');
    expect(a[a.length - 1]).toEqual({ date: '2026-11-13', nav: 100 });
    await l.navs('147622', '2026-11-05');
    expect(calls).toBe(1);
  });
  it('fetches again when the stored prices stop a fortnight ago', async () => {
    let calls = 0;
    const l = dbLookupIo(fakeDb([{ nav_date: '2026-10-28', nav: 40 }]), {
      fetchJson: async () => (calls++, mfapi(20)),
      now: () => NOW,
    });
    const a = await l.navs('147622', '2026-10-20');
    expect(calls).toBe(1);
    expect(a[a.length - 1]!.date).toBe('2026-11-13');
  });
  it('falls back to what is stored when the network fails', async () => {
    const l = dbLookupIo(fakeDb([{ nav_date: '2026-10-28', nav: 40 }]), {
      fetchJson: async () => {
        throw new Error('down');
      },
      now: () => NOW,
    });
    expect(await l.navs('147622', '2026-10-20')).toEqual([{ date: '2026-10-28', nav: 40 }]);
  });
});
