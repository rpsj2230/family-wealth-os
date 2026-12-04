import type { SyncApp, SyncConfig } from '@fwos/ingest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Ctx } from './data';
import { loadPortfolio } from './portfolio-data';
import { buildSyncApp } from './sheet-sync-build';
import type { SheetSyncInfo } from './sheet-sync-status';

type Supabase = Ctx['supabase'];

/** The accounts and figures the sync writes, and how the sheet is laid out (from Settings), read with the signed-in user's own access. */
export async function loadSyncApp(
  supabase: Supabase,
): Promise<{ app: SyncApp; config: SyncConfig }> {
  return buildSyncApp(supabase as unknown as SupabaseClient, await loadPortfolio(supabase));
}

/** What the pages show about the connection and the last sync (never the key). */
export async function loadSheetSyncInfo(supabase: Supabase): Promise<SheetSyncInfo> {
  const { data } = await supabase
    .from('integration_settings')
    .select(
      'gsheet_id, gsheet_email, gsheet_key_set, gsheet_tested_at, gsheet_test_ok, gsheet_test_note, gsheet_synced_at, gsheet_sync_ok, gsheet_sync_month, gsheet_sync_note',
    )
    .maybeSingle();
  const r = data as {
    gsheet_id: string | null;
    gsheet_email: string | null;
    gsheet_key_set: boolean | null;
    gsheet_tested_at: string | null;
    gsheet_test_ok: boolean | null;
    gsheet_test_note: string | null;
    gsheet_synced_at: string | null;
    gsheet_sync_ok: boolean | null;
    gsheet_sync_month: string | null;
    gsheet_sync_note: string | null;
  } | null;
  return {
    connected: !!r?.gsheet_id && !!r?.gsheet_key_set,
    hasId: !!r?.gsheet_id,
    keySet: !!r?.gsheet_key_set,
    sheetUrl: r?.gsheet_id ? `https://docs.google.com/spreadsheets/d/${r.gsheet_id}/edit` : null,
    email: r?.gsheet_email ?? null,
    tested: r?.gsheet_tested_at
      ? { at: r.gsheet_tested_at, ok: !!r.gsheet_test_ok, note: r.gsheet_test_note }
      : null,
    last: r?.gsheet_synced_at
      ? {
          at: r.gsheet_synced_at,
          ok: !!r.gsheet_sync_ok,
          month: r.gsheet_sync_month,
          note: r.gsheet_sync_note,
        }
      : null,
  };
}
