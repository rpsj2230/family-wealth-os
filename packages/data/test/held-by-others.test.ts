import { describe, expect, it } from 'vitest';
import { readStatementGrid, fromAccountOpening } from '@fwos/ingest';
import { saveBankStatement } from '../src/statement-save';
import { heldByOthersIds, loadLineAmounts, loadStatements } from '../src/statement-store';
import { fakeDb } from './fake-db';

// Invented figures: an account in someone else's name, downloaded from the day it was opened (no balances printed).
const download = fromAccountOpening(
  readStatementGrid([
    ['Date', 'Narration', 'Withdrawal', 'Deposit'],
    ['05/12/2021', 'OPENING DEPOSIT', '', '1,000.00'],
    ['10/01/2022', 'NEFT FROM BROKER', '', '50,000.00'],
    ['31/01/2022', 'UPI SHOP', '49,500.00', ''],
    ['28/02/2024', 'IMPS FROM FAMILY', '', '2,000.00'],
    ['31/10/2026', 'UPI', '400.00', ''],
  ]),
);

const seed = () =>
  fakeDb({
    assets: [
      { id: 'held', household_id: 'hh', type: 'third_party_held' },
      { id: 'own', household_id: 'hh', type: 'bank_account' },
    ],
    observations: [
      // the family's share on record in the past, and a later figure from the sheet
      {
        id: 'o-old',
        asset_id: 'held',
        kind: 'balance',
        as_of: '2023-03-31',
        amount: 20_000,
        superseded_by: null,
      },
      {
        id: 'o-sheet',
        asset_id: 'held',
        kind: 'balance',
        as_of: '2026-11-01',
        amount: 27_748,
        superseded_by: null,
      },
      // a figure typed on the day of the last line
      {
        id: 'o-day',
        asset_id: 'held',
        kind: 'balance',
        as_of: '2026-10-31',
        amount: 25_000,
        superseded_by: null,
      },
    ],
  });

describe("an account held in someone else's name", () => {
  it('the download sums from nothing to the balance today', () => {
    expect(download.closing).toBe(3100);
    expect(download.lines.map((l) => l.balance)).toEqual([1000, 51000, 1500, 3500, 3100]);
  });

  it('saving with the closing balance only: every line kept, one balance recorded, the history on record untouched', async () => {
    const f = seed();
    const saved = await saveBankStatement(f.db, 'hh', 'held', download, 'download.csv', {
      balances: 'closing',
    });
    expect(saved.lines).toBe(5);
    expect(saved.balances).toBe(1);
    const obs = f.rows('observations');
    const added = obs.find((o) => o.source === 'statement')!;
    expect(added).toMatchObject({ as_of: '2026-10-31', amount: 3100 });
    // the past share stays; the later sheet figure gives way to the download
    expect(obs.find((o) => o.id === 'o-old')!.superseded_by).toBeNull();
    expect(obs.find((o) => o.id === 'o-sheet')!.superseded_by).toBe(added.id);
    expect(obs.find((o) => o.id === 'o-day')!.superseded_by).toBe(added.id);
    // no month-end balance from the holder's own money
    expect(obs.filter((o) => o.source === 'statement')).toHaveLength(1);
  });

  it('the month-end default still records each month and replaces what differs inside the period', async () => {
    const f = seed();
    const saved = await saveBankStatement(f.db, 'hh', 'held', download, 'download.csv');
    expect(saved.balances).toBeGreaterThan(1);
    expect(f.rows('observations').find((o) => o.id === 'o-old')!.superseded_by).not.toBeNull();
  });

  it("its lines and statement are left out of everything that counts the family's money", async () => {
    const f = seed();
    await saveBankStatement(f.db, 'hh', 'held', download, 'download.csv', { balances: 'closing' });
    f.rows('statement_lines').push({
      id: 'mine',
      household_id: 'hh',
      asset_id: 'own',
      txn_on: '2026-10-01',
      amount: -2000,
      balance: 5000,
      narration: 'IMPS TO HOLDER',
      answer: null,
    });
    expect([...(await heldByOthersIds(f.db, 'hh'))]).toEqual(['held']);
    const stored = await loadStatements(f.db, 'hh');
    expect(stored.lines.map((l) => l.asset_id)).toEqual(['own']);
    expect(stored.statements.filter((s) => s.asset_id === 'held')).toHaveLength(0);
    const amounts = await loadLineAmounts(f.db, '2021-01-01');
    expect(amounts.map((a) => a.assetId)).toEqual(['own']);
  });
});
