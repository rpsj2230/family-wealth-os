/* eslint-disable no-console */
/**
 * How long the data behind the pages takes to load (Actions > Page data timing). Each loader the pages call is run once against
 * the live database (read only), timed, and its database requests and rows are counted; the work done after the data arrives is
 * timed apart by running it again on what was loaded. The runner is far from the database, so the times are longer than on the
 * site; the request counts and the compute times are what to compare. Prints counts and times only.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { bankGrowth, bankPosition } from '@fwos/core';
import {
  buildDigestInput,
  capitalDays,
  capitalStart,
  ledgerMovesFor,
  loadHarvestPositions,
  loadMoneyTrail,
  loadNeeds,
  loadPortfolioData,
  loadPositionInput,
  loadSettings,
  loadStatements,
} from '@fwos/data';
import { householdId, need } from './shared';

let requests = 0;
let rows = 0;
// every answer is kept, so each loader can be run a second time with no network at all: that run is the work alone
const recorded = new Map<string, { body: string; status: number; headers: [string, string][] }>();
let replaying = false;
const keyOf = (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
  `${init?.method ?? 'GET'} ${typeof input === 'string' ? input : input instanceof URL ? input.href : input.url} ${typeof init?.body === 'string' ? init.body : ''} ${JSON.stringify(init?.headers ?? {}).match(/"range":"[^"]*"/i)?.[0] ?? ''}`;
const counting: typeof fetch = async (input, init) => {
  requests++;
  const k = keyOf(input, init);
  const hit = replaying ? recorded.get(k) : undefined;
  if (hit) return new Response(hit.body, { status: hit.status, headers: hit.headers });
  const live = await fetch(input, init);
  const body = await live.text();
  recorded.set(k, { body, status: live.status, headers: [...live.headers.entries()] });
  const r = new Response(body, { status: live.status, headers: live.headers });
  const range = r.headers.get('content-range');
  const n = range
    ? Number(range.split('/')[0]!.split('-')[1]) - Number(range.split('-')[0]) + 1
    : 0;
  if (Number.isFinite(n) && n > 0) rows += n;
  return r;
};

async function time<T>(label: string, f: () => Promise<T>): Promise<T> {
  requests = 0;
  rows = 0;
  replaying = false;
  const t0 = performance.now();
  const out = await f();
  const live = Math.round(performance.now() - t0);
  const n = requests;
  const m = rows;
  // the same loader again on the answers already received: no network, so this is its own work
  replaying = true;
  const t1 = performance.now();
  await f().catch(() => null);
  const work = Math.round(performance.now() - t1);
  replaying = false;
  console.log(
    `${label.padEnd(34)} ${String(live).padStart(6)} ms  ${String(n).padStart(4)} requests  ${String(m).padStart(6)} rows  work ${String(work).padStart(5)} ms`,
  );
  return out;
}

async function main() {
  const db: SupabaseClient = createClient(need('SUPABASE_URL'), need('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false },
    global: { fetch: counting },
  });
  const hh = await householdId(db);
  // one round trip, to tell the distance from the work
  await time('one small request (distance)', async () =>
    db.from('households').select('id').limit(1),
  );
  const loaded = await time('portfolio (most pages)', () =>
    loadPortfolioData(db, { householdId: hh }),
  );
  const { config } = await time('settings', () => loadSettings(db, hh));
  await time('statements (all lines)', () => loadStatements(db, hh));
  await time('money trail (given the portfolio)', () => loadMoneyTrail(db, hh, loaded));
  await time('position input (investments)', () =>
    loadPositionInput(db, loaded, { config, householdId: hh }),
  );
  // the growth figures of Accounts and Deposits (apps/web bank-growth-data.ts): the bank holdings valued on every day of the ledger
  const today = loaded.today.toISOString().slice(0, 10);
  const banks = {
    ...loaded,
    assetRows: loaded.assetRows.filter(
      (a) => a.type === 'bank_account' || a.type === 'fixed_deposit',
    ),
  };
  const start = capitalStart(loaded, config);
  const days = capitalDays(start, today, config.home.changeDays);
  const bankInput = await time(`bank growth: read (${days.length} days)`, () =>
    loadPositionInput(db, banks, { config, days, householdId: hh }),
  );
  const t0 = performance.now();
  bankGrowth({
    position: bankPosition(bankInput, null),
    moves: ledgerMovesFor(loaded.engine.moves, bankInput, config),
    openingDate: start,
    reinvestDays: config.harvest.reinvestDays,
    deposits: [],
    fdNow: 0,
    cashNow: 0,
  });
  console.log(
    `${'bank growth: work only'.padEnd(34)} ${String(Math.round(performance.now() - t0)).padStart(6)} ms`,
  );
  await time('harvest positions (tax)', () => loadHarvestPositions(db, { householdId: hh }));
  await time('needed from you', () => loadNeeds(db, hh, { loaded, config }));
  await time('digest input (home and e-mail)', () =>
    buildDigestInput(db, {
      householdId: hh,
      date: new Date().toISOString().slice(0, 10),
      householdName: 'Household',
      appUrl: 'https://example.invalid',
    }),
  );
  console.log(
    `\nSizes: ${loaded.assetRows.length} holdings, ${loaded.obsRows.length} readings, ${loaded.fdRows.length} deposits.`,
  );
}

main().catch((e) => {
  console.error('Timing failed:', (e as Error).message);
  process.exit(1);
});
