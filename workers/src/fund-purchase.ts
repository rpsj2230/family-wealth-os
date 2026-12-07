/* eslint-disable no-console */
/**
 * One-off, by hand: one-off purchases (lump sums) in a mutual fund, recorded for when the site is down. Each is recorded as the app's
 * Investments → Update → Add a transaction records a purchase: a line "Entered by hand" (source manual) at the fund's published price
 * of the day, with the units the amount buys after stamp duty (apps/web/lib/fund-price.ts, the app's own code), and the amount
 * invested raised by it. The next fund statement replaces these lines with its own.
 *
 * One thing is done as the app's estimated bank sale does it (record_fund_bank_sale), not as the plain form does: the SIP
 * instalments the app assumes since the fund's last unit count (or, with no count yet, the units it rebuilds from the fund's plan)
 * stay counted. The form moves the count's date to the purchase and adds only the purchase, so its real line drops those instalments
 * (the database removes the assumed ones up to a real line, and the plan gives way to real lines). Here the count becomes what is
 * held on the day plus the purchase, and the assumed instalments up to it are kept with it until the statement replaces them.
 *
 * The units are set by the price of the allotment day (BUY_PRICE_ON): from the prices on file, else from the public history the market
 * job reads (mfapi.in), kept on file as that job keeps it. When that price is not out yet, the purchases are recorded all the same at
 * the latest price on file, marked as waiting for the day's price (core: fund-purchase.ts); the morning price job sets their units
 * once it is out (data: pricePendingPurchases), as it does for a purchase entered in the app. After writing, the portfolio is valued
 * again: each fund's value must have risen by the units bought at its latest price (within 0.01%), else everything this run wrote is
 * undone. BUY_APPLY=1 writes; without it the run only says what it found and would do.
 *
 * Inputs (the run's inputs, never stored in the repository): BUY_FUND, a few words of the fund's name; BUY_DATE, the day the money
 * was paid (today or earlier: the lines are dated on it); BUY_PRICE_ON, the day whose price allots the units (default: BUY_DATE);
 * BUY_ORDERS, "name: amount + amount; name: amount" (a holder's name as in the app, then the amounts paid for that holder's
 * purchases). The log carries counts, dates, yes or no and percentages: no name, amount or units.
 */
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { MANUAL_TXN_NOTE, pendingPriceNote, unitsBought } from '@fwos/core';
import {
  latestPrice,
  loadPortfolioData,
  loadSettings,
  publishedPrice,
  type LoadedPortfolio,
} from '@fwos/data';
import { parseHistory } from '@fwos/ingest';
import { connectDb, householdId } from './shared';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const squash = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;

interface Order {
  n: number;
  holder: string;
  amounts: number[];
}

/** "Asha: 50000 + 50000; Ravi: 25000" → the orders; commas, spaces and ₹ inside an amount are ignored. */
function parseOrders(raw: string): Order[] {
  const parts = raw
    .split(';')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) throw new Error('BUY_ORDERS is empty');
  return parts.map((part, i) => {
    const m = /^([A-Za-z][A-Za-z .'-]{1,60}?)\s*:\s*(.+)$/.exec(part);
    if (!m) throw new Error(`BUY_ORDERS part ${i + 1} is not "name: amount + amount"`);
    const amounts = m[2]!.split('+').map((a) => Number(a.replace(/[₹,\s]/g, '')));
    if (amounts.some((a) => !Number.isFinite(a) || a <= 0 || a > 1e9))
      throw new Error(`BUY_ORDERS part ${i + 1}: every amount must be a number above zero`);
    return { n: i + 1, holder: m[1]!.trim(), amounts };
  });
}

const fundWords = squash(process.env.BUY_FUND);
const date = (process.env.BUY_DATE ?? '').trim();
const priceOn = (process.env.BUY_PRICE_ON ?? '').trim() || date;
const apply = process.env.BUY_APPLY === '1';

interface Position {
  asset_id: string;
  amfi_code: string | null;
  units: number | string | null;
  units_as_of: string | null;
  invested: number | string | null;
  started_on: string | null;
  sip_monthly: number | string | null;
  fund_name: string | null;
}
interface Line {
  id: string;
  txn_on: string;
  kind: string;
  amount: number | string;
  units: number | string;
  source: string;
}
interface Plan {
  order: Order;
  assetId: string;
  pos: Position;
  /** units held on the day before the purchase is added (the count plus the lines after it, or the plan's units today) */
  held: number;
  /** the fund has no statement or hand-entered line yet: the first line written carries `held` as its opening balance */
  first: boolean;
  /** the count's new date: the purchase day, or today for a fund whose units came from its plan (they are today's) */
  countOn: string;
  /** assumed SIP instalments up to the day, kept with the count (relabelled as the bank sale relabels them) */
  keep: string[];
  /** the amounts still to record (those already on file on that day are left out) */
  toWrite: number[];
  /** the day's price, and where it came from; null when it is not published yet */
  /** the price the units are worked out at: the allotment day's, or (not out yet) the latest on file, until the day's is */
  price: { nav: number; from: 'file' | 'history' | 'latest'; on: string } | null;
}

const valueOf = (l: LoadedPortfolio, id: string) =>
  l.portfolio.valued.find((v) => v.assetId === id)?.estimate?.estimatedAmount ?? null;

/**
 * The allotment day's own price: on file, else from the public history the market job reads (kept on file when writing). Not out
 * yet: the latest price on file stands in, and the lines wait for the day's (the morning job sets their units).
 */
async function dayPrice(
  db: SupabaseClient,
  assetId: string,
  code: string,
  gapDays: number,
  today: string,
): Promise<Plan['price']> {
  const p = await publishedPrice(db, assetId, priceOn, gapDays);
  if (p && p.date === priceOn) return { nav: p.nav, from: 'file', on: priceOn };
  try {
    const res = await fetch(`https://api.mfapi.in/mf/${code}`, {
      signal: AbortSignal.timeout(30_000),
    });
    const row = res.ok
      ? parseHistory(await res.json(), code, priceOn).find((r) => r.nav_date === priceOn)
      : undefined;
    if (row) {
      if (apply) {
        const up = await db
          .from('mf_navs')
          .upsert([row], { onConflict: 'amfi_code,nav_date', ignoreDuplicates: true });
        if (up.error) throw new Error(`keeping the price: ${up.error.message}`);
      }
      return { nav: row.nav, from: 'history', on: priceOn };
    }
  } catch (e) {
    console.log(`  The public price history could not be read (${(e as Error).message}).`);
  }
  const latest = await latestPrice(db, code, today);
  return latest ? { nav: latest.nav, from: 'latest', on: latest.date } : null;
}

async function plan(
  db: SupabaseClient,
  hh: string,
  orders: Order[],
  loaded: LoadedPortfolio,
  gapDays: number,
  today: string,
): Promise<Plan[] | null> {
  const owners = await db.from('owners').select('id, display_name').eq('household_id', hh);
  if (owners.error) throw new Error(`owners: ${owners.error.message}`);
  const people = (owners.data ?? []) as { id: string; display_name: string }[];
  const assets = await db
    .from('assets')
    .select('id, owner_id, status, label, nickname')
    .eq('household_id', hh)
    .eq('type', 'mutual_fund');
  if (assets.error) throw new Error(`funds: ${assets.error.message}`);
  const funds = (assets.data ?? []) as {
    id: string;
    owner_id: string;
    status: string;
    label: string | null;
    nickname: string | null;
  }[];
  const positions = await db
    .from('mf_positions')
    .select('asset_id, amfi_code, units, units_as_of, invested, started_on, sip_monthly, fund_name')
    .eq('household_id', hh);
  if (positions.error) throw new Error(`positions: ${positions.error.message}`);
  const posOf = new Map(((positions.data ?? []) as Position[]).map((p) => [p.asset_id, p]));

  const out: Plan[] = [];
  let ok = true;
  const seen = new Set<string>();
  for (const o of orders) {
    const who = squash(o.holder);
    const exact = people.filter((p) => squash(p.display_name) === who);
    const owner =
      exact.length === 1 ? exact : people.filter((p) => squash(p.display_name).includes(who));
    const theirs = funds.filter(
      (a) =>
        owner.length === 1 &&
        a.owner_id === owner[0]!.id &&
        [a.label, a.nickname, posOf.get(a.id)?.fund_name].some((n) =>
          squash(n).includes(fundWords),
        ),
    );
    const held = theirs.filter((a) => a.status === 'active' || a.status === 'stopped');
    console.log(
      `Order ${o.n}: people with that name: ${owner.length}; their holdings of that fund: ${theirs.length} (${theirs.map((f) => f.status).join(', ') || 'none'}); still held: ${held.length}. Purchases asked: ${o.amounts.length}.`,
    );
    if (owner.length !== 1 || held.length !== 1) {
      console.error(`Order ${o.n}: not exactly one person with exactly one such holding.`);
      ok = false;
      continue;
    }
    const a = held[0]!;
    if (seen.has(a.id)) {
      console.error(
        `Order ${o.n}: the same holding as an earlier order; give its amounts in one order.`,
      );
      ok = false;
      continue;
    }
    seen.add(a.id);
    const pos = posOf.get(a.id);
    if (!pos?.amfi_code) {
      console.error(
        `Order ${o.n}: the fund has no AMFI code on file, so it has no published price.`,
      );
      ok = false;
      continue;
    }
    const units = pos.units === null ? null : Number(pos.units);
    const counted = units !== null && units > 0 && !!pos.units_as_of;
    console.log(
      `  The fund: started ${pos.started_on ?? '(no date)'}; SIP ${Number(pos.sip_monthly ?? 0) > 0 ? 'yes' : 'no'}; ` +
        `units ${counted ? `counted on ${pos.units_as_of}` : 'not counted yet (the app rebuilds them from its plan)'}; ` +
        `amount invested on record: ${pos.invested === null ? 'none' : 'yes'}.`,
    );

    // already recorded that day (by a run before, or by a statement): those amounts are not written again
    const day = await db
      .from('mf_transactions')
      .select('id, txn_on, kind, amount, units, source')
      .eq('asset_id', a.id)
      .is('superseded_on', null)
      .eq('txn_on', date)
      .in('kind', ['purchase', 'switch_in'])
      .neq('source', 'estimate');
    if (day.error) throw new Error(`that day's lines: ${day.error.message}`);
    const left = [...((day.data ?? []) as Line[])];
    const toWrite = o.amounts.filter((amt) => {
      const i = left.findIndex((l) => Math.abs(Number(l.amount) - amt) < 0.5);
      if (i < 0) return true;
      left.splice(i, 1);
      return false;
    });
    if (toWrite.length === 0) {
      console.log(`  Every purchase asked is already on file for ${date}: nothing to do for it.`);
      continue;
    }
    if (counted && pos.units_as_of! > date) {
      console.error(
        `Order ${o.n}: the units were counted after ${date} (on ${pos.units_as_of}); a statement may already include the purchase.`,
      );
      ok = false;
      continue;
    }

    // the lines since the count, up to the day: in what is held then; the assumed instalments among them are kept with the count
    const lines = await db
      .from('mf_transactions')
      .select('id, txn_on, kind, amount, units, source')
      .eq('asset_id', a.id)
      .is('superseded_on', null)
      .lte('txn_on', date)
      .gt('txn_on', counted ? pos.units_as_of! : '0001-01-01');
    if (lines.error) throw new Error(`lines: ${lines.error.message}`);
    const since = (lines.data ?? []) as Line[];
    const estimates = since.filter((l) => l.source === 'estimate');
    // a fund with no statement or hand-entered line yet: its first line carries the units held before it (as the app's own entry
    // does), and the instalments assumed up to it are inside that opening balance, not kept beside it
    const every = await db
      .from('mf_transactions')
      .select('id, source')
      .eq('asset_id', a.id)
      .is('superseded_on', null);
    if (every.error) throw new Error(`the fund's lines: ${every.error.message}`);
    const hasReal = ((every.data ?? []) as { source: string }[]).some(
      (l) => l.source !== 'estimate' && l.source !== 'bank',
    );

    let heldUnits: number;
    let countOn: string;
    if (counted) {
      heldUnits = units! + since.reduce((s, l) => s + Number(l.units), 0);
      countOn = date;
    } else {
      // no count: the units the app shows today are rebuilt from the plan (start, amount invested, SIP); they become the count, today
      const info = loaded.fundInfo[a.id];
      const real = since.some((l) => l.source !== 'estimate');
      if (real || !info || info.units === null || !(info.units > 0) || info.unitsAsOf !== today) {
        console.error(
          `Order ${o.n}: the fund has no unit count and the app shows no units rebuilt from its plan today, so what is held is not known.`,
        );
        ok = false;
        continue;
      }
      heldUnits = info.units;
      countOn = today;
    }
    const price = await dayPrice(db, a.id, pos.amfi_code, gapDays, today);
    console.log(
      `  Lines since the count up to ${date}: ${since.length} (assumed SIP instalments: ${estimates.length}); ` +
        `purchases already on file that day: ${o.amounts.length - toWrite.length}; to record: ${toWrite.length}. ` +
        `Held before them: ${counted ? 'the count plus those lines' : "the plan's units today"}. ` +
        `Price of ${priceOn}: ${!price ? 'not out yet, and no price is on file to stand in' : price.from === 'file' ? 'on file' : price.from === 'history' ? 'from the public history' : `not out yet: the latest price (${price.on}) stands in, and the morning job sets the units once it is out`}.`,
    );
    out.push({
      order: o,
      assetId: a.id,
      pos,
      held: heldUnits,
      countOn,
      keep: hasReal ? estimates.map((l) => l.id) : [],
      first: !hasReal,
      toWrite,
      price,
    });
  }
  return ok ? out : null;
}

async function main(): Promise<number> {
  if (fundWords.length < 3) throw new Error('BUY_FUND: give a few words of the fund name');
  if (!DATE.test(date)) throw new Error('BUY_DATE must be YYYY-MM-DD');
  if (!DATE.test(priceOn) || priceOn < date)
    throw new Error('BUY_PRICE_ON must be YYYY-MM-DD, on or after BUY_DATE');
  const orders = parseOrders(process.env.BUY_ORDERS ?? '');
  const today = new Date().toISOString().slice(0, 10);
  console.log(
    `Purchases paid on ${date}, allotted at the price of ${priceOn}; orders: ${orders.length}; ${apply ? 'writing' : 'preview only (writes nothing)'}.`,
  );
  if (date > today) {
    console.log(
      `${date} is still ahead (today is ${today} UTC): a purchase is dated on the day it was paid, today or earlier.`,
    );
    if (apply) return 1;
  }

  const db = connectDb();
  const hh = await householdId(db);
  const { config } = await loadSettings(db, hh);
  const stamp = config.harvest.stampDutyPct;
  const before = await loadPortfolioData(db, { householdId: hh });
  const plans = await plan(db, hh, orders, before, config.funds.navGapDays, today);
  if (!plans) {
    console.error('Nothing was changed.');
    return 1;
  }
  if (plans.length === 0) {
    console.log('Nothing to do.');
    return 0;
  }
  const count = plans.reduce((s, p) => s + p.toWrite.length, 0);
  const kept = plans.reduce((s, p) => s + p.keep.length, 0);
  if (!apply) {
    const waiting = plans.filter((p) => p.price?.from === 'latest').length;
    console.log(
      `Preview only: would record ${count} purchase(s) in ${plans.length} fund(s) (stamp duty ${stamp > 0 ? 'taken off first' : 'none'}) ` +
        `and keep ${kept} assumed SIP instalment(s) counted.${waiting ? ` For ${waiting} of the funds the price of ${priceOn} is not out yet: their units are estimated until the morning job sets them.` : ''} Run with apply to write.`,
    );
    return 0;
  }
  if (plans.some((p) => !p.price)) {
    console.error('A fund has no price on file at all: nothing was changed.');
    return 1;
  }

  // write, fund by fund, remembering how to undo it
  const undo: { assetId: string; pos: Position; kept: string[]; written: string[] }[] = [];
  const rollback = async () => {
    for (const u of [...undo].reverse()) {
      if (u.written.length) await db.from('mf_transactions').delete().in('id', u.written);
      if (u.kept.length)
        await db
          .from('mf_transactions')
          .update({ source: 'estimate' })
          .in('id', u.kept)
          .eq('source', 'bank');
      await db
        .from('mf_positions')
        .update({ units: u.pos.units, units_as_of: u.pos.units_as_of, invested: u.pos.invested })
        .eq('asset_id', u.assetId)
        .eq('household_id', hh);
    }
  };
  const bought = new Map<string, { units: number; amount: number }>();
  try {
    for (const p of plans) {
      const u = { assetId: p.assetId, pos: p.pos, kept: [] as string[], written: [] as string[] };
      undo.push(u);
      if (p.keep.length) {
        // kept with the count as the estimated bank sale keeps them: not dropped by the real line below; the statement replaces them
        const k = await db
          .from('mf_transactions')
          .update({ source: 'bank' })
          .in('id', p.keep)
          .eq('source', 'estimate')
          .select('id');
        if (k.error) throw new Error(`keeping the assumed instalments: ${k.error.message}`);
        u.kept = ((k.data ?? []) as { id: string }[]).map((r) => r.id);
      }
      const rows = p.toWrite.map((amount, i) => ({
        household_id: hh,
        asset_id: p.assetId,
        txn_on: date,
        kind: 'purchase',
        amount: round(amount, 2),
        units: unitsBought(amount, p.price!.nav, stamp),
        nav: p.price!.nav,
        balance_units:
          p.first && i === 0 ? round(p.held + unitsBought(amount, p.price!.nav, stamp), 4) : null,
        description: p.price!.from === 'latest' ? pendingPriceNote(priceOn) : MANUAL_TXN_NOTE,
        source: 'manual',
        source_ref: `manual:${randomUUID()}`,
      }));
      const ins = await db.from('mf_transactions').insert(rows).select('id');
      if (ins.error) throw new Error(`purchase lines: ${ins.error.message}`);
      u.written = ((ins.data ?? []) as { id: string }[]).map((r) => r.id);
      const units = rows.reduce((s, r) => s + r.units, 0);
      const paid = rows.reduce((s, r) => s + r.amount, 0);
      const invested = p.pos.invested === null ? null : round(Number(p.pos.invested) + paid, 2);
      const up = await db
        .from('mf_positions')
        .update({ units: round(p.held + units, 4), units_as_of: p.countOn, invested })
        .eq('asset_id', p.assetId)
        .eq('household_id', hh)
        .select('asset_id');
      if (up.error || (up.data ?? []).length !== 1)
        throw new Error(`the fund's units: ${up.error?.message ?? 'not updated'}`);
      bought.set(p.assetId, { units, amount: paid });
      console.log(
        `Order ${p.order.n}: ${rows.length} purchase line(s) written; ${u.kept.length} assumed instalment(s) kept; units counted on ${p.countOn}; amount invested ${invested === null ? 'left empty (none on record)' : 'raised'}; units ${p.price!.from === 'latest' ? `estimated at the price of ${p.price!.on} until the price of ${priceOn} is out` : 'final'}.`,
      );
    }
  } catch (e) {
    await rollback();
    throw new Error(`${(e as Error).message}. Everything this run wrote was undone.`, {
      cause: e,
    });
  }

  // the check: each fund's value rose by the units bought at its latest price
  const after = await loadPortfolioData(db, { householdId: hh });
  let good = true;
  for (const p of plans) {
    const b = bought.get(p.assetId)!;
    const v0 = valueOf(before, p.assetId);
    const v1 = valueOf(after, p.assetId);
    const info = after.fundInfo[p.assetId];
    const want = info?.nav ? b.units * info.nav : null;
    const ok =
      v0 !== null &&
      v1 !== null &&
      want !== null &&
      Math.abs(v1 - v0 - want) <= Math.max(50, b.amount * 0.0001);
    const rose = want && v0 !== null && v1 !== null ? ((100 * (v1 - v0)) / want).toFixed(3) : '?';
    console.log(
      `Order ${p.order.n}: value check ${ok ? 'passed' : 'FAILED'}: it rose by ${rose}% of the units bought at the latest price (${info?.navDate ?? 'none'}); ` +
        `those are ${want ? ((100 * want) / b.amount).toFixed(3) : '?'}% of the amount paid.`,
    );
    good = good && ok;
  }
  if (!good) {
    await rollback();
    console.error('A value did not move as it should: everything this run wrote was undone.');
    return 1;
  }
  console.log(
    'Done: the purchases are recorded; the next fund statement replaces these lines with its own.',
  );
  return 0;
}

main().then(
  (code) => process.exit(code),
  (e: Error) => {
    console.error(`Recording the purchases failed: ${e.message}`);
    process.exit(1);
  },
);
