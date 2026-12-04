/**
 * Where is a holding? For the Google Sheet preview on GitHub (workers/src/sheet-sync.ts, SHEET_FIND): the app's holdings whose name
 * contains a few words you give (a fund house, "motilal"), what the month's sync does with each (the sheet's row number and what
 * happens to it), the bank statement lines that mention those words, and the fund statements taken in last. Counts, dates, row
 * numbers and the sync's own reasons only: never a holding's name, a person or an amount.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { LoadedPortfolio } from '@fwos/data';
import type { SyncApp, SyncAsset, SyncView } from '@fwos/ingest';

/** The words to look for: letters, digits and spaces only (they go into a search), at least three characters. */
export function lookupTerm(raw: string | undefined): string | null {
  const t = (raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length >= 3 ? t : null;
}

const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/\s+/g, ' ');
/** the name the sync gives a holding in its plan (assetName in @fwos/ingest, for the holdings that have a name) */
const syncName = (a: SyncAsset) => a.label || a.names[0] || '';

export async function findHolding(o: {
  db: SupabaseClient;
  householdId: string;
  term: string;
  loaded: LoadedPortfolio;
  app: SyncApp;
  view: SyncView | null;
}): Promise<string[]> {
  const { db, householdId: hh, term, loaded, app, view } = o;
  const has = (s: string | null | undefined) => norm(s).includes(term);
  const out: string[] = [];

  const pos = await db
    .from('mf_positions')
    .select('asset_id, fund_name, started_on, sip_stopped')
    .eq('household_id', hh);
  const position = new Map(
    (
      (pos.data ?? []) as {
        asset_id: string;
        fund_name: string | null;
        started_on: string | null;
        sip_stopped: boolean | null;
      }[]
    ).map((p) => [p.asset_id, p]),
  );
  const matches = loaded.assetRows.filter(
    (a) => has(a.label) || has(a.nickname) || has(position.get(a.id)?.fund_name),
  );
  out.push(`Holdings in the app whose name contains "${term}": ${matches.length}.`);

  const ids = matches.map((a) => a.id);
  const tx =
    ids.length > 0
      ? await db
          .from('mf_transactions')
          .select('asset_id, txn_on')
          .eq('household_id', hh)
          .in('asset_id', ids)
      : { data: [] as { asset_id: string; txn_on: string }[] };
  const valueOf = new Map(
    loaded.portfolio.valued.map((v) => [v.assetId, v.estimate?.estimatedAmount ?? null]),
  );
  matches.forEach((a, i) => {
    const p = position.get(a.id);
    const dates = ((tx.data ?? []) as { asset_id: string; txn_on: string }[])
      .filter((x) => x.asset_id === a.id)
      .map((x) => x.txn_on)
      .sort();
    const v = valueOf.get(a.id);
    const s = app.assets.find((x) => x.id === a.id);
    let sheet = 'not among what the sync writes (it writes the holdings the register lists)';
    if (s && view) {
      const name = syncName(s);
      // two people can hold the same scheme: the line in the holder's own group first
      const named = name ? view.rows.filter((r) => r.asset === name) : [];
      const owner = norm(s.owner);
      const row = named.find((r) => owner !== '' && norm(r.group).includes(owner)) ?? named[0];
      const byHand = name ? view.placeByHand.find((n) => n.asset === name) : undefined;
      sheet = row
        ? `"${view.target.title}" row ${row.row} (${row.status})`
        : byHand
          ? `to place by hand: ${byHand.reason}`
          : 'among what the sync writes, but with no line and no new row';
    }
    out.push(
      ` #${i + 1}: ${a.type}, ${a.status}${p?.started_on ? `, started ${p.started_on}` : ''}${p?.sip_stopped ? ', SIP stopped' : ''}; ` +
        `${dates.length} fund transaction${dates.length === 1 ? '' : 's'}${dates.length ? ` (first ${dates[0]}, last ${dates[dates.length - 1]})` : ''}; ` +
        `value today: ${v !== null && v !== undefined && v > 0 ? 'yes' : 'none'}; sheet: ${sheet}.`,
    );
  });

  if (view) {
    const lines = view.rows.filter((r) => has(r.label) || has(r.asset));
    out.push(
      `Lines in "${view.target.title}" whose name contains it: ${lines.length ? lines.map((r) => `row ${r.row} (${r.status})`).join(', ') : 'none'}.`,
    );
  }

  const bank = await db
    .from('statement_lines')
    .select('txn_on')
    .eq('household_id', hh)
    .ilike('narration', `%${term}%`);
  const days = ((bank.data ?? []) as { txn_on: string }[]).map((x) => x.txn_on).sort();
  out.push(
    `Bank statement lines that mention it: ${days.length}${days.length ? ` (first ${days[0]}, last ${days[days.length - 1]}; the newest: ${days.slice(-4).join(', ')})` : ''}.`,
  );

  const cas = await db
    .from('cas_imports')
    .select('received_on, outcome')
    .eq('household_id', hh)
    .order('received_on', { ascending: false })
    .limit(4);
  const got = (cas.data ?? []) as { received_on: string; outcome: string }[];
  out.push(
    `Fund statements taken in last: ${got.length ? got.map((c) => `${c.received_on} (${c.outcome})`).join(', ') : 'none'}.`,
  );
  return out;
}
