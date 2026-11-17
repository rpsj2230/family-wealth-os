import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { testDb } from './test-db';

/**
 * The server actions behind the panels, against an in-memory database and a fake network: a transaction on a fund that was never
 * matched matches it first (when the official list points to one scheme) and shows its price; a fund added with a scheme follows its
 * price from the first day; nothing is matched across Direct / Regular.
 */
const HH = 'h-1';
const OWNER = '11111111-1111-1111-1111-111111111111';
const MOTILAL = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const AMBIGUOUS = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const MATCHED = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

const scheme = (code: string, name: string, plan: string, isin: string) => ({
  code,
  name,
  plan,
  option: 'Growth Option',
  amc: 'Motilal Oswal Mutual Fund',
  category: 'Open Ended Schemes(Other Scheme - Index Funds)',
  isin_growth: isin,
  isin_reinvest: null,
});
const pos = (asset_id: string, fund_name: string, amfi_code: string | null) => ({
  asset_id,
  household_id: HH,
  fund_name,
  amfi_code,
  isin: null,
  plan_type: 'regular_or_unknown',
  no_price_source: false,
});

const w = testDb({
  tables: {
    amfi_schemes: [
      scheme('147621', 'Motilal Oswal Nifty Midcap 150 Index Fund', 'Regular Plan', 'INF247L01AA1'),
      scheme('147622', 'Motilal Oswal Nifty Midcap 150 Index Fund', 'Direct Plan', 'INF247L01AB9'),
    ],
    mf_positions: [
      pos(MOTILAL, 'Motilal Oswal Nifty Midcap 150 Index Growth Direct Plan', null),
      pos(AMBIGUOUS, 'Motilal Oswal Nifty Midcap 150 Index Fund', null),
      pos(MATCHED, 'Motilal Oswal Nifty Midcap 150 Index Growth Direct Plan', '147622'),
    ],
    mf_navs: [
      { amfi_code: '147622', nav_date: '2026-11-11', nav: 60 },
      { amfi_code: '147622', nav_date: '2026-11-12', nav: 61 },
    ],
  },
  rpcs: {
    confirm_scheme_match: (a, tb) => {
      const p = tb.mf_positions!.find((x) => x.asset_id === a.p_asset);
      if (!p) return { error: { message: 'unknown fund' } };
      p.amfi_code = a.p_code;
      return {};
    },
    store_scheme_navs: (a, tb) => {
      for (const r of a.p_rows as { nav_date: string; nav: number }[])
        if (!tb.mf_navs!.some((x) => x.amfi_code === a.p_code && x.nav_date === r.nav_date))
          tb.mf_navs!.push({ amfi_code: a.p_code, nav_date: r.nav_date, nav: r.nav });
      return {};
    },
    add_mutual_fund: (a, tb) => {
      const id = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
      const p = a.p as { name: string };
      tb.mf_positions!.push(pos(id, p.name, null));
      return { data: id };
    },
  },
});
const initial = structuredClone(w.tables);
const revalidated: string[] = [];
vi.mock('next/cache', () => ({ revalidatePath: (p: string) => revalidated.push(p) }));
vi.mock('@/lib/data', () => ({ loadContext: async () => ({ supabase: w.db, householdId: HH }) }));
vi.mock('@/app/(app)/accounts/edit/actions', () => ({
  saveAccountDetails: async () => ({ ok: true, message: '' }),
}));
vi.mock('@/app/(app)/accounts/actions', () => ({
  saveNominee: async () => ({ ok: true, message: '' }),
}));
vi.mock('@/app/(app)/investments/actions', () => ({
  tagFundGoal: async () => ({ ok: true, message: '' }),
}));
vi.mock('@/app/(app)/investments/update/actions', () => ({
  addFundTransaction: async () => ({ ok: true, message: '' }),
}));

const history = {
  data: Array.from({ length: 20 }, (_, i) => ({
    date: `${String(13 - i).padStart(2, '0')}-11-2026`,
    nav: String(70 - i),
  })),
};
const fetched: string[] = [];
const lookups = await import('@/app/(app)/investments/lookup-actions');
const edits = await import('@/app/(app)/investments/edit-actions');
const row = (id: string) => w.tables.mf_positions!.find((p) => p.asset_id === id)!;

beforeEach(() => {
  for (const [k, rows] of Object.entries(initial))
    w.tables[k]!.splice(0, w.tables[k]!.length, ...structuredClone(rows));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-13T09:00:00Z'));
  fetched.length = 0;
  revalidated.length = 0;
  vi.stubGlobal('fetch', async (url: string) => {
    fetched.push(url);
    return { ok: true, status: 200, json: async () => history };
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a transaction on a fund that was never matched', () => {
  it('matches it to its Direct scheme, stores the prices, and shows the price of the day', async () => {
    const r = await lookups.fundNavOn(MOTILAL, '2026-11-12');
    expect(row(MOTILAL).amfi_code).toBe('147622');
    expect(r).toMatchObject({
      state: 'ok',
      navDate: '2026-11-12',
      matched: 'Motilal Oswal Nifty Midcap 150 Index Fund',
    });
    expect(r.nav).not.toBeNull();
    expect(fetched).toContain('https://api.mfapi.in/mf/147622');
    expect(revalidated).toContain('/investments');
  });
  it('matches nothing when the name fits Direct and Regular alike, and says what to do', async () => {
    const r = await lookups.fundNavOn(AMBIGUOUS, '2026-11-12');
    expect(r.state).toBe('unmatched');
    expect(r.note).toMatch(/not matched to its official scheme yet/);
    expect(row(AMBIGUOUS).amfi_code).toBeNull();
  });
  it('shows the price of a fund that is already matched, without fetching or matching again', async () => {
    const r = await lookups.fundNavOn(MATCHED, '2026-11-12');
    expect(r).toMatchObject({ state: 'ok', nav: 61, navDate: '2026-11-12', matched: null });
    expect(fetched).toHaveLength(0);
  });
  it('rejects a fund or a date that is not valid', async () => {
    expect((await lookups.fundNavOn('x', '2026-11-12')).state).toBe('unmatched');
    expect((await lookups.fundNavOn(MATCHED, 'yesterday')).state).toBe('unmatched');
  });
});

describe('matching a fund now', () => {
  it('matches it and says so; says it is already matched the second time', async () => {
    const a = await lookups.matchFundNow(MOTILAL);
    expect(a.ok).toBe(true);
    expect(a.message).toMatch(/^Matched to Motilal Oswal Nifty Midcap 150 Index Fund/);
    const b = await lookups.matchFundNow(MOTILAL);
    expect(b.message).toMatch(/^Already matched/);
  });
  it('says why when it cannot', async () => {
    const a = await lookups.matchFundNow(AMBIGUOUS);
    expect(a.ok).toBe(false);
  });
});

describe('looking up a fund being added', () => {
  it('finds the scheme, its price and its kind, and saves nothing', async () => {
    const r = await lookups.lookupNewFund({
      name: 'Motilal Oswal Nifty Midcap 150 Index Growth Direct Plan',
    });
    expect(r?.scheme).toMatchObject({ code: '147622', index: true });
    expect(r?.nav).toEqual({ date: '2026-11-12', nav: 61 });
    expect(w.rpcLog.filter((c) => c.fn === 'add_mutual_fund')).toHaveLength(0);
  });
  it('ignores figures that are not positive numbers', async () => {
    const r = await lookups.lookupNewFund({
      name: 'Motilal Oswal Nifty Midcap 150 Index Growth Direct Plan',
      sipMonthly: -5,
      units: Number.NaN,
      startedOn: 'not a date',
    });
    expect(r?.estimate).toBeNull();
  });
});

describe('adding a fund that was matched while it was typed', () => {
  const payload = {
    ownerId: OWNER,
    name: 'Motilal Oswal Nifty Midcap 150 Index Growth Direct Plan',
    invested: 5000,
    value: 5200,
    units: null,
    startedOn: null,
    sipMonthly: null,
    planType: 'direct' as const,
    goalId: '',
  };
  it('sets its scheme and stores its prices, so it follows the market from the first day', async () => {
    const r = await edits.addFund({ ...payload, amfiCode: '147622' });
    expect(r.ok).toBe(true);
    expect(r.message).toBe('Fund added. It follows its official price.');
    expect(row(r.assetId!).amfi_code).toBe('147622');
  });
  it('adds it unmatched, as before, when no scheme was chosen', async () => {
    const r = await edits.addFund({ ...payload, amfiCode: null });
    expect(r.ok).toBe(true);
    expect(r.message).toMatch(/Match it to its official scheme/);
    expect(row(r.assetId!).amfi_code).toBeNull();
  });
  it('still adds the fund when the scheme cannot be set, and says so', async () => {
    const r = await edits.addFund({ ...payload, amfiCode: '999999' });
    expect(r.ok).toBe(true);
    expect(r.message).toMatch(/could not be matched yet/);
  });
});
