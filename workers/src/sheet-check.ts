/* eslint-disable no-console */
/**
 * Read-only: is what the Google Sheet holds what the app shows? Reads this month's tab (or the newest month tab) exactly as the sync
 * reads it, matches every line to the app's accounts with the sync's own rules (planSheetSync), and reports for each kind of line
 * (savings, deposits, funds, loans):
 *   - lines the same as the app, lines that differ (by which column and by how much, as a percentage), and the row numbers;
 *   - lines for something the app has closed (a deposit renewed or paid out, an account closed) that still carry an amount, and the
 *     share of the kind's sheet total they make up: the sync leaves such lines alone, so they keep counting in the sheet;
 *   - lines the sync could not match to anything, and app accounts the sheet has no line for;
 *   - the sheet's total for the kind against the app's.
 * Prints row numbers, counts, percentages and totals only: never a name, a narration or one holding's amount. Writes nothing.
 */
import { buildBankBlocks } from '@fwos/core';
import {
  GoogleSheetsClient,
  chooseTabs,
  parseServiceAccountKey,
  planSheetSync,
  type SyncAsset,
} from '@fwos/ingest';
import { loadPortfolioData, loadSettings } from '@fwos/data';
import { foreignLines } from '../../apps/web/lib/accounts-summary';
import { loanLines } from '../../apps/web/lib/others-summary';
import {
  buildSyncAssets,
  mergedFundAssets,
  type MergedFundRow,
} from '../../apps/web/lib/sheet-sync-assets';
import { connectDb, householdId } from './shared';

const db = connectDb();
const lakh = (n: number) => `₹${(n / 100_000).toFixed(2)} L`;
const pct = (a: number, b: number) =>
  b === 0 ? (a === 0 ? '0%' : 'n/a') : `${(((a - b) / Math.abs(b)) * 100).toFixed(2)}%`;
const money = (s: string): number | null => {
  const t = s.replace(/[₹,\s]/g, '').replace(/^\((.*)\)$/, '-$1');
  const n = Number(t);
  return t !== '' && Number.isFinite(n) ? n : null;
};

async function main() {
  const hh = await householdId(db);
  const { data: s } = await db
    .from('integration_settings')
    .select(
      'gsheet_id, gsheet_key, gsheet_synced_at, gsheet_sync_ok, gsheet_sync_month, gsheet_sync_note',
    )
    .eq('household_id', hh)
    .maybeSingle();
  const set = s as {
    gsheet_id: string | null;
    gsheet_key: string | null;
    gsheet_synced_at: string | null;
    gsheet_sync_ok: boolean | null;
    gsheet_sync_month: string | null;
    gsheet_sync_note: string | null;
  } | null;
  if (!set?.gsheet_id || !set.gsheet_key) {
    console.log('No Google Sheet is connected.');
    return;
  }
  console.log(
    `Last sync: ${set.gsheet_synced_at ?? 'never'} · ${set.gsheet_sync_ok ? 'succeeded' : 'did not succeed'} · month ${set.gsheet_sync_month ?? '-'}`,
  );

  // the app's side, as the sync builds it (apps/web lib/sheet-sync-data.ts)
  const [loaded, { config }, inst, pos, recv, pays, owners] = await Promise.all([
    loadPortfolioData(db, { householdId: hh }),
    loadSettings(db, hh),
    db.from('institutions').select('id, name').eq('household_id', hh),
    db
      .from('mf_positions')
      .select('asset_id, fund_name, invested, started_on, sip_stopped')
      .eq('household_id', hh),
    db
      .from('receivables')
      .select('asset_id, counterparty, lent, lent_on, expected_on')
      .eq('household_id', hh),
    db.from('receivable_payments').select('asset_id, amount, paid_on').eq('household_id', hh),
    db.from('owners').select('id, display_name').eq('household_id', hh).order('created_at'),
  ]);
  const institutionName = Object.fromEntries(
    ((inst.data ?? []) as { id: string; name: string }[]).map((i) => [i.id, i.name]),
  );
  const blocks = buildBankBlocks({
    assets: loaded.assetRows,
    observations: loaded.obsRows,
    fds: loaded.fdRows,
    portfolio: loaded.portfolio,
    institutionNames: institutionName,
    today: loaded.today,
    hideMaturedAfterDays: loaded.hideMaturedAfterDays,
  });
  const valueOf = new Map(
    loaded.portfolio.valued.map((v) => [v.assetId, v.estimate?.estimatedAmount ?? null]),
  );
  const ownerOf = new Map(loaded.assetRows.map((a) => [a.id, a.owner_id]));
  const gifted = new Set(loaded.assetRows.filter((a) => a.status === 'gifted').map((a) => a.id));
  const today = loaded.today.toISOString().slice(0, 10);
  const loans = loanLines(
    ((recv.data ?? []) as Record<string, unknown>[]).map((r) => ({
      assetId: r.asset_id as string,
      counterparty: r.counterparty as string,
      ownerId: ownerOf.get(r.asset_id as string) ?? null,
      gift: gifted.has(r.asset_id as string),
      lent: Number(r.lent),
      lentOn: (r.lent_on as string | null) ?? null,
      expectedOn: (r.expected_on as string | null) ?? null,
      repayments: ((pays.data ?? []) as Record<string, unknown>[])
        .filter((p) => p.asset_id === r.asset_id)
        .map((p) => ({ amount: Number(p.amount), on: p.paid_on as string })),
    })),
    today,
  );
  const assets: SyncAsset[] = buildSyncAssets({
    assets: loaded.assetRows,
    blocks,
    fundValue: valueOf,
    positions: ((pos.data ?? []) as Record<string, unknown>[]).map((p) => ({
      asset_id: p.asset_id as string,
      fund_name: (p.fund_name as string | null) ?? null,
      invested: p.invested === null ? null : Number(p.invested),
      started_on: (p.started_on as string | null) ?? null,
      sip_stopped: !!p.sip_stopped,
    })),
    loans,
    foreign: foreignLines(loaded.assetRows, loaded.obsRows, valueOf, loaded.marketDates.fx),
    ownerName: loaded.ownerName,
    institutionName,
  });
  // the fund records joined into another, as the sync reads them (their lines are duplicates)
  const { data: mergedRows } = await db
    .from('assets')
    .select('id, owner_id, label, nickname, sort_order')
    .eq('household_id', hh)
    .eq('type', 'mutual_fund')
    .eq('status', 'merged');
  assets.push(...mergedFundAssets((mergedRows ?? []) as MergedFundRow[], loaded.ownerName));
  const names = ((owners.data ?? []) as { display_name: string }[]).map((o) => o.display_name);
  const opts = {
    owners: names,
    defaultOwner: names[0] ?? '',
    firstRow: config.sheetSync.firstRow,
    lastRow: config.sheetSync.lastRow,
  };

  // the sheet's side: the month's tab as the sync reads it
  const api = new GoogleSheetsClient(parseServiceAccountKey(set.gsheet_key), { fetch });
  const choice = await chooseTabs(api, set.gsheet_id, new Date(), config.sheetSync);
  const tab = choice.existing ?? choice.template!;
  const info = choice.all.find((t) => t.sheetId === tab.sheetId)!;
  const grid = await api.readGrid(
    set.gsheet_id,
    info,
    Math.min(info.rows, config.sheetSync.lastRow * 2),
    'AD',
  );
  console.log(
    `Tab read: ${choice.existing ? "this month's own tab" : `no tab for this month yet; the newest month tab`} (${tab.title})`,
  );
  const merges = await api.readMerges(set.gsheet_id, info).catch(() => null);
  const plan = planSheetSync(grid, assets, { ...opts, merges });

  // what each kind holds in the sheet (column F) and in the app
  const kinds = ['cash', 'cash_sg', 'fd', 'fund', 'ulip', 'loan', 'third_party'] as const;
  const kindName: Record<string, string> = {
    cash: 'Savings (INR)',
    cash_sg: 'Singapore cash',
    fd: 'Fixed deposits (principal)',
    fund: 'Mutual funds',
    ulip: 'ULIP',
    loan: 'Money lent',
    third_party: 'Held by others',
  };
  const sheetF = (row: number) => {
    const v = grid.at(row, 6).value;
    return typeof v === 'number' ? v : (money(String(v ?? '')) ?? 0);
  };
  const live = (a: SyncAsset) =>
    !['closed', 'renewed', 'matured', 'gifted', 'merged'].includes(a.status);
  const appValue = (a: SyncAsset) => (a.kind === 'fd' ? (a.fd?.principal ?? 0) : (a.value ?? 0));

  for (const k of kinds) {
    const rows = plan.rows.filter((r) => r.kind === k);
    const appAll = assets.filter((a) => a.kind === k && live(a));
    if (rows.length === 0 && appAll.length === 0) continue;
    const by = (st: string) => rows.filter((r) => r.status === st);
    const sum = (rs: typeof rows) => rs.reduce((t, r) => t + sheetF(r.row), 0);
    const sheetTotal = sum(rows);
    const appTotal = appAll.reduce((t, a) => t + appValue(a), 0);
    console.log(`\n== ${kindName[k]}`);
    console.log(
      `  sheet lines ${rows.length}: same as app ${by('same').length}, differ ${by('update').length}, the next sync removes ${by('removed').length}, clears ${by('cleared').length}, closed in app and kept ${by('closed').length}, not matched ${by('unmatched').length}; app accounts ${appAll.length}`,
    );
    const gone = by('removed');
    if (gone.length)
      console.log(
        `  the next sync removes ${gone.length} lines (closed in the app, or a second line for the same fund), ${lakh(sum(gone))} · rows ${gone.map((r) => r.row).join(', ')}`,
      );
    const cleared = by('cleared');
    if (cleared.length)
      console.log(
        `  the next sync clears the amounts of ${cleared.length} lines it cannot take out (marked (CLOSED) or (DUPLICATE)), ${lakh(sum(cleared))} · rows ${cleared.map((r) => r.row).join(', ')}`,
      );
    console.log(
      `  sheet total ${lakh(sheetTotal)} · app total ${lakh(appTotal)} · difference ${lakh(sheetTotal - appTotal)} (${pct(sheetTotal, appTotal)})`,
    );
    const closed = by('closed').filter((r) => Math.abs(sheetF(r.row)) >= 1);
    if (closed.length)
      console.log(
        `  closed in the app but still carrying an amount: ${closed.length} lines, ${lakh(sum(closed))} (${sheetTotal ? ((sum(closed) / sheetTotal) * 100).toFixed(1) : '0'}% of the sheet total) · rows ${closed.map((r) => r.row).join(', ')}`,
      );
    const un = by('unmatched').filter((r) => Math.abs(sheetF(r.row)) >= 1);
    if (un.length)
      console.log(
        `  not matched to anything in the app but carrying an amount: ${un.length} lines, ${lakh(sum(un))} · rows ${un.map((r) => r.row).join(', ')}`,
      );
    // a fund's line is its scheme's name (never a person's): shown, so the line can be matched by hand
    if (k === 'fund' || k === 'ulip')
      for (const r of un) console.log(`    row ${r.row}: "${r.label.slice(0, 80)}"`);
    if (k === 'fd')
      for (const r of closed) {
        const a = assets.find(
          (x) => x.kind === 'fd' && plan.rows.includes(r) && r.asset !== null && x.fd && r.asset,
        );
        void a;
        const e = grid.at(r.row, 5).value;
        console.log(
          `    row ${r.row}: matures ${e instanceof Date ? e.toISOString().slice(0, 10) : String(e ?? '')} · the app has it as closed`,
        );
        // the formulas that read this row by itself (why it is kept): their cell and text, never a value
        for (const f of grid.formulas())
          if (
            f.row !== r.row &&
            new RegExp(`(?<![A-Za-z0-9_])\\$?[A-Z]{1,3}\\$?${r.row}(?![\\d(:])`).test(f.formula)
          )
            console.log(
              `      read by ${String.fromCharCode(64 + f.col)}${f.row}: ${f.formula.slice(0, 80)}`,
            );
      }
    const after = sheetTotal - sum(gone) - sum(cleared);
    if (gone.length || cleared.length)
      console.log(
        `  sheet total after the next sync (before differing amounts are written) ${lakh(after)} · app ${lakh(appTotal)}`,
      );
    for (const r of by('update')) {
      const cols = r.changes
        .map((c) => {
          const o = money(c.old);
          const n = money(c.next);
          return o !== null && n !== null && c.column !== 'Rate'
            ? `${c.column} ${pct(o, n)}`
            : `${c.column} differs`;
        })
        .join('; ');
      console.log(`  row ${r.row}: ${cols}`);
    }
  }
  // what else lives on the rows the sync would remove: a group heading in column A, cells right of the register (column letters only)
  console.log('\nRows the sync removes or clears, and what else is on them:');
  for (const r of plan.rows.filter((x) => ['removed', 'cleared', 'closed'].includes(x.status))) {
    const a = grid.at(r.row, 1);
    const right: string[] = [];
    for (let c = 15; c <= 30; c++) {
      const cell = grid.at(r.row, c);
      if (cell.formula || (cell.value !== null && cell.value !== ''))
        right.push(String.fromCharCode(64 + c));
    }
    console.log(
      `  row ${r.row} (${r.status}): column A ${a.value !== null && a.value !== '' ? 'has a group heading' : 'empty'}; cells right of the register: ${right.join(' ') || 'none'}`,
    );
  }
  console.log(
    `Merged ranges in the tab: ${merges === null ? 'could not be read' : merges.join(', ') || 'none'}`,
  );

  // funds in the app with no line in the sheet, and every fund the app knows by status, by scheme name
  const fundAssets = assets.filter((a) => a.kind === 'fund');
  const matched = new Set(plan.rows.map((r) => r.asset).filter(Boolean));
  console.log('\nFunds in the app (scheme, status, has a line in the sheet):');
  for (const a of fundAssets) {
    const scheme = a.names[0] ?? '?';
    const inSheet = plan.rows.some(
      (r) =>
        r.kind === 'fund' &&
        r.status !== 'unmatched' &&
        r.asset !== null &&
        a.names.some((n) => r.label.toLowerCase().includes(n.toLowerCase().slice(0, 12))),
    );
    console.log(`  ${scheme.slice(0, 70)} · ${a.status} · ${inSheet ? 'yes' : 'NO'}`);
  }
  void matched;
  // records the app joined into another (the same holding entered twice): counted on no day, so a sheet line for one is a duplicate
  const { data: merged } = await db
    .from('assets')
    .select('label, nickname, type')
    .eq('household_id', hh)
    .eq('status', 'merged')
    .eq('type', 'mutual_fund');
  console.log('\nFund records joined into another (duplicates; their sheet line, if any):');
  for (const m of (merged ?? []) as { label: string | null; nickname: string }[])
    console.log(`  line "${(m.label ?? '').slice(0, 70)}"`);
  for (const p of plan.placeByHand) console.log(`To place by hand: ${p.reason}`);
  const missing = plan.placeByHand.length + plan.counts.added;
  console.log(
    `\nApp accounts with no line in the sheet: ${missing} (${plan.counts.added} the sync would add, ${plan.placeByHand.length} to place by hand).`,
  );
  console.log(
    `Cells the sync would change now: ${plan.counts.cells}; formulas it leaves alone: ${plan.counts.formulasKept}.`,
  );
}

main().catch((e) => {
  console.error('Sheet check failed:', (e as Error).message);
  process.exit(1);
});
