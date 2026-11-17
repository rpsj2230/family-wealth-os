/**
 * The price history of the schemes whose funds have their units rebuilt from a plan: every price from a little before the fund's start.
 * That is years of days for a dozen schemes, so it is kept in the server's memory once read: past prices do not change, so a later
 * read asks only for the days after the newest one it has, and the whole history is read again only after half a day. Prices are public
 * data (readable by every signed-in person), so the cache is shared by all requests.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { pageAll } from './paging';

export interface NavPoint {
  date: string;
  nav: number;
}

interface Held {
  from: string;
  rows: NavPoint[];
  readAt: number;
}

const HALF_DAY_MS = 12 * 3_600_000;
const cache = new Map<string, Held>();

/** For tests: forget everything read so far. */
export const clearNavHistoryCache = () => {
  cache.clear();
  edgeCache.clear();
};

type Row = { amfi_code?: string; nav_date: string; nav: number | string };

/** The prices of each scheme from its `from` day to the latest, oldest first. Schemes are read side by side. */
export async function loadNavHistory(
  db: SupabaseClient,
  wants: { code: string; from: string }[],
  now = Date.now(),
): Promise<Map<string, NavPoint[]>> {
  const out = new Map<string, NavPoint[]>();
  const earliest = new Map<string, string>();
  for (const w of wants) {
    const have = earliest.get(w.code);
    if (!have || w.from < have) earliest.set(w.code, w.from);
  }
  await Promise.all(
    [...earliest].map(async ([code, from]) => {
      const held = cache.get(code);
      const fresh = held && held.from <= from && now - held.readAt < HALF_DAY_MS;
      let rows: NavPoint[];
      if (fresh && held) {
        const last = held.rows[held.rows.length - 1]?.date ?? from;
        const more = await pageAll<Row>((a, b) =>
          db
            .from('mf_navs')
            .select('nav_date, nav')
            .eq('amfi_code', code)
            .gt('nav_date', last)
            .order('nav_date')
            .range(a, b),
        );
        rows = [...held.rows, ...more.map((r) => ({ date: r.nav_date, nav: Number(r.nav) }))];
        cache.set(code, { from: held.from, rows, readAt: held.readAt });
      } else {
        const all = await pageAll<Row>((a, b) =>
          db
            .from('mf_navs')
            .select('nav_date, nav')
            .eq('amfi_code', code)
            .gte('nav_date', from)
            .order('nav_date')
            .range(a, b),
        );
        rows = all.map((r) => ({ date: r.nav_date, nav: Number(r.nav) }));
        cache.set(code, { from, rows, readAt: now });
      }
      out.set(code, rows);
    }),
  );
  return out;
}

/**
 * A scheme's prices for the pages that work out figures from a given day on, cut down without changing any figure: every price from
 * `from` on, plus the scheme's very first price (the start of an "All" period) and its last price before `from` (what a look-up with no
 * limit on how old a price may be would find). The figures never look further back than `from`, so the prices in between change
 * nothing; reading years of daily prices for every scheme on every visit was most of the Investments page's wait.
 */
export async function loadNavWindow(
  db: SupabaseClient,
  wants: { code: string; from: string }[],
  now = Date.now(),
): Promise<Map<string, NavPoint[]>> {
  const [history, edges] = await Promise.all([
    loadNavHistory(db, wants, now),
    loadNavEdges(db, wants, now),
  ]);
  const out = new Map<string, NavPoint[]>();
  for (const [code, rows] of history) {
    const e = edges.get(code);
    const startsOn = rows[0]?.date ?? null;
    const before = [e?.first, e?.lastBefore].filter(
      (p, i, all): p is NavPoint =>
        !!p &&
        (startsOn === null || p.date < startsOn) &&
        all.findIndex((q) => q?.date === p.date) === i,
    );
    out.set(code, before.length > 0 ? [...before, ...rows] : rows);
  }
  return out;
}

interface Edges {
  first: NavPoint | null;
  lastBefore: NavPoint | null;
  readAt: number;
}
const edgeCache = new Map<string, Edges>();

async function loadNavEdges(
  db: SupabaseClient,
  wants: { code: string; from: string }[],
  now: number,
): Promise<Map<string, Edges>> {
  const earliest = new Map<string, string>();
  for (const w of wants) {
    const have = earliest.get(w.code);
    if (!have || w.from < have) earliest.set(w.code, w.from);
  }
  const out = new Map<string, Edges>();
  const one = (r: { data: unknown }): NavPoint | null => {
    const row = (r.data as Row[] | null)?.[0];
    return row ? { date: row.nav_date, nav: Number(row.nav) } : null;
  };
  await Promise.all(
    [...earliest].map(async ([code, from]) => {
      const key = `${code}|${from}`;
      const held = edgeCache.get(key);
      if (held && now - held.readAt < HALF_DAY_MS) {
        out.set(code, held);
        return;
      }
      const [first, lastBefore] = await Promise.all([
        db
          .from('mf_navs')
          .select('nav_date, nav')
          .eq('amfi_code', code)
          .order('nav_date', { ascending: true })
          .limit(1),
        db
          .from('mf_navs')
          .select('nav_date, nav')
          .eq('amfi_code', code)
          .lt('nav_date', from)
          .order('nav_date', { ascending: false })
          .limit(1),
      ]);
      const e = { first: one(first), lastBefore: one(lastBefore), readAt: now };
      edgeCache.set(key, e);
      out.set(code, e);
    }),
  );
  return out;
}
