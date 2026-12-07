/* eslint-disable no-console */
/**
 * "Send this month to your Google Sheet" from GitHub Actions, for when the site is down (Actions → Jobs while the site is down →
 * Run workflow → Google Sheet). The same sync as the app's button (apps/web/app/(app)/gsheet/actions.ts): the same figures
 * (apps/web/lib/sheet-sync-build.ts), the same rules (runSheetSync in @fwos/ingest), the same safety copy of the month's tab, and
 * the result is remembered on the same Settings card.
 *
 * SHEET_APPLY=1 writes; otherwise it is a preview and changes nothing in the spreadsheet. SHEET_FIND (a preview only) also says where
 * the holdings whose name contains those words are (holding-lookup.ts). The log carries counts, the month's tab name and the sync's
 * own messages only: never an account, a name or an amount.
 */
import { householdClient, loadPortfolioData, type LoadedPortfolio } from '@fwos/data';
import {
  GoogleSheetsClient,
  parseServiceAccountKey,
  runSheetSync,
  SheetSyncError,
  type SyncApp,
  type SyncResult,
  type SyncView,
} from '@fwos/ingest';
import { buildSyncApp } from '../../apps/web/lib/sheet-sync-build';
import { findHolding, lookupTerm } from './holding-lookup';
import { connectDb, householdId } from './shared';

/** Every call to Google gets its own time limit, as on the site. */
const CALL_MS = 15_000;
const http = (
  u: string,
  i?: { method?: string; headers?: Record<string, string>; body?: string },
) => fetch(u, { ...i, signal: AbortSignal.timeout(CALL_MS) });

const apply = process.env.SHEET_APPLY === '1';
const db = connectDb();

/** What the sync found and did, in counts (never a row's content). */
function describe(v: SyncView, applied: boolean): string {
  const c = v.counts;
  const where = v.target.existed
    ? `tab "${v.target.title}" (its data ${applied ? 'was' : 'would be'} replaced; safety copy "${v.backup?.title ?? '-'}")`
    : `new tab "${v.target.title}" (${applied ? 'copied' : 'to be copied'} from "${v.target.copiedFrom ?? '-'}")`;
  // which columns the cells are in (letters and counts only)
  const byCol = new Map<string, number[]>();
  for (const r of v.rows)
    for (const ch of r.changes) {
      const col = ch.cell.replace(/\d+/g, '');
      byCol.set(col, [...(byCol.get(col) ?? []), Number(ch.cell.replace(/\D+/g, ''))]);
    }
  // a column with a few cells also names their rows, so they can be looked at in the sheet
  const cols = [...byCol]
    .sort(([a], [b]) => a.length - b.length || a.localeCompare(b))
    .map(([col, rows]) =>
      rows.length <= 5
        ? `${col} ${rows.length} (rows ${rows.join(', ')})`
        : `${col} ${rows.length}`,
    )
    .join(', ');
  // the lines the sync leaves in the sheet although the app has closed them, with its own reason (it names no account or amount)
  const kept = v.rows
    .filter((r) => r.status === 'closed')
    .slice(0, 10)
    .map((r) => `row ${r.row}: ${r.note ?? 'left as it is'}`);
  return [
    where,
    v.summary,
    `cells by column: ${cols || 'none'}`,
    ...kept.map((k) => `kept: ${k}`),
    `counts: ${c.updated} to change, ${c.unchanged} already right, ${c.added} new, ${c.removed} removed, ${c.cleared} cleared, ${c.closed} closed, ${c.unmatched} not matched, ${v.placeByHand.length} to place by hand, ${c.cells} cells, ${c.formulasKept} formulas kept`,
  ].join('\n');
}

async function main(): Promise<number> {
  const hh = await householdId(db);
  const { data, error } = await db
    .from('integration_settings')
    .select('gsheet_id, gsheet_key')
    .eq('household_id', hh)
    .maybeSingle();
  if (error) throw new Error(`settings: ${error.message}`);
  const set = data as { gsheet_id: string | null; gsheet_key: string | null } | null;
  if (!set?.gsheet_id || !set.gsheet_key) {
    console.log(
      'No Google Sheet is connected (Settings → Connections → Google Sheet). Nothing to do.',
    );
    return 0;
  }
  let api: GoogleSheetsClient;
  try {
    api = new GoogleSheetsClient(parseServiceAccountKey(set.gsheet_key), { fetch: http });
  } catch (e) {
    console.error(e instanceof SheetSyncError ? e.message : 'The saved key could not be read.');
    return 1;
  }

  // one sync at a time, with the site's own marker (claim_gsheet_sync: it lapses after two minutes)
  if (apply) {
    const lapsed = new Date(Date.now() - 2 * 60_000).toISOString();
    const claim = await db
      .from('integration_settings')
      .update({ gsheet_syncing_at: new Date().toISOString() })
      .eq('household_id', hh)
      .not('gsheet_key', 'is', null)
      .or(`gsheet_syncing_at.is.null,gsheet_syncing_at.lt.${lapsed}`)
      .select('household_id');
    if (claim.error) throw new Error(`claim: ${claim.error.message}`);
    if ((claim.data ?? []).length === 0) {
      console.error('A sync is already running (or ran a moment ago). Try again in two minutes.');
      return 1;
    }
  }

  let result: SyncResult;
  let found: { loaded: LoadedPortfolio; app: SyncApp } | null = null;
  try {
    const loaded = await loadPortfolioData(db, { householdId: hh });
    const { app, config } = await buildSyncApp(householdClient(db, hh), loaded);
    found = { loaded, app };
    result = await runSheetSync({
      api,
      spreadsheetId: set.gsheet_id,
      now: new Date(),
      app,
      config,
      apply,
    });
  } catch (e) {
    result = {
      ok: false,
      code: 'other',
      message: `The sync stopped unexpectedly: ${(e as Error).message.slice(0, 200)}`,
    };
  }

  if (apply) {
    // remembered as the site remembers it, so Settings, Import and Monthly update show this sync
    const c = result.ok ? result.view.counts : null;
    const rec = await db
      .from('integration_settings')
      .update({
        gsheet_synced_at: new Date().toISOString(),
        gsheet_sync_ok: result.ok,
        gsheet_sync_month: result.ok ? result.view.target.title.slice(0, 40) : null,
        gsheet_sync_note: (result.ok
          ? `${c!.updated} changed, ${c!.added} added, ${c!.cells} cells written`
          : result.message
        ).slice(0, 300),
        gsheet_syncing_at: null,
      })
      .eq('household_id', hh);
    if (rec.error) console.error(`The result could not be remembered: ${rec.error.message}`);
  }

  if (!result.ok) {
    console.error(
      `Google Sheet ${apply ? 'sync' : 'preview'} did not go through: ${result.message}`,
    );
    return 1;
  }
  console.log(
    `Google Sheet ${apply ? 'sync done' : 'preview (nothing written)'} for ${result.view.today}:\n${describe(result.view, apply)}`,
  );
  const term = apply ? null : lookupTerm(process.env.SHEET_FIND);
  if (term && found)
    for (const line of await findHolding({
      db,
      householdId: hh,
      term,
      loaded: found.loaded,
      app: found.app,
      view: result.view,
    }))
      console.log(line);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (e: Error) => {
    console.error(`Google Sheet job failed: ${e.message}`);
    process.exit(1);
  },
);
