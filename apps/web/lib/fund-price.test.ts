import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { BUY_KINDS, publishedPrice, unitsBought } from './fund-price';

type Row = Record<string, unknown>;

/** Just enough of the Supabase query builder for these reads: filters, one order, a limit, maybeSingle. */
function fakeDb(tables: Record<string, Row[]>): SupabaseClient {
  return {
    from(table: string) {
      let rows = [...(tables[table] ?? [])];
      let order: { col: string; asc: boolean } | null = null;
      let limit: number | null = null;
      const done = () => {
        const out = order
          ? [...rows].sort((a, b) => {
              const x = String(a[order!.col]);
              const y = String(b[order!.col]);
              return (x < y ? -1 : x > y ? 1 : 0) * (order!.asc ? 1 : -1);
            })
          : rows;
        return limit === null ? out : out.slice(0, limit);
      };
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => ((rows = rows.filter((r) => r[c] === v)), q),
        gte: (c: string, v: string) => ((rows = rows.filter((r) => String(r[c]) >= v)), q),
        lte: (c: string, v: string) => ((rows = rows.filter((r) => String(r[c]) <= v)), q),
        lt: (c: string, v: string) => ((rows = rows.filter((r) => String(r[c]) < v)), q),
        order: (c: string, o: { ascending: boolean }) => (
          (order = { col: c, asc: o.ascending }),
          q
        ),
        limit: (n: number) => ((limit = n), q),
        maybeSingle: async () => ({ data: done()[0] ?? null, error: null }),
        then: (ok: (r: { data: Row[]; error: null }) => unknown) =>
          ok({ data: done(), error: null }),
      };
      return q;
    },
  } as unknown as SupabaseClient;
}

const FUND = 'f0000000-0000-4000-8000-000000000001';
const db = (navs: Row[]) =>
  fakeDb({
    // the holding itself has no code: it is on the position (the app once read it from the holding and found none)
    assets: [{ id: FUND, type: 'mutual_fund' }],
    mf_positions: [{ asset_id: FUND, amfi_code: '999999' }],
    mf_navs: navs.map((n) => ({ amfi_code: '999999', ...n })),
  });

describe('publishedPrice', () => {
  it("reads the fund's code from its position and takes the day's own price", async () => {
    const d = db([
      { nav_date: '2026-12-05', nav: '40.1000' },
      { nav_date: '2026-12-08', nav: '41.2500' },
      { nav_date: '2026-12-09', nav: '41.9000' },
    ]);
    expect(await publishedPrice(d, FUND, '2026-12-08', 4)).toEqual({
      nav: 41.25,
      date: '2026-12-08',
    });
  });

  it('takes the next price within the gap when the day has none (a holiday), else the last one before it', async () => {
    const d = db([
      { nav_date: '2026-12-04', nav: 39.5 },
      { nav_date: '2026-12-07', nav: 40.0 },
    ]);
    expect(await publishedPrice(d, FUND, '2026-12-06', 4)).toEqual({ nav: 40, date: '2026-12-07' });
    // the 8 Dec price is not out yet: the last one before it is all there is
    expect(await publishedPrice(d, FUND, '2026-12-08', 4)).toEqual({ nav: 40, date: '2026-12-07' });
  });

  it('gives nothing when no price is within the gap, the fund has no code or the date is not a date', async () => {
    expect(
      await publishedPrice(db([{ nav_date: '2026-11-20', nav: 38 }]), FUND, '2026-12-08', 4),
    ).toBeNull();
    const noCode = fakeDb({ mf_positions: [{ asset_id: FUND, amfi_code: null }], mf_navs: [] });
    expect(await publishedPrice(noCode, FUND, '2026-12-08', 4)).toBeNull();
    expect(await publishedPrice(db([]), FUND, '8 Dec', 4)).toBeNull();
  });
});

describe('unitsBought', () => {
  it('takes stamp duty off the amount first and keeps three decimals, as fund houses allot', () => {
    // 5,00,000 less 0.005% = 4,99,975 at 41.25 = 12,120.606… units
    expect(unitsBought(500_000, 41.25, 0.00005)).toBe(12120.606);
    expect(unitsBought(5_000, 100, 0)).toBe(50);
  });

  it('refuses a zero amount or price', () => {
    expect(() => unitsBought(0, 41.25, 0.00005)).toThrow();
    expect(() => unitsBought(1000, 0, 0.00005)).toThrow();
  });

  it('applies to the kinds that buy units only', () => {
    expect([...BUY_KINDS].sort()).toEqual(['purchase', 'sip', 'switch_in']);
  });
});
