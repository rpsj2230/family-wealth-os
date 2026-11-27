import { describe, expect, it } from 'vitest';
import { readStatementGrid } from '@fwos/ingest';
import { saveBankStatement } from '../src/statement-save';
import { fakeDb } from './fake-db';

// Invented figures: a statement with balances, then a list copied from the bank's app (no balances) that repeats two of its lines
// and adds a newer one.
const statement = readStatementGrid([
  ['Date', 'Narration', 'Withdrawal', 'Deposit', 'Balance'],
  ['31/08/2026', 'MONTHLY INTEREST CREDIT', '', '450.00', '10,450.00'],
  ['30/09/2026', 'RTGS/IDFBR…5480/TO YES BANK', '2,000.00', '', '8,450.00'],
]);
const appList = readStatementGrid([
  ['Date', 'Narration', 'Amount'],
  ['31/08/2026', 'Others: Monthly Interest Credit', '450.00'],
  ['30/09/2026', 'Single Transfer: Self', '-2,000.00'],
  ['16/11/2026', 'Single Transfer: Self', '900.00'],
]);

describe('a list without balances saved after a statement', () => {
  it('leaves the statement lines (balance and words) as they were and adds only the new line', async () => {
    const f = fakeDb({ assets: [{ id: 'acct', household_id: 'hh', type: 'bank_account' }] });
    const db = f.db;
    await saveBankStatement(db as never, 'hh', 'acct', statement, 'statement.xlsx');
    const r = await saveBankStatement(db as never, 'hh', 'acct', appList, 'pasted');
    expect(r.lines).toBe(1);
    const lines = (f.tables.statement_lines ?? []) as {
      txn_on: string;
      balance: number | null;
      narration: string;
    }[];
    const byDay = Object.fromEntries(lines.map((l) => [l.txn_on, l]));
    expect(lines).toHaveLength(3);
    expect(byDay['2026-08-31']).toMatchObject({
      balance: 10450,
      narration: 'MONTHLY INTEREST CREDIT',
    });
    expect(byDay['2026-09-30']).toMatchObject({ balance: 8450 });
    expect(byDay['2026-11-16']).toMatchObject({ balance: null });
  });
});
