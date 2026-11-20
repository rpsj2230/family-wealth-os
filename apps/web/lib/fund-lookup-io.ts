import { pageAll } from '@fwos/data';
import { parseHistory } from '@fwos/ingest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { LookupIo, NavPoint } from './fund-lookup';
import { schemeByCode, schemesForFund } from './scheme-pool';

/** The same honest user-agent the daily market-data job uses. */
export async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, {
    headers: { 'user-agent': 'family-wealth-os/1.0 (+personal use)' },
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return res.json();
}

const HOUR = 3_600_000;
/** A scheme's fetched history, kept for a few hours: a person typing a name asks about the same scheme again and again. */
const fetched = new Map<string, { at: number; rows: NavPoint[] }>();
export const clearFetchedHistory = () => fetched.clear();

/** Stored prices that end less than this many days ago are current enough to use as they are. */
const FRESH_DAYS = 7;
const dayMs = 86_400_000;

/**
 * The reading side of the lookups: the stored scheme list and prices, and, for a scheme whose prices are not stored yet (it was just
 * named, so no fund is matched to it) or are out of date, its public history from mfapi.in (the source the daily job uses). Nothing is
 * written here: storing a scheme's prices happens when it is matched (`approveMatch`).
 */
export function dbLookupIo(
  db: SupabaseClient,
  io: { fetchJson(url: string): Promise<unknown>; now?: () => number } = { fetchJson },
): LookupIo {
  const now = io.now ?? Date.now;
  return {
    async haveList() {
      const r = await db.from('amfi_schemes').select('code', { count: 'exact', head: true });
      return !r.error && (r.count ?? 0) > 0;
    },
    schemes: (name) => schemesForFund(db as never, { name, isins: [] }),
    scheme: (code) => schemeByCode(db as never, code),
    async navs(code, from) {
      const stored = await pageAll<{ nav_date: string; nav: number | string }>((a, b) =>
        db
          .from('mf_navs')
          .select('nav_date, nav')
          .eq('amfi_code', code)
          .gte('nav_date', from)
          .order('nav_date')
          .range(a, b),
      ).catch(() => []);
      const rows = stored.map((r) => ({ date: r.nav_date, nav: Number(r.nav) }));
      const last = rows[rows.length - 1]?.date;
      if (last && now() - Date.parse(`${last}T00:00:00Z`) <= FRESH_DAYS * dayMs) return rows;
      const held = fetched.get(code);
      let all = held && now() - held.at < 6 * HOUR ? held.rows : null;
      if (!all) {
        try {
          all = parseHistory(await io.fetchJson(`https://api.mfapi.in/mf/${code}`), code)
            .map((r) => ({ date: r.nav_date, nav: r.nav }))
            .sort((a, b) => a.date.localeCompare(b.date));
          fetched.set(code, { at: now(), rows: all });
        } catch {
          return rows;
        }
      }
      const out = all.filter((p) => p.date >= from);
      return out.length > 0 ? out : rows;
    },
  };
}
