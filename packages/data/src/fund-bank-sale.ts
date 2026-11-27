/**
 * Fund sales seen in the bank, kept in step with the fund statements (core fund-bank-sale.ts). Runs after every statement or alert
 * taken in (rebuildStatementMoves) and once a day:
 *
 *  1. an estimated sale a fund statement now covers is set aside (the statement has the exact sale, its units and its tax), and one
 *     whose bank line is gone is undone, units and cost given back;
 *  2. a credit for a fund sale that no statement has yet is recorded as an estimated sale of the one fund it fits;
 *  3. a credit that fits several funds, or none, is listed under Needs you (`bankSaleNeeds`), never guessed.
 *
 * Works with the service role (the jobs) or a signed-in person's client (an upload), always within one household.
 */
import {
  BANK_SALE_SOURCE,
  bankSalesToSetAside,
  classifyLines,
  planBankPurchases,
  planBankSales,
  salesAwaitingMoney,
  type BankPurchasePlan,
  type AppConfig,
  type BankSaleFund,
  type BankSalePlan,
  type Classified,
  type Need,
} from '@fwos/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { columnExists } from './columns';
import type { LoadedPortfolio } from './index';
import { pageAll } from './paging';
import { loadPortfolioData } from './index';
import { loadSettings } from './settings';
import { classifyContext, loadStatements, stmtLinesOf } from './statement-store';

type Stored = Awaited<ReturnType<typeof loadStatements>>;

interface PosRow {
  asset_id: string;
  fund_name: string | null;
  units: number | null;
  units_as_of: string | null;
  cas_as_of: string | null;
  cas_detail_to: string | null;
  provenance: string | null;
}

interface TxnRow {
  asset_id: string;
  txn_on: string;
  units: number;
  amount: number | string | null;
  source: string | null;
  source_ref: string | null;
  superseded_on: string | null;
}

export interface BankSaleState {
  funds: BankSaleFund[];
  /** every live line of the funds, with its reference */
  lines: TxnRow[];
  plan: BankSalePlan;
  /** debits for fund purchases no statement has yet */
  buys: BankPurchasePlan;
}

const latest = (...d: (string | null | undefined)[]) =>
  d
    .filter((x): x is string => !!x)
    .sort()
    .pop() ?? null;

/** What the funds, the bank lines and the Settings say now: the funds as the plan reads them and what it would do. Read only. */
export async function loadBankSaleState(
  db: SupabaseClient,
  householdId: string,
  ctx: {
    loaded: LoadedPortfolio;
    config: AppConfig;
    stored: Stored;
    classified?: Classified[];
    today?: string;
  },
): Promise<BankSaleState | null> {
  const { loaded, config, stored } = ctx;
  // an older database has no place for an estimated sale yet
  if (!(await columnExists(db, 'mf_transactions', 'cost_out'))) return null;
  const today = ctx.today ?? new Date().toISOString().slice(0, 10);
  const fundRows = loaded.assetRows.filter((a) => a.type === 'mutual_fund');
  if (fundRows.length === 0) return null;
  const ids = fundRows.map((a) => a.id);
  const [pos, txns] = await Promise.all([
    pageAll<PosRow>((from, to) =>
      db
        .from('mf_positions')
        .select('asset_id, fund_name, units, units_as_of, cas_as_of, cas_detail_to, provenance')
        .eq('household_id', householdId)
        .range(from, to),
    ),
    pageAll<TxnRow>((from, to) =>
      db
        .from('mf_transactions')
        .select('asset_id, txn_on, units, amount, source, source_ref, superseded_on')
        .eq('household_id', householdId)
        .order('txn_on')
        .order('id')
        .range(from, to),
    ),
  ]);
  const posOf = new Map(pos.map((p) => [p.asset_id, p]));
  const codes = [...new Set(fundRows.map((a) => a.amfi_code).filter((c): c is string => !!c))];
  const since = new Date(
    Date.parse(`${today}T00:00:00Z`) - (config.funds.bankSaleDays + 40) * 86_400_000,
  )
    .toISOString()
    .slice(0, 10);
  const navRows = codes.length
    ? await pageAll<{ amfi_code: string; nav_date: string; nav: number }>((from, to) =>
        db
          .from('mf_navs')
          .select('amfi_code, nav_date, nav')
          .in('amfi_code', codes)
          .gte('nav_date', since)
          .order('nav_date')
          .range(from, to),
      )
    : [];
  const navs = new Map<string, { date: string; nav: number }[]>();
  for (const n of navRows)
    (navs.get(n.amfi_code) ?? navs.set(n.amfi_code, []).get(n.amfi_code)!).push({
      date: n.nav_date,
      nav: Number(n.nav),
    });
  const live = txns.filter((t) => !t.superseded_on && ids.includes(t.asset_id));
  const funds: BankSaleFund[] = fundRows.map((a) => {
    const p = posOf.get(a.id);
    return {
      assetId: a.id,
      ownerId: a.owner_id,
      names: [p?.fund_name ?? '', a.nickname].filter((x) => x.trim() !== ''),
      status: a.status,
      units: p?.units === null || p?.units === undefined ? null : Number(p.units),
      unitsAsOf: p?.units_as_of ?? null,
      // the last day a statement (or a count of your own) shows: an estimate of ours does not count as one
      coveredTo: latest(
        p?.cas_detail_to,
        p?.cas_as_of,
        p?.provenance === BANK_SALE_SOURCE ? null : p?.units_as_of,
      ),
      lines: live
        .filter((t) => t.asset_id === a.id)
        .map((t) => ({
          date: t.txn_on,
          units: Number(t.units),
          source: t.source,
          sourceRef: t.source_ref,
          amount: t.amount === null ? null : Number(t.amount),
        })),
      navs: (a.amfi_code && navs.get(a.amfi_code)) || [],
    };
  });
  const classified =
    ctx.classified ??
    classifyLines(
      stmtLinesOf(stored.lines, loaded),
      classifyContext(loaded, config, stored.remittances, stored.rules),
    );
  const sells = new Set(
    classified.filter((c) => c.cls === 'fund_sell' && !c.counterpart).map((c) => c.id),
  );
  const owner = new Map(loaded.assetRows.map((a) => [a.id, a.owner_id]));
  const plan = planBankSales({
    lines: stored.lines
      .filter((l) => sells.has(l.id))
      .map((l) => ({
        id: l.id,
        accountId: l.asset_id,
        ownerId: owner.get(l.asset_id) ?? '',
        date: l.txn_on,
        amount: Number(l.amount),
        narration: l.narration,
      })),
    funds,
    recordedRefs: new Set(
      txns.filter((t) => t.source === BANK_SALE_SOURCE && t.source_ref).map((t) => t.source_ref!),
    ),
    settings: {
      today,
      days: config.funds.bankSaleDays,
      fullShare: config.funds.bankSaleFullShare,
      settleDays: config.liquidity.mfSettlementDays,
      navGapDays: config.funds.navGapDays,
    },
  });
  // a debit to a fund house the rules could not tie to a purchase on file: an estimated purchase of the fund it fits
  const buyIds = new Set(
    classified.filter((c) => c.cls === 'fund_buy' && !c.counterpart).map((c) => c.id),
  );
  const buys = planBankPurchases({
    lines: stored.lines
      .filter((l) => buyIds.has(l.id) && Number(l.amount) < 0)
      .map((l) => ({
        id: l.id,
        accountId: l.asset_id,
        ownerId: owner.get(l.asset_id) ?? '',
        date: l.txn_on,
        amount: Math.abs(Number(l.amount)),
        narration: l.narration,
      })),
    funds,
    recordedRefs: new Set(
      txns.filter((t) => t.source === BANK_SALE_SOURCE && t.source_ref).map((t) => t.source_ref!),
    ),
    settings: {
      today,
      days: config.funds.bankSaleDays,
      fullShare: config.funds.bankSaleFullShare,
      settleDays: config.liquidity.mfSettlementDays,
      navGapDays: config.funds.navGapDays,
      stampDutyPct: config.harvest.stampDutyPct,
    },
  });
  return { funds, lines: live, plan, buys };
}

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (iso: string) =>
  `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

/** The credits that could not be given to one fund, as Needs you items (each closes itself once a sale or a statement settles it). */
export function bankSaleNeeds(state: BankSaleState | null, loaded: LoadedPortfolio): Need[] {
  if (!state) return [];
  const name = new Map(loaded.assetRows.map((a) => [a.id, a.nickname]));
  const buyNeeds = state.buys.ask.map((q) => {
    const who = loaded.ownerName.get(q.ownerId) ?? 'One of you';
    const which =
      q.candidates.length > 0
        ? `: ${q.candidates
            .slice(0, 4)
            .map((id) => name.get(id) ?? 'a fund')
            .join(', ')}${q.candidates.length > 4 ? ', …' : ''}`
        : '';
    return {
      key: `fund-buy:${q.lineId}`,
      assetId: q.candidates.length === 1 ? q.candidates[0]! : q.accountId,
      title: `${who}: ${inr(q.amount)} went to a fund house on ${day(q.date)} and is in no fund yet. ${q.why}${which}. Add the purchase on the fund's page (Transactions, Add, Purchase), or the next fund statement records it.`,
      rank: 2,
    };
  });
  return [...buyNeeds, ...saleNeeds(state, loaded, name)];
}

function saleNeeds(
  state: BankSaleState,
  loaded: LoadedPortfolio,
  name: Map<string, string>,
): Need[] {
  return state.plan.ask.map((q) => {
    const who = loaded.ownerName.get(q.ownerId) ?? 'One of you';
    const which =
      q.candidates.length > 0
        ? `: ${q.candidates
            .slice(0, 4)
            .map((id) => name.get(id) ?? 'a fund')
            .join(', ')}${q.candidates.length > 4 ? ', …' : ''}`
        : '';
    return {
      key: `fund-sale:${q.lineId}`,
      assetId: q.candidates.length === 1 ? q.candidates[0]! : q.accountId,
      title: `${who}: ${inr(q.amount)} came in from a fund house on ${day(q.date)}. ${q.why}${which}. Add the sale on the fund's page (Transactions, Add, Sale), or the next fund statement records it.`,
      rank: 2,
    };
  });
}

export interface BankSaleSync {
  recorded: number;
  /** purchases estimated from bank debits */
  bought: number;
  setAside: number;
  undone: number;
  asked: number;
  /** something changed: the movements and the history should follow */
  changed: boolean;
  errors: string[];
}

/** Steps 1 and 2: set aside or undo what a statement or a lost bank line settles, then record what the plan gives one fund. */
export async function syncBankFundSales(
  db: SupabaseClient,
  householdId: string,
  ctx: {
    loaded: LoadedPortfolio;
    config: AppConfig;
    stored: Stored;
    classified?: Classified[];
    today?: string;
  },
): Promise<BankSaleSync> {
  const out: BankSaleSync = {
    recorded: 0,
    bought: 0,
    setAside: 0,
    undone: 0,
    asked: 0,
    changed: false,
    errors: [],
  };
  const state = await loadBankSaleState(db, householdId, ctx);
  if (!state) return out;
  // 1. a statement covers the day, or the bank line is gone (only judged when the bank lines were read at all)
  const settle = bankSalesToSetAside({
    funds: state.funds.map((f) => ({ assetId: f.assetId, coveredTo: f.coveredTo })),
    lines: state.lines.map((l) => ({
      assetId: l.asset_id,
      date: l.txn_on,
      source: l.source,
      sourceRef: l.source_ref,
    })),
    bankLineIds: new Set(ctx.stored.lines.map((l) => l.id)),
  }).filter((x) => !x.undo || ctx.stored.lines.length > 0);
  const byFund = new Map<string, { refs: string[]; to: string | null; reason: string }>();
  const cover = new Map(state.funds.map((f) => [f.assetId, f.coveredTo]));
  for (const x of settle) {
    if (x.undo) {
      // an estimated purchase gives back the units and the money it added while the count is still the one it wrote (the database's
      // undo gives back only a sale's)
      const bought = state.lines.find(
        (l) => l.asset_id === x.assetId && l.source_ref === x.ref && Number(l.units) > 0,
      );
      if (bought) {
        const err = await takeBackPurchase(db, householdId, bought);
        if (err) out.errors.push(`undo purchase: ${err}`);
      }
      const r = await db.rpc('undo_fund_bank_sale', {
        p_household: householdId,
        p_asset: x.assetId,
        p_ref: x.ref,
        p_reason: x.reason,
      });
      if (r.error) out.errors.push(`undo: ${r.error.message}`);
      else if ((r.data as { undone?: boolean } | null)?.undone) out.undone++;
      continue;
    }
    const g = byFund.get(x.assetId) ?? {
      refs: [],
      to: cover.get(x.assetId) ?? null,
      reason: x.reason,
    };
    g.refs.push(x.ref);
    byFund.set(x.assetId, g);
  }
  for (const [assetId, g] of byFund) {
    const r = await db.rpc('supersede_fund_lines', {
      p_household: householdId,
      p_asset: assetId,
      p_refs: g.refs,
      p_statement_ref: `statement-to:${g.to ?? ''}`,
      p_statement_on: g.to,
      p_reason: g.reason,
    });
    if (r.error) out.errors.push(`set aside: ${r.error.message}`);
    else out.setAside += Number(r.data ?? 0);
  }
  // 2. what fits one fund is recorded; the rest is asked (bankSaleNeeds)
  for (const s of state.plan.record) {
    const r = await db.rpc('record_fund_bank_sale', {
      p_household: householdId,
      p_asset: s.fundId,
      p_date: s.date,
      p_amount: s.amount,
      p_nav: s.nav,
      p_units: s.units,
      p_all: s.all,
      p_ref: s.ref,
      p_note: s.note,
    });
    if (r.error) out.errors.push(`record: ${r.error.message}`);
    else if ((r.data as { recorded?: boolean } | null)?.recorded) out.recorded++;
  }
  // 2b. purchases: a debit that fits one fund is recorded as an estimated purchase; the rest is asked (bankSaleNeeds)
  for (const b of state.buys.record) {
    const err = await recordBankPurchase(db, householdId, b);
    if (err === null) out.bought++;
    else if (err !== '') out.errors.push(`purchase: ${err}`);
  }
  out.asked = state.plan.ask.length + state.buys.ask.length;
  out.changed = out.recorded + out.bought + out.setAside + out.undone > 0;
  return out;
}

interface PosCount {
  units: number | string | null;
  units_as_of: string | null;
  invested: number | string | null;
  provenance: string | null;
}

/**
 * Records a purchase estimated from a bank debit: the line (source 'bank', its reference the bank line's, so it is made once and a
 * fund statement covering the day sets it aside) and the fund's units, their date and the amount invested moved on by it. Returns
 * null when recorded, '' when passed over on purpose (made already, or a later unit count is on file), else the error.
 */
async function recordBankPurchase(
  db: SupabaseClient,
  householdId: string,
  b: {
    fundId: string;
    date: string;
    amount: number;
    nav: number;
    units: number;
    ref: string;
    note: string;
  },
): Promise<string | null> {
  const made = await db
    .from('mf_transactions')
    .select('id')
    .eq('household_id', householdId)
    .eq('asset_id', b.fundId)
    .eq('source_ref', b.ref)
    .limit(1);
  if (made.error) return made.error.message;
  if ((made.data ?? []).length > 0) return '';
  const pos = await db
    .from('mf_positions')
    .select('units, units_as_of, invested, provenance')
    .eq('household_id', householdId)
    .eq('asset_id', b.fundId)
    .maybeSingle();
  if (pos.error) return pos.error.message;
  const p = pos.data as PosCount | null;
  if (!p) return '';
  if (p.units_as_of && p.units_as_of > b.date) return '';
  const ins = await db.from('mf_transactions').insert({
    household_id: householdId,
    asset_id: b.fundId,
    txn_on: b.date,
    kind: 'purchase',
    amount: b.amount,
    units: b.units,
    nav: b.nav,
    balance_units: null,
    description: b.note.slice(0, 200),
    source: BANK_SALE_SOURCE,
    source_ref: b.ref,
  });
  if (ins.error) return ins.error.message;
  if (p.units !== null) {
    const up = await db
      .from('mf_positions')
      .update({
        units: Math.round((Number(p.units) + b.units) * 10_000) / 10_000,
        units_as_of: b.date,
        invested: Math.round((Number(p.invested ?? 0) + b.amount) * 100) / 100,
        provenance: BANK_SALE_SOURCE,
      })
      .eq('household_id', householdId)
      .eq('asset_id', b.fundId);
    if (up.error) return up.error.message;
  }
  return null;
}

/** Takes an estimated purchase's units and money back off the fund while its count is still the one the purchase wrote. */
async function takeBackPurchase(
  db: SupabaseClient,
  householdId: string,
  line: TxnRow,
): Promise<string | null> {
  const pos = await db
    .from('mf_positions')
    .select('units, units_as_of, invested, provenance')
    .eq('household_id', householdId)
    .eq('asset_id', line.asset_id)
    .maybeSingle();
  if (pos.error) return pos.error.message;
  const p = pos.data as PosCount | null;
  if (!p || p.provenance !== BANK_SALE_SOURCE || p.units_as_of !== line.txn_on || p.units === null)
    return null;
  const up = await db
    .from('mf_positions')
    .update({
      units: Math.max(0, Math.round((Number(p.units) - Number(line.units)) * 10_000) / 10_000),
      invested: Math.max(
        0,
        Math.round((Number(p.invested ?? 0) - Math.abs(Number(line.amount ?? 0))) * 100) / 100,
      ),
    })
    .eq('household_id', householdId)
    .eq('asset_id', line.asset_id);
  return up.error ? up.error.message : null;
}

/** The daily check: everything read afresh, then step 1 and 2 (the job rebuilds the movements and the history when it changed). */
export async function refreshBankFundSales(
  db: SupabaseClient,
  householdId: string,
): Promise<BankSaleSync> {
  const [loaded, { config }, stored] = await Promise.all([
    loadPortfolioData(db, { householdId }),
    loadSettings(db, householdId),
    loadStatements(db, householdId),
  ]);
  return syncBankFundSales(db, householdId, { loaded, config, stored });
}

/**
 * Fund sales on a statement whose money is not in a bank account on file yet (core sale-money.ts), as Needs you items: on its way
 * until the expected day and the grace days are over, then late. Each clears itself once a credit for it is on file.
 */
export function saleMoneyNeeds(
  loaded: LoadedPortfolio,
  stored: Stored,
  classified: readonly Classified[],
  config: AppConfig,
  today = new Date().toISOString().slice(0, 10),
): Need[] {
  const funds = new Map(
    loaded.assetRows.filter((a) => a.type === 'mutual_fund').map((a) => [a.id, a]),
  );
  const sales: { assetId: string; ownerId: string; date: string; amount: number }[] = [];
  for (const [assetId, rows] of loaded.engine?.fundLines ?? new Map()) {
    const f = funds.get(assetId);
    if (!f) continue;
    for (const r of rows) {
      // a sale on a statement (an estimate made from a bank credit is already the money in the bank)
      if (String(r.kind ?? '') !== 'redeem' || r.source === BANK_SALE_SOURCE) continue;
      const amount = Math.abs(Number(r.amount));
      if (amount > 0) sales.push({ assetId, ownerId: f.owner_id, date: String(r.txn_on), amount });
    }
  }
  if (sales.length === 0) return [];
  const verdict = new Map(classified.map((c) => [c.id, c]));
  const awaited = salesAwaitingMoney({
    sales,
    credits: stored.lines
      .filter((l) => Number(l.amount) > 0)
      .map((l) => {
        const c = verdict.get(l.id);
        return {
          id: l.id,
          date: l.txn_on,
          amount: Number(l.amount),
          cls: c?.cls ?? '',
          fundId: c?.counterpart && funds.has(c.counterpart) ? c.counterpart : null,
        };
      }),
    settings: {
      today,
      days: config.funds.saleMoneyDays,
      settleDays: config.liquidity.mfSettlementDays,
      graceDays: config.funds.saleMoneyGraceDays,
      minShare: config.funds.saleMoneyMinShare,
    },
  });
  return awaited.map((x) => {
    const who = loaded.ownerName.get(x.ownerId) ?? 'One of you';
    const fund = funds.get(x.assetId)?.nickname ?? 'a fund';
    const head = `${who}: ${inr(x.amount)} from selling ${fund} on ${day(x.date)}`;
    return {
      key: `sale-money:${x.assetId}:${x.date}:${Math.round(x.amount)}`,
      assetId: x.assetId,
      title: x.late
        ? `${head} has not reached a bank account on file; it was due by ${day(x.expectedBy)}. Check with the fund house, or add the bank statement that shows it. This clears itself once the credit is on file.`
        : `${head} is on its way to the bank (the fund statement shows the sale; expected by ${day(x.expectedBy)}). Until it arrives it is in neither the fund nor a bank. This clears itself once the credit is on file.`,
      rank: x.late ? 2 : 3,
    };
  });
}
