/**
 * Puts right what earlier fund statements left wrong, where the statements' own figures prove it:
 *
 *  1. a statement line whose units and price were read the wrong way round (a statement that prints the price before the units):
 *     the units are what the line's printed unit balance moved by, so a line whose units do not fit the move but whose price does
 *     has the two swapped back;
 *  2. a line from a transactions file (CSV) that a statement line repeats (the same day with the same units, or the very same
 *     units dated up to a month apart): the statement's line stands and the file's is set aside (kept, not deleted);
 *  3. a unit count the transactions do not reach, when every folio's last statement line prints its unit balance and those
 *     balances add up exactly to the transactions: that total is the holding, so it becomes the count;
 *  3b. a unit count that is exactly what the transactions held on an earlier day, with only fund statement lines after that day
 *     (a sale the count was taken before): the count is out of date, and the transactions' total, which the statement's own
 *     balances bear out, becomes the count.
 *
 * Nothing is changed on a guess: a fund whose figures do not prove the change is left as it is. Pure planning (`planFundRepair`)
 * and the writes (`repairFunds`) are separate.
 */
import { ledgerEnds, pushTo, withFolios } from '@fwos/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { pageAll } from './paging';

export interface RepairLine {
  id: string;
  assetId: string;
  date: string;
  units: number;
  /** the money the line moved, when known */
  amount?: number | null;
  nav: number | null;
  balance: number | null;
  source: string | null;
  ref: string;
  /** the line's words: a transactions file names its folio there */
  description?: string | null;
}

export interface RepairPosition {
  assetId: string;
  units: number | null;
  detailTo: string | null;
  /** the amount invested on record (cost of the units held) */
  invested?: number | null;
}

export interface FundRepairPlan {
  swaps: { id: string; assetId: string; units: number; nav: number }[];
  duplicates: { assetId: string; ref: string; date: string }[];
  counts: { assetId: string; before: number; units: number; asOf: string }[];
  /** the cost of units sold left in the amount invested: it becomes the cost of the units still held (first in, first out) */
  invested: { assetId: string; before: number; after: number }[];
  /**
   * funds whose lines still do not reach the count after the repair: the difference and the lines whose units are that difference
   * (the likely repeat), by source, day and folio ending only, for the job's log
   */
  unexplained: { assetId: string; diff: number; suspects: string[] }[];
}

const TOL = 0.0015;
/** the most days apart an app's line and a statement's can be dated and still be one transaction (the units the same to 0.001) */
const DUP_DAYS = 31;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** The folio a statement line belongs to (its reference is date|kind|amount|units|folio|n); a file's lines count as one. */
function folioOf(l: RepairLine): string {
  if (l.source === 'cas') {
    const parts = l.ref.split('|');
    if (parts.length >= 6) return `cas:${parts[4]}`;
  }
  return `${l.source ?? '?'}`;
}

/**
 * Each line's folio with a transactions file's folios joined to the statement folio they are the history of (core withFolios): a
 * file's lines name their folio only in words, so on their own they would be counted apart from the statement's balances.
 */
function folioMap(lines: readonly RepairLine[]): (l: RepairLine) => string {
  const tagged = withFolios(
    lines.map((l) => ({
      ...l,
      folio: l.source === 'cas' && folioOf(l).startsWith('cas:') ? folioOf(l) : null,
    })),
    0.001,
  );
  const by = new Map(tagged.map((t) => [t.id, t.folio ?? folioOf(t)]));
  return (l) => by.get(l.id) ?? folioOf(l);
}

/** The holding the folios' last printed unit balances add up to, when every folio's last line prints one. */
function provenTotal(
  live: readonly RepairLine[],
  folio: (l: RepairLine) => string = folioOf,
): number | null {
  const groups = new Map<string, RepairLine[]>();
  for (const l of live) pushTo(groups, folio(l), l);
  let total = 0;
  for (const g of groups.values()) {
    const last = [...g].sort((a, b) => a.date.localeCompare(b.date)).at(-1)!;
    if (last.balance === null) return null;
    total += last.balance;
  }
  return total;
}

/** The cost of the units still held after these lines: first in, first out, folio by folio. */
function heldCost(
  lines: readonly RepairLine[],
  folio: (l: RepairLine) => string = folioOf,
): number {
  let held = 0;
  const groups = new Map<string, RepairLine[]>();
  for (const l of lines) pushTo(groups, folio(l), l);
  for (const g of groups.values()) {
    const lots: { units: number; cost: number }[] = [];
    for (const l of [...g].sort((a, b) => a.date.localeCompare(b.date))) {
      if (l.units > TOL) lots.push({ units: l.units, cost: l.amount ?? 0 });
      else if (l.units < -TOL) {
        let out = -l.units;
        while (out > TOL && lots.length) {
          const lot = lots[0]!;
          const take = Math.min(out, lot.units);
          lot.cost -= (lot.cost * take) / lot.units;
          lot.units -= take;
          out -= take;
          if (lot.units <= TOL) lots.shift();
        }
      }
    }
    held += lots.reduce((a, x) => a + x.cost, 0);
  }
  return Math.round(held * 100) / 100;
}

export function planFundRepair(
  lines: readonly RepairLine[],
  positions: readonly RepairPosition[],
): FundRepairPlan {
  const plan: FundRepairPlan = {
    swaps: [],
    duplicates: [],
    counts: [],
    invested: [],
    unexplained: [],
  };
  const byAsset = new Map<string, RepairLine[]>();
  for (const l of lines) pushTo(byAsset, l.assetId, { ...l });

  for (const [assetId, all] of byAsset) {
    // 1. units read as the price
    const folios = new Map<string, RepairLine[]>();
    for (const l of all) pushTo(folios, folioOf(l), l);
    for (const [folio, fl] of folios) {
      if (!folio.startsWith('cas:')) continue;
      fl.sort((a, b) => a.date.localeCompare(b.date));
      let prev: number | null = null;
      fl.forEach((x, i) => {
        if (x.balance === null) return;
        const step = prev !== null ? x.balance - prev : i === 0 ? x.balance : null;
        if (step !== null && x.nav !== null) {
          const fits = (u: number) => Math.abs(Math.abs(u) - Math.abs(step)) <= TOL;
          if (!fits(x.units) && fits(x.nav) && Math.abs(x.nav) > TOL) {
            const units = step < 0 ? -Math.abs(x.nav) : Math.abs(x.nav);
            plan.swaps.push({ id: x.id, assetId, units, nav: Math.abs(x.units) });
            x.nav = Math.abs(x.units);
            x.units = units;
          }
        }
        prev = x.balance;
      });
    }

    // 1b. the same, told by a file's line of the same day: the statement line's "units" times the file line's units is its amount,
    // so its "units" are the price (needs no folio)
    const swapped = new Set(plan.swaps.map((x) => x.id));
    for (const s of all.filter((l) => l.source === 'cas' && !swapped.has(l.id))) {
      const amount = Math.abs(s.amount ?? 0);
      if (!(amount > 0)) continue;
      const twin = all.find(
        (f) =>
          f.source === 'csv' &&
          f.date === s.date &&
          Math.abs(Math.abs(f.units) - Math.abs(s.units)) > TOL &&
          Math.abs(Math.abs(f.units) * Math.abs(s.units) - amount) <= Math.max(1, amount * 0.01),
      );
      if (!twin) continue;
      const units = Math.sign(twin.units) * Math.abs(twin.units);
      plan.swaps.push({ id: s.id, assetId, units, nav: Math.abs(s.units) });
      s.nav = Math.abs(s.units);
      s.units = units;
    }

    // 2. a file's line repeated by a statement's: the same day with nearly the same units, or (an app dates a purchase by the order,
    // a statement by the day the units were issued, which for money still on its way can be days later) the very same units, to the
    // thousandth, within a month. Same-day pairs are matched first.
    const statement = all.filter((l) => l.source === 'cas');
    const used = new Set<string>();
    const dupRefs = new Set<string>();
    const files = all.filter((l) => l.source === 'csv');
    const sameDay = (f: RepairLine, x: RepairLine) =>
      x.date === f.date &&
      Math.sign(x.units) === Math.sign(f.units) &&
      Math.abs(x.units - f.units) <= Math.max(0.002, Math.abs(f.units) * 0.002);
    const sameUnits = (f: RepairLine, x: RepairLine) =>
      Math.sign(x.units) === Math.sign(f.units) &&
      Math.abs(x.units - f.units) <= 0.0015 &&
      Math.abs(Date.parse(`${x.date}T00:00:00Z`) - Date.parse(`${f.date}T00:00:00Z`)) <=
        DUP_DAYS * 86_400_000;
    for (const match of [sameDay, sameUnits])
      for (const f of files) {
        if (dupRefs.has(f.ref)) continue;
        const twin = statement.find((x) => !used.has(x.id) && match(f, x));
        if (!twin) continue;
        used.add(twin.id);
        dupRefs.add(f.ref);
        plan.duplicates.push({
          assetId,
          ref: f.ref,
          date: f.date > twin.date ? f.date : twin.date,
        });
      }

    const live = all.filter((l) => !dupRefs.has(l.ref));
    const pos = positions.find((p) => p.assetId === assetId);
    if (!pos || live.length === 0) continue;
    const folio = folioMap(live);
    const sum = live.reduce((a, l) => a + l.units, 0);
    const lastDate = live
      .map((l) => l.date)
      .sort()
      .at(-1)!;
    let units = pos.units;

    // 3. the count the statement balances prove
    const total = provenTotal(live, folio);
    if (
      units !== null &&
      total !== null &&
      Math.abs(total - sum) <= 0.002 &&
      Math.abs(total - units) > 0.002
    ) {
      plan.counts.push({
        assetId,
        before: units,
        units: r3(total),
        asOf: pos.detailTo && pos.detailTo > lastDate ? pos.detailTo : lastDate,
      });
      units = r3(total);
    } else if (units !== null && Math.abs(sum - units) > 0.002) {
      // 3b. a count taken before the latest statement lines: exactly what the lines held on an earlier day, and only statement lines
      // after it; the lines must hang together (the statement's balances follow from them, nothing held before the first line)
      const ordered = [...live].sort((a, b) => a.date.localeCompare(b.date));
      let run = 0;
      let matchedOn: string | null = null;
      for (let i = 0; i < ordered.length; i++) {
        run += ordered[i]!.units;
        const endOfDay = i === ordered.length - 1 || ordered[i + 1]!.date !== ordered[i]!.date;
        if (endOfDay && Math.abs(run - units) <= 0.002) matchedOn = ordered[i]!.date;
      }
      const after = matchedOn ? ordered.filter((l) => l.date > matchedOn!) : [];
      const ends = ledgerEnds(
        live.map((l) => ({
          date: l.date,
          units: l.units,
          amount: l.amount ?? 0,
          balance: l.balance,
          source: l.source,
          description: l.description ?? null,
          folio: l.source === 'cas' && folioOf(l).startsWith('cas:') ? folioOf(l) : null,
        })),
        0.001,
      );
      if (
        after.length > 0 &&
        after.every((l) => l.source === 'cas') &&
        ends.breaks === 0 &&
        (ends.opening ?? 0) <= 0.002 &&
        ends.closing !== null &&
        Math.abs(ends.closing - sum) <= 0.002 &&
        sum > -0.002
      ) {
        plan.counts.push({
          assetId,
          before: units,
          units: r3(Math.max(0, sum)),
          asOf: pos.detailTo && pos.detailTo > lastDate ? pos.detailTo : lastDate,
        });
        units = r3(Math.max(0, sum));
      }
    }

    // what is still out, for the log
    if (units !== null && Math.abs(sum - units) > 0.002) {
      const diff = r3(sum - units);
      const tail = (x: RepairLine) => {
        const f = folio(x).replace(/[^0-9]/g, '');
        return f ? `…${f.slice(-4)}` : '-';
      };
      plan.unexplained.push({
        assetId,
        diff,
        suspects: all
          .filter((x) => Math.abs(Math.abs(x.units) - Math.abs(diff)) <= 0.002)
          .map(
            (x) =>
              `${x.source ?? '?'} ${x.date} folio ${tail(x)}${x.balance !== null ? ' with balance' : ''}${dupRefs.has(x.ref) ? ' (set aside now)' : ''}`,
          ),
      });
    }

    // 4. the amount invested still holding the cost of units sold: it equals everything ever put in, or the cost of what was held
    // before the last sale, although units were sold, and the transactions reach the count. The cost of what is still held
    // (first in, first out, folio by folio) replaces it.
    if (pos.invested !== null && pos.invested !== undefined && units !== null) {
      const sales = live.filter((l) => l.units < -TOL);
      const buys = live.filter((l) => l.units > TOL);
      const proven = provenTotal(live, folio);
      const reaches =
        Math.abs(sum - units) <= 0.002 || (proven !== null && Math.abs(proven - sum) <= 0.002);
      const amountsKnown = buys.every((l) => (l.amount ?? 0) > 0);
      if (sales.length && reaches && amountsKnown) {
        const putIn = buys.reduce((a, l) => a + (l.amount ?? 0), 0);
        const lastSale = sales
          .map((l) => l.date)
          .sort()
          .at(-1)!;
        const after = heldCost(live, folio);
        const beforeLastSale = heldCost(
          live.filter((l) => l.date < lastSale),
          folio,
        );
        const stale =
          Math.abs(pos.invested - putIn) <= 1 || Math.abs(pos.invested - beforeLastSale) <= 1;
        if (stale && after < pos.invested - 1)
          plan.invested.push({ assetId, before: pos.invested, after });
      }
    }
  }
  return plan;
}

export interface FundRepairResult {
  swapped: number;
  duplicatesSetAside: number;
  countsSet: number;
  investedSet: number;
  errors: string[];
}

/** Reads the household's fund lines and counts, plans the repair and (with write) applies it. */
export async function repairFunds(
  db: SupabaseClient,
  householdId: string,
  write: boolean,
): Promise<FundRepairResult & { plan: FundRepairPlan }> {
  const [rows, pos] = await Promise.all([
    pageAll<{
      id: string;
      asset_id: string;
      txn_on: string;
      units: number | string;
      amount: number | string | null;
      nav: number | string | null;
      balance_units: number | string | null;
      source: string | null;
      source_ref: string;
      description: string | null;
    }>((from, to) =>
      db
        .from('mf_transactions')
        .select(
          'id, asset_id, txn_on, units, amount, nav, balance_units, source, source_ref, description',
        )
        .eq('household_id', householdId)
        .is('superseded_on', null)
        .order('txn_on')
        .order('id')
        .range(from, to),
    ),
    pageAll<{
      asset_id: string;
      units: number | string | null;
      invested: number | string | null;
      cas_detail_to: string | null;
    }>((from, to) =>
      db
        .from('mf_positions')
        .select('asset_id, units, invested, cas_detail_to')
        .eq('household_id', householdId)
        .range(from, to),
    ),
  ]);
  const num = (x: number | string | null) => (x === null ? null : Number(x));
  const plan = planFundRepair(
    rows.map((r) => ({
      id: r.id,
      assetId: r.asset_id,
      date: r.txn_on,
      units: Number(r.units),
      amount: num(r.amount),
      nav: num(r.nav),
      balance: num(r.balance_units),
      source: r.source,
      ref: r.source_ref,
      description: r.description,
    })),
    pos.map((p) => ({
      assetId: p.asset_id,
      units: num(p.units),
      invested: num(p.invested),
      detailTo: p.cas_detail_to,
    })),
  );
  const out: FundRepairResult & { plan: FundRepairPlan } = {
    swapped: 0,
    duplicatesSetAside: 0,
    countsSet: 0,
    investedSet: 0,
    errors: [],
    plan,
  };
  if (!write) return out;
  for (const s of plan.swaps) {
    const { error } = await db
      .from('mf_transactions')
      .update({ units: s.units, nav: s.nav })
      .eq('id', s.id)
      .eq('household_id', householdId);
    if (error) out.errors.push(`units: ${error.message}`);
    else out.swapped++;
  }
  const dupsBy = new Map<string, { refs: string[]; on: string }>();
  for (const d of plan.duplicates) {
    const g = dupsBy.get(d.assetId) ?? { refs: [], on: d.date };
    g.refs.push(d.ref);
    if (d.date > g.on) g.on = d.date;
    dupsBy.set(d.assetId, g);
  }
  for (const [assetId, g] of dupsBy) {
    const r = await db.rpc('supersede_fund_lines', {
      p_household: householdId,
      p_asset: assetId,
      p_refs: g.refs,
      p_statement_ref: `statement-repeats:${g.on}`,
      p_statement_on: g.on,
      p_reason:
        'A fund statement has the same transaction (the same units, dated the same or within a month)',
    });
    if (r.error) out.errors.push(`set aside: ${r.error.message}`);
    else out.duplicatesSetAside += Number(r.data ?? 0);
  }
  for (const c of plan.counts) {
    const { error } = await db
      .from('mf_positions')
      .update({ units: c.units, units_as_of: c.asOf, provenance: 'cas' })
      .eq('asset_id', c.assetId)
      .eq('household_id', householdId);
    if (error) out.errors.push(`count: ${error.message}`);
    else out.countsSet++;
  }
  for (const v of plan.invested) {
    const { error } = await db
      .from('mf_positions')
      .update({ invested: v.after })
      .eq('asset_id', v.assetId)
      .eq('household_id', householdId);
    if (error) out.errors.push(`invested: ${error.message}`);
    else out.investedSet++;
  }
  return out;
}
