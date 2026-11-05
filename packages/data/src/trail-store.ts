import {
  classifyLines,
  LINE_CLASS_LABEL,
  categoryLabel,
  moneyChain,
  moneyTrail,
  type MoneyChain,
  type TraceOptions,
  type Classified,
  type Hop,
  trailLines,
  type Trail,
  type TrailAsset,
  type TrailLine,
} from '@fwos/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadPortfolioData, type LoadedPortfolio } from './index';
import { pageAll } from './paging';
import { loadSettings } from './settings';
import {
  classifyContext,
  loadStatements,
  stmtLinesOf,
  type StoredBankStatement,
  type StoredLine,
} from './statement-store';

export interface MoneyTrailData {
  trails: Map<string, Trail>;
  /** each holding's owner and whether it has statements (its trail is complete) or only transfers from Singapore */
  holdings: {
    id: string;
    ownerId: string;
    kind: 'account' | 'deposit' | 'fund';
    statements: boolean;
  }[];
  remittances: { count: number; amount: number; proven: number; placed: number };
  ownershipFrom: string;
  /** every statement line, and what the rules make of each */
  lines: StoredLine[];
  statements: StoredBankStatement[];
  classified: Map<string, Classified>;
  /** the transfers from Singapore on file, by id */
  remitById: Map<string, { receivedOn: string; amount: number }>;
  /** every rupee followed step by step (money-chain.ts), and how far a page follows it (Settings) */
  chain: MoneyChain;
  traceOptions: TraceOptions;
}

/**
 * Everything the money trail is worked out from: the statement lines as the rules read them, the transfers from Singapore (for an
 * account with no statements, they are its only known source), the deposits on file and each account's balance before its first
 * statement.
 */
export async function loadMoneyTrail(
  db: SupabaseClient,
  householdId?: string,
  /** what the page already loaded, so it is not read twice */
  preloaded?: LoadedPortfolio,
): Promise<MoneyTrailData> {
  // the portfolio, the settings, the statement lines and the transfers are read at once
  const remitsP = pageAll<{
    id: string;
    received_on: string;
    amount_inr: number;
    to_asset_id: string | null;
    to_basis: string | null;
    from_asset_id: string | null;
  }>((a, b) => {
    const q = db
      .from('remittances')
      .select('id, received_on, amount_inr, to_asset_id, to_basis, from_asset_id')
      .order('id');
    return (householdId ? q.eq('household_id', householdId) : q).range(a, b);
  });
  const [loaded, { config }, stored, remits] = await Promise.all([
    preloaded ?? loadPortfolioData(db, householdId ? { householdId } : {}),
    loadSettings(db, householdId),
    loadStatements(db, householdId),
    remitsP,
  ]);
  const lines = stmtLinesOf(stored.lines, loaded);
  const ctx = classifyContext(loaded, config, stored.remittances, stored.rules);
  const classified = classifyLines(lines, ctx);
  const tl: TrailLine[] = trailLines(lines, classified);

  // transfers from Singapore into an account with no statement: the only movements known for it
  const withLines = new Set(stored.lines.map((l) => l.asset_id));
  for (const r of remits)
    if (r.to_asset_id && !withLines.has(r.to_asset_id))
      tl.push({
        id: `remit:${r.id}`,
        assetId: r.to_asset_id,
        date: r.received_on,
        amount: Number(r.amount_inr),
        cls: 'own_transfer',
        counterpart: r.from_asset_id,
        narration: 'Transfer from Singapore (Wise)',
      });

  // each account's balance before its first statement
  const openings = new Map<string, number>();
  for (const s of [...stored.statements].sort((a, b) => a.from_on.localeCompare(b.from_on)))
    if (!openings.has(s.asset_id) && s.opening !== null)
      openings.set(s.asset_id, Number(s.opening));

  const kindOf = {
    bank_account: 'account',
    fixed_deposit: 'deposit',
    mutual_fund: 'fund',
  } as const;
  const assets: TrailAsset[] = loaded.assetRows
    .filter((a) => a.type in kindOf)
    .map((a) => ({
      id: a.id,
      ownerId: a.owner_id,
      kind: kindOf[a.type as keyof typeof kindOf],
      ...(a.type === 'bank_account' && a.currency !== 'INR' ? { abroad: true } : {}),
    }));
  const trails = moneyTrail({
    lines: tl,
    assets,
    openings,
    ownershipFrom: config.capital.ownershipFrom,
  });
  // the bank's own order of each account's lines within a day, from the running balance
  const seq = new Map<string, number>();
  const byAccount = new Map<string, StoredLine[]>();
  for (const l of stored.lines)
    byAccount.set(l.asset_id, [...(byAccount.get(l.asset_id) ?? []), l]);
  for (const rows of byAccount.values())
    for (const r of chainOrder(
      rows.map((l) => ({
        id: l.id,
        date: l.txn_on,
        amount: Number(l.amount),
        balance: l.balance === null ? null : Number(l.balance),
      })),
    ))
      seq.set(r.id, r.seq);
  const chain = moneyChain({
    lines: tl.map((l) => ({ ...l, seq: seq.get(l.id) ?? 0 })),
    assets,
    deposits: ctx.deposits,
    openings,
    method: config.statements.trailRecentFirst ? 'recent' : 'mix',
    pairDays: config.estimates.transferPairDays,
    bankOf: new Map([
      ...ctx.accounts.map((a) => [a.assetId, a.bank ?? null] as const),
      ...ctx.deposits.map((d) => [d.assetId, d.bank ?? null] as const),
    ]),
    ...(loaded.bank ? { spans: loaded.bank.spans } : {}),
    remittanceOf: new Map([
      ...classified.filter((c) => c.remittanceId).map((c) => [c.id, c.remittanceId!] as const),
      ...tl.filter((l) => l.id.startsWith('remit:')).map((l) => [l.id, l.id.slice(6)] as const),
    ]),
  });
  const holdings = assets
    .filter((a) => !a.abroad && trails.has(a.id))
    .map(({ id, ownerId, kind }) => ({ id, ownerId, kind, statements: withLines.has(id) }));
  return {
    trails,
    holdings,
    remittances: {
      count: remits.length,
      amount: remits.reduce((s, r) => s + Number(r.amount_inr), 0),
      proven: remits.filter((r) => r.to_basis === 'statement').length,
      placed: remits.filter((r) => r.to_asset_id).length,
    },
    ownershipFrom: config.capital.ownershipFrom,
    lines: stored.lines,
    statements: stored.statements,
    classified: new Map(classified.map((c) => [c.id, c])),
    remitById: new Map(
      remits.map((r) => [r.id, { receivedOn: r.received_on, amount: Number(r.amount_inr) }]),
    ),
    chain,
    traceOptions: {
      smallest: config.statements.trailSmallest,
      depth: config.statements.trailDepth,
      budget: config.statements.trailSteps,
    },
  };
}

/** A statement line as the account page lists it. */
export interface AccountLine {
  id: string;
  date: string;
  amount: number;
  balance: number | null;
  narration: string;
  /** what the rules make of it, in a few words */
  kind: string;
  /** what it was spent on or came in as (its tag's label), and whether that is the best explanation rather than a certain one */
  tag: string | null;
  /** the tag's id (statement-categories.ts) */
  category: string | null;
  bestGuess: boolean;
  /** still waiting for an answer */
  toAnswer: boolean;
  /** the bank's order of the account's lines, oldest 0 (lines of one day follow the running balance) */
  seq: number;
}

/**
 * Every statement line of one account, newest first. Lines of the same day keep the bank's own order, worked out from the running
 * balance (each line's balance is the one before plus its amount), so a credit and the debit that followed it read the right way
 * round; `seq` is that order (oldest 0).
 */
export function accountLines(t: MoneyTrailData, assetId: string): AccountLine[] {
  const rows = t.lines
    .filter((l) => l.asset_id === assetId)
    .map((l) => {
      const c = t.classified.get(l.id);
      return {
        id: l.id,
        date: l.txn_on,
        amount: Number(l.amount),
        balance: l.balance === null ? null : Number(l.balance),
        narration: l.narration,
        kind: c ? LINE_CLASS_LABEL[c.cls] : 'Not sorted yet',
        tag: c?.category ? categoryLabel(c.category) : null,
        category: c?.category ?? null,
        bestGuess: !!c?.reason.startsWith('Best guess'),
        toAnswer: !c || c.cls === 'ask_in' || c.cls === 'ask_out',
        seq: 0,
      };
    });
  return chainOrder(rows).reverse();
}

/** A bank account's lines as Monthly update and the account page check a typed balance against. */
export interface AccountCheck {
  /** the balance the lines on file reach: the last balance the bank gave, moved on by any line after it that gave none */
  reach: number | null;
  /** the day of the last line */
  on: string | null;
  /** the lines that need an answer, newest first */
  ask: {
    id: string;
    date: string;
    amount: number;
    narration: string;
    reason: string;
    /** the tag the narration suggests, if any */
    category: string | null;
  }[];
}

/** Each bank account's check: what its lines reach, and which of them need an answer. */
export function accountChecks(
  t: Pick<MoneyTrailData, 'lines' | 'classified'>,
): Record<string, AccountCheck> {
  const byAsset = new Map<string, StoredLine[]>();
  for (const l of t.lines) byAsset.set(l.asset_id, [...(byAsset.get(l.asset_id) ?? []), l]);
  const out: Record<string, AccountCheck> = {};
  for (const [id, ls] of byAsset) {
    const rows = chainOrder(
      ls.map((l) => ({
        id: l.id,
        date: l.txn_on,
        amount: Number(l.amount),
        balance: l.balance === null ? null : Number(l.balance),
        narration: l.narration,
      })),
    );
    let reach: number | null = null;
    for (const r of rows)
      reach =
        r.balance !== null
          ? r.balance
          : reach === null
            ? null
            : Math.round((reach + r.amount) * 100) / 100;
    out[id] = {
      reach,
      on: rows.length ? rows[rows.length - 1]!.date : null,
      ask: rows
        .filter((r) => {
          const c = t.classified.get(r.id);
          return !c || c.cls === 'ask_in' || c.cls === 'ask_out';
        })
        .reverse()
        .map((r) => ({
          id: r.id,
          date: r.date,
          amount: r.amount,
          narration: r.narration,
          reason: t.classified.get(r.id)?.reason ?? 'Not sorted yet',
          category: t.classified.get(r.id)?.category ?? null,
        })),
    };
  }
  return out;
}

/**
 * One day's lines in the bank's own order: the order in which every balance follows from the one before (start + amount = balance),
 * found by trying the possibilities in turn and stepping back from a dead end, so a day that opens with ₹1 test transfers, or a credit
 * and the deposits it paid for, comes out as it happened. The start is the balance the day before when known, else each balance a
 * line could have started from, the smallest first. Lines with no balance keep their place at the end. Null when no order fits every balance (a statement
 * with a gap), so the caller can fall back.
 */
function dayChain<T extends { id: string; amount: number; balance: number | null }>(
  rows: T[],
  start: number | null,
): T[] | null {
  const withBal = rows.filter((r) => r.balance !== null);
  const without = rows.filter((r) => r.balance === null);
  if (withBal.length === 0) return [...rows];
  const close = (x: number, y: number) => Math.abs(x - y) < 0.01;
  const starts =
    start !== null
      ? [start]
      : // with no balance the day before, the smallest start first: a first statement opens an account that was empty, or nearly
        [...new Set(withBal.map((r) => Math.round((r.balance! - r.amount) * 100) / 100))].sort(
          (x, y) => x - y,
        );
  let budget = 50_000;
  for (const s0 of starts) {
    const used = new Array<boolean>(withBal.length).fill(false);
    const path: T[] = [];
    const walk = (bal: number): boolean => {
      if (path.length === withBal.length) return true;
      if (--budget < 0) return false;
      const tried = new Set<string>();
      for (let i = 0; i < withBal.length; i++) {
        const r = withBal[i]!;
        if (used[i] || !close(bal + r.amount, r.balance!)) continue;
        // two lines alike (same amount and balance) lead to the same place: one is enough to try
        const key = `${r.amount}|${r.balance}`;
        if (tried.has(key)) continue;
        tried.add(key);
        used[i] = true;
        path.push(r);
        if (walk(r.balance!)) return true;
        path.pop();
        used[i] = false;
      }
      return false;
    };
    if (walk(s0)) return [...path, ...without];
    if (budget < 0) break;
  }
  return null;
}

/** Oldest first; within a day, the bank's own order from the running balance (dayChain), else line by line as far as it follows. */
export function chainOrder<
  T extends { id: string; date: string; amount: number; balance: number | null },
>(rows: T[]): (T & { seq: number })[] {
  const byDay = new Map<string, T[]>();
  for (const r of rows) byDay.set(r.date, [...(byDay.get(r.date) ?? []), r]);
  const out: T[] = [];
  let bal: number | null = null;
  for (const day of [...byDay.keys()].sort()) {
    const left = [...byDay.get(day)!].sort((a, b) => a.id.localeCompare(b.id));
    const whole: T[] | null = dayChain(left, bal) ?? (bal !== null ? dayChain(left, null) : null);
    if (whole) {
      out.push(...whole);
      const last: T | undefined = [...whole].reverse().find((r) => r.balance !== null);
      if (last) bal = last.balance;
      continue;
    }
    while (left.length) {
      // the line that follows from the balance so far; else the one no other line of the day follows from (the day's first)
      let i: number =
        bal === null
          ? -1
          : left.findIndex(
              (r) => r.balance !== null && Math.abs(bal! + r.amount - r.balance) < 0.01,
            );
      if (i < 0)
        i = left.findIndex(
          (r) =>
            r.balance === null ||
            !left.some(
              (o) =>
                o !== r && o.balance !== null && Math.abs(o.balance + r.amount - r.balance!) < 0.01,
            ),
        );
      if (i < 0) i = 0;
      const r: T | undefined = left.splice(i, 1)[0];
      out.push(r!);
      if (r!.balance !== null) bal = r!.balance;
    }
  }
  return out.map((r, seq) => ({ ...r, seq }));
}

/** One statement line in full: what it is, why the rules say so, and its trail. */
export interface LineDetail {
  line: AccountLine & { assetId: string };
  reason: string;
  /** the account, deposit or fund on the other side, when known */
  counterpart: string | null;
  /** the person named on the other side */
  person: string | null;
  /** the statement file it came from */
  statement: { from: string; to: string; label: string | null } | null;
  /** the transfer from Singapore it is, when it is one */
  remittance: { receivedOn: string; amount: number } | null;
  /** its movement in the trail: what it brought in, or what it took out */
  hop: Hop | null;
  /** the line on the other side of the transfer, when both sides are statement lines */
  pair: (AccountLine & { assetId: string }) | null;
  /** for money out: the money that came into the account in the weeks before, which it was made of */
  before: Hop[];
}

export function lineDetail(t: MoneyTrailData, lineId: string): LineDetail | null {
  const l = t.lines.find((x) => x.id === lineId);
  if (!l) return null;
  const asLine = (x: StoredLine) => ({
    ...accountLines(t, x.asset_id).find((a) => a.id === x.id)!,
    assetId: x.asset_id,
  });
  const c = t.classified.get(l.id);
  const tr = t.trails.get(l.asset_id);
  const hop = (Number(l.amount) >= 0 ? tr?.hops : tr?.outs)?.find((h) => h.lineId === l.id) ?? null;
  const pairLine = hop?.pairLineId ? t.lines.find((x) => x.id === hop.pairLineId) : undefined;
  const st = t.statements.find((s) => s.id === l.statement_id);
  return {
    line: asLine(l),
    reason: c?.reason ?? '',
    counterpart: c?.counterpart ?? null,
    person: c?.person ?? null,
    statement: st ? { from: st.from_on, to: st.to_on, label: st.file_label } : null,
    remittance: c?.remittanceId ? (t.remitById.get(c.remittanceId) ?? null) : null,
    hop,
    pair: pairLine ? asLine(pairLine) : null,
    before:
      Number(l.amount) < 0
        ? (tr?.hops ?? []).filter((h) => h.date <= l.txn_on && h.lineId !== l.id).slice(0, 8)
        : [],
  };
}
