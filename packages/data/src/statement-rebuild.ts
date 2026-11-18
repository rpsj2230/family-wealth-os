import { positionInputFrom, type AppConfig, type PositionInput } from '@fwos/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadPortfolioData, type LoadedPortfolio } from './index';
import { savingsMovesOf } from './ledger';
import { loadSettings } from './settings';
import { loadOpenDeposits, paybacksFromLines, settleDepositPayout } from './deposit-settle';
import { loadNeeds, syncNeededTasks } from './needed-store';
import { syncBankFundSales, type BankSaleSync } from './fund-bank-sale';
import { placeRemittances, syncRemittanceMoves } from './remittance-store';
import { loadStatements, statementPicture, syncStatementMoves } from './statement-store';

/** An interest correction (from statements or the AIS): earnings the estimate missed, never part of what the estimate is made from. */
export const isInterestCorrection = (idemKey: string | null) =>
  !!idemKey && (/^stmt:[^:]+:int:/.test(idemKey) || /^ais:/.test(idemKey));

/**
 * The position the engine values everything from, built from what is loaded (the same one Explain movements uses). With
 * `forEstimate`, the interest corrections are left out of the accounts' movements, so an estimate never depends on the corrections
 * made from it.
 */
export function positionFor(
  loaded: LoadedPortfolio,
  config: AppConfig,
  forEstimate = false,
): PositionInput {
  const moves = forEstimate
    ? savingsMovesOf(
        loaded.engine.moves.filter((m) => !isInterestCorrection(m.idemKey)),
        new Set(loaded.assetRows.filter((a) => a.type === 'bank_account').map((a) => a.id)),
      )
    : loaded.engine.extras.moves;
  return positionInputFrom({
    assets: loaded.assetRows,
    observations: [...loaded.obsRows, ...loaded.sheetObs],
    fds: loaded.fdRows,
    config,
    today: loaded.today.toISOString().slice(0, 10),
    ...(moves ? { moves } : {}),
    ...(loaded.engine.extras.rates ? { rates: loaded.engine.extras.rates } : {}),
    ...(loaded.engine.extras.placements ? { placements: loaded.engine.extras.placements } : {}),
    // the bank's own balances, except for the estimate the statements' interest is compared with (it is the rate's, not the bank's)
    ...(!forEstimate && loaded.bank ? { bank: loaded.bank } : {}),
  });
}

/**
 * Sorts every statement line again and makes the movements that come from statements match: after a statement is imported or
 * deleted, a line is answered, or a rule in Settings changed.
 */
export async function rebuildStatementMoves(
  supabase: SupabaseClient,
  householdId: string,
): Promise<{
  added: number;
  removed: number;
  toAnswer: number;
  needed: { added: number; closed: number; open: number };
  /** deposits the lines show were paid back, now marked matured */
  settled: number;
  /** fund sales seen in the bank: recorded as estimates, set aside by a statement, asked about */
  fundSales: BankSaleSync;
}> {
  let loaded = await loadPortfolioData(supabase, { householdId });
  const { config } = await loadSettings(supabase, householdId);
  const stored = await loadStatements(supabase, householdId);
  let picture = statementPicture(stored, loaded, config, positionFor(loaded, config, true));
  // a fund sale the bank shows before the fund statement: recorded as an estimate (or set aside once a statement covers it); the
  // figures are read again when anything changed, so the movements below already pair the credit with its fund
  const fundSales = await syncBankFundSales(supabase, householdId, {
    loaded,
    config,
    stored,
    classified: picture.classified,
  }).catch((e: Error): BankSaleSync => ({
    recorded: 0,
    bought: 0,
    setAside: 0,
    undone: 0,
    asked: 0,
    changed: false,
    errors: [e.message],
  }));
  if (fundSales.changed) {
    loaded = await loadPortfolioData(supabase, { householdId });
    picture = statementPicture(stored, loaded, config, positionFor(loaded, config, true));
  }
  const r = await syncStatementMoves(supabase, householdId, picture.moves);
  // a deposit the bank lines show was paid back is settled: marked matured, its money placed in the account it went into
  const settled = await settleFromLines(supabase, householdId, picture.classified, stored.lines);
  // the transfers from Singapore the statements show, and the movements that follow from where they went
  await placeRemittances(
    supabase,
    householdId,
    picture.classified,
    new Map(
      stored.lines.map((l) => [
        l.id,
        { assetId: l.asset_id, date: l.txn_on, amount: l.amount, narration: l.narration },
      ]),
    ),
  );
  await syncRemittanceMoves(supabase, householdId);
  const toAnswer = picture.classified.filter(
    (c) => c.cls === 'ask_in' || c.cls === 'ask_out',
  ).length;
  // what is still needed from you follows what the statements now show
  const needs = await loadNeeds(supabase, householdId, {
    loaded,
    config,
    stored,
    toAnswer,
    classified: picture.classified,
  });
  const tasks = await syncNeededTasks(supabase, householdId, needs);
  return { ...r, toAnswer, needed: tasks, settled, fundSales };
}

/** The deposits the lines show were paid back (paybacksFromLines), settled; returns how many were. */
async function settleFromLines(
  supabase: SupabaseClient,
  householdId: string,
  classified: { id: string; cls: string; counterpart: string | null }[],
  lines: { id: string; asset_id: string; txn_on: string; amount: number }[],
): Promise<number> {
  if (!classified.some((c) => c.cls === 'fd_proceeds' && c.counterpart)) return 0;
  const open = await loadOpenDeposits(supabase, householdId);
  if (open.length === 0) return 0;
  const today = new Date().toISOString().slice(0, 10);
  let n = 0;
  for (const p of paybacksFromLines(classified, lines, open, today)) {
    const amt = `₹${p.amount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
    const done = await settleDepositPayout(supabase, householdId, {
      ...p,
      source: 'statement',
      note: `Paid back ${amt} on ${p.on}, from the bank's statement line`,
    });
    if (done === 'settled') n++;
  }
  return n;
}
