import { beforeEach, describe, expect, it } from 'vitest';
import { fundSeries, PERF_PERIODS, trailingTable, type IndexPoint } from '@fwos/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { clearNavHistoryCache, loadNavWindow } from '../src/nav-history';

type Row = { amfi_code: string; nav_date: string; nav: number };

/** Just enough of the database client for the price readers: eq, gt, gte, lt, order (either way), limit and range. */
function stub(rows: Row[]) {
  let requests = 0;
  const db = {
    from() {
      const filters: ((r: Row) => boolean)[] = [];
      let desc = false;
      let limit: number | null = null;
      let range: [number, number] | null = null;
      const q = {
        select: () => q,
        eq: (c: keyof Row, v: unknown) => (filters.push((r) => r[c] === v), q),
        gt: (c: keyof Row, v: string) => (filters.push((r) => (r[c] as string) > v), q),
        gte: (c: keyof Row, v: string) => (filters.push((r) => (r[c] as string) >= v), q),
        lt: (c: keyof Row, v: string) => (filters.push((r) => (r[c] as string) < v), q),
        order: (_c: string, o?: { ascending?: boolean }) => ((desc = o?.ascending === false), q),
        limit: (n: number) => ((limit = n), q),
        range: (a: number, b: number) => ((range = [a, b]), q),
        then(res: (v: { data: Row[]; error: null }) => unknown) {
          requests += 1;
          let out = rows.filter((r) => filters.every((f) => f(r)));
          out.sort((a, b) => a.nav_date.localeCompare(b.nav_date) * (desc ? -1 : 1));
          if (range) out = out.slice(range[0], range[1] + 1);
          if (limit !== null) out = out.slice(0, limit);
          return Promise.resolve({ data: out, error: null }).then(res);
        },
      };
      return q;
    },
  };
  return { db: db as unknown as SupabaseClient, requests: () => requests };
}

const addDays = (d: string, n: number) => {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};

/** Weekday prices from `from` to `to`, with a gap (a scheme that stopped being priced for a while) if asked. */
function prices(code: string, from: string, to: string, hole?: [string, string]): Row[] {
  const out: Row[] = [];
  let nav = 10;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    nav *= 1.0004 + Math.sin(out.length / 37) * 0.003;
    if (wd === 0 || wd === 6) continue;
    if (hole && d >= hole[0] && d <= hole[1]) continue;
    out.push({ amfi_code: code, nav_date: d, nav: Math.round(nav * 10_000) / 10_000 });
  }
  return out;
}

const TODAY = '2026-11-17';
const FROM = '2021-09-01';
const opts = { gapDays: 7, annualiseAfterMonths: 12 };
const asIndex = (r: { date: string; nav: number }[]): IndexPoint[] =>
  r.map((x) => ({ date: x.date, value: x.nav }));

describe('loadNavWindow', () => {
  beforeEach(() => clearNavHistoryCache());

  it('keeps the first price and the last one before the window, and every price from it on', async () => {
    const all = prices('A', '2012-01-02', TODAY);
    const { db } = stub(all);
    const got = (await loadNavWindow(db, [{ code: 'A', from: FROM }])).get('A')!;
    const inWindow = all.filter((r) => r.nav_date >= FROM);
    const before = all.filter((r) => r.nav_date < FROM);
    expect(got.length).toBe(inWindow.length + 2);
    expect(got[0]!.date).toBe(all[0]!.nav_date);
    expect(got[1]!.date).toBe(before[before.length - 1]!.nav_date);
    expect(got.slice(2).map((x) => x.date)).toEqual(inWindow.map((r) => r.nav_date));
  });

  it('gives exactly the figures the whole history gives', async () => {
    const all = prices('A', '2009-03-02', TODAY);
    const { db } = stub(all);
    const trimmed = (await loadNavWindow(db, [{ code: 'A', from: FROM }])).get('A')!;
    const full = all.map((r) => ({ date: r.nav_date, nav: r.nav }));
    // every trailing period of the scheme's own price, "All" included
    expect(trailingTable(asIndex(trimmed), TODAY, opts)).toEqual(
      trailingTable(asIndex(full), TODAY, opts),
    );
    expect(PERF_PERIODS.some((p) => p.key === 'all')).toBe(true);
    // a fund's month-by-month value from a start inside the window
    const h = {
      txns: [
        { date: '2022-01-10', units: 100, amount: 2_000 },
        { date: '2024-06-03', units: -40, amount: 1_500 },
      ],
      observations: [],
      snapshots: [],
    };
    expect(fundSeries({ ...h, navs: trimmed }, TODAY)).toEqual(
      fundSeries({ ...h, navs: full }, TODAY),
    );
  });

  it('gives the same figures for a scheme whose prices stop before the window', async () => {
    const all = prices('B', '2010-01-04', '2019-12-31');
    const { db } = stub(all);
    const trimmed = (await loadNavWindow(db, [{ code: 'B', from: FROM }])).get('B')!;
    expect(trimmed.length).toBe(2);
    const full = all.map((r) => ({ date: r.nav_date, nav: r.nav }));
    expect(trailingTable(asIndex(trimmed), TODAY, opts)).toEqual(
      trailingTable(asIndex(full), TODAY, opts),
    );
  });

  it('asks again only for the newer prices once a scheme is held in memory', async () => {
    const all = prices('A', '2015-01-01', TODAY);
    const s = stub(all);
    await loadNavWindow(s.db, [{ code: 'A', from: FROM }]);
    const first = s.requests();
    await loadNavWindow(s.db, [{ code: 'A', from: FROM }]);
    // one request for the prices after the newest held; the first and last-before prices are remembered
    expect(s.requests() - first).toBe(1);
  });
});
