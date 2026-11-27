/* eslint-disable no-console */
/**
 * Read-only: what the fund-sales-seen-in-the-bank step would do now (core fund-bank-sale.ts), exactly as the mailbox and daily jobs
 * run it, without doing it. Lists, by date only, each bank credit for a fund sale that no fund statement has yet and whether it would be
 * recorded (one fund fits: every unit, or part) or asked about (several or none fit, with how many), and the estimates on file that a
 * statement now covers or whose bank line is gone. Never an amount, a narration, a fund or a person. Writes nothing.
 */
import { bankSalesToSetAside } from '@fwos/core';
import { loadBankSaleState, loadPortfolioData, loadSettings, loadStatements } from '@fwos/data';
import { connectDb, householdId } from './shared';

const db = connectDb();

async function main() {
  const hh = await householdId(db);
  const [loaded, { config }, stored] = await Promise.all([
    loadPortfolioData(db, { householdId: hh }),
    loadSettings(db, hh),
    loadStatements(db, hh),
  ]);
  console.log(
    `Settings: recorded when no older than ${config.funds.bankSaleDays} days; every unit sold at ${Math.round(config.funds.bankSaleFullShare * 100)}% of the value or more; sale day ${config.liquidity.mfSettlementDays} working days before the credit.`,
  );
  const state = await loadBankSaleState(db, hh, { loaded, config, stored });
  if (!state) {
    console.log(
      'The database has no place for an estimated sale yet (the migration has not run), or there are no funds.',
    );
    return;
  }
  const p = state.plan;
  console.log(`Funds: ${state.funds.length}. Bank lines read: ${stored.lines.length}.`);
  console.log(
    `Passed over: ${
      Object.entries(p.passed)
        .map(([k, n]) => `${n} ${k}`)
        .join(', ') || 'none'
    }.`,
  );
  console.log(`Would record: ${p.record.length}.`);
  for (const r of p.record)
    console.log(
      ` - sale day ${r.date}: ${r.all ? 'every unit' : 'part of the units'} of the one fund that fits`,
    );
  console.log(`Would ask (Needs you): ${p.ask.length}.`);
  for (const q of p.ask)
    console.log(
      ` - credit ${q.date}: ${q.candidates.length === 0 ? 'no fund of the holder fits' : `${q.candidates.length} funds fit`}`,
    );
  const settle = bankSalesToSetAside({
    funds: state.funds.map((f) => ({ assetId: f.assetId, coveredTo: f.coveredTo })),
    lines: state.lines.map((l) => ({
      assetId: l.asset_id,
      date: l.txn_on,
      source: l.source,
      sourceRef: l.source_ref,
    })),
    bankLineIds: new Set(stored.lines.map((l) => l.id)),
  });
  const live = state.lines.filter((l) => l.source === 'bank').length;
  console.log(
    `Estimated lines on file: ${live}. Would set aside (a statement covers them): ${settle.filter((x) => !x.undo).length}. Would undo (bank line gone): ${settle.filter((x) => x.undo).length}.`,
  );
}

main().catch((e) => {
  console.error('Fund sale check failed:', (e as Error).message);
  process.exit(1);
});
