import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_STATEMENT_FORMATS,
  applyFormat,
  effectiveStatementFormats,
  readStatementParts,
  readStatementText,
  readStatementWithFormats,
  type StatementFormat,
} from '../src';

const fmt = (id: string) => BUILT_IN_STATEMENT_FORMATS.find((f) => f.id === id)!;
const split = (t: string) => t.trim().split('\n');

// made-up statements in the layout each bank prints (no real names, numbers or amounts)
const YES = split(`
SAVINGS ACCOUNT STATEMENT FOR SEP 26
TEST HOLDER
Account Relationship Summary as on 30/09/2026
Account Number Account Type Currency Balance
000000000001234 Savings Account INR 500.00
000000000005678 Term Deposit INR 2,00,000.00
Statement Of Transactions In Savings Account No: 000000000001234 For The Period Of 01-Sep-2026 to 30-Sep-2026
Transaction Cheque
Value Date Description Withdrawals Deposits Running Balance
Date Instrument No.
01/09/2026 01/09/2026 B/F ... 10,000.00
NEFT IN FROM
08/09/2026 08/09/2026 ALPHA PAYER 0.00 5,000.00 15,000.00
REF111
TRANSFER TO
08/09/2026 08/09/2026 BETA PAYEE 2,000.00 0.00 13,000.00
REF222
SMS "HI" on +91 00000 00000 for help
Phone Banking 1800 0000
Page 1 of 2
Transaction Cheque
Value Date Description Withdrawals Deposits Running Balance
Date Instrument No.
Credit Interest Capitalised
01/10/2026 30/09/2026 0.00 100.00 13,100.00
Opening Balance : 10,000.00 Total Withdrawals : 2,000.00 Total Deposits: 5,100.00 Closing Balance : 13,100.00
TERM DEPOSITS DETAILS AS ON 30/09/2026
Deposit No : 000000000005678
01/11/2021 2,00,000.00 30,000.00 1,000.00 0.00 60 Months 01/11/2026 2,60,000.00
`);

const EQUITAS = split(`
TEST HOLDER
Equitas Small Finance Bank Limited
Statement for Account No. :000000001111
Account Summary for Statement period
PAGE 1 OF 3
Statement for your account no.: 000000001111 Account Type : Savings
Statement for the period from 01/09/2026 To 30/09/2026
Transaction Value Date Reference No Narration Debit Credit Balance
Date cheque no
OPENING BALANCE 1,000.00
08/09/2026 08/09/2026 NEFT IN 5,000.00 6,000.00
FROM ALPHA
14/09/2026 14/09/2026 TRANSFER TO 2,000.00 4,000.00
Statement for Account No. :000000002222
Account Summary for Statement period
PAGE 2 OF 3
Statement for your account no.: 000000002222 Account Type : Savings
Statement for the period from 01/09/2026 To 30/09/2026
Transaction Value Date Reference No Narration Debit Credit Balance
OPENING BALANCE 500.00
03/09/2026 03/09/2026 ACH DEBIT 100.00 400.00
01/10/2026 30/09/2026 CREDIT INTEREST 5.00 405.00
PAGE 3 OF 3
`);

const AU = split(`
TEST HOLDER Customer ID: 000
Statement Period: 01-09-2026 to 30-09-2026
Account Details (000000001234)
Opening Balance Total Deposits Total Withdrawals Closing Balance
as on 01-09-2026 a 10,000.00 a 10,000.00 as on 30-09-2026
\` 0.00 \` 0.00
No. of Credit Transactions No. of Debit Transactions
Date Narration Withdrawals (a) Deposits (a) Balance (a)
Date No.
RTGS
14-09-2026 14-09-2026 10,000.00 10,000.00
FROM ALPHA
Need help?
Call +91 000-0000000
Date Narration Withdrawals (a) Deposits (a) Balance (a)
14-09-2026 FD0001/1 BOOKED 14-09-2026 10,000.00 0.00
Term Deposits Details
14-Sep-2026 10,000.00 7.00% 36 Months 15-Sep-2029 12,000.00
`);

describe('built-in statement formats', () => {
  it('Yes Bank: the narration printed around its date line goes on it; a table of deposits is not read', () => {
    const s = readStatementWithFormats(YES, BUILT_IN_STATEMENT_FORMATS);
    expect(s.formatName).toBe(fmt('yes-savings').name);
    expect(s.lines.map((l) => [l.date, l.credit, l.debit])).toEqual([
      ['2026-09-08', 5000, 0],
      ['2026-09-08', 0, 2000],
      ['2026-10-01', 100, 0],
    ]);
    expect(s.lines[0]!.narration).toMatch(/NEFT IN FROM.*ALPHA PAYER.*REF111/);
    expect(s.lines[1]!.narration).toMatch(/TRANSFER TO.*BETA PAYEE.*REF222/);
    expect(s.lines[1]!.narration).not.toMatch(/HI|Phone/);
    expect(s.breaks).toBe(0);
    // the period's interest, credited on the 1st, still belongs to the period
    expect([s.from, s.to]).toEqual(['2026-09-01', '2026-10-01']);
  });

  it('the standard rules alone no longer read a table of deposits after the transactions', () => {
    const s = readStatementText(YES);
    expect(s.lines.some((l) => l.date === '2021-11-01')).toBe(false);
    expect(s.lines).toHaveLength(3);
  });

  it('Equitas: one PDF of two accounts is read as two statements, each with its own number', () => {
    const parts = readStatementParts(EQUITAS, BUILT_IN_STATEMENT_FORMATS);
    expect(parts.map((p) => p.last4)).toEqual(['1111', '2222']);
    expect(parts[0]!.lines.map((l) => [l.date, l.credit - l.debit])).toEqual([
      ['2026-09-08', 5000],
      ['2026-09-14', -2000],
    ]);
    expect(parts[1]!.lines.map((l) => [l.date, l.credit - l.debit])).toEqual([
      ['2026-09-03', -100],
      ['2026-10-01', 5],
    ]);
    expect(parts.every((p) => p.breaks === 0)).toBe(true);
    // the customer's heading goes with every part, so the holder is checked on each
    expect(parts[1]!.header).toContain('TEST HOLDER');
  });

  it('AU: the opening balance two lines below its heading; the deposit table and the help line are left out', () => {
    const s = readStatementWithFormats(AU, BUILT_IN_STATEMENT_FORMATS);
    expect(s.formatName).toBe(fmt('au-savings').name);
    expect(s.opening).toBe(0);
    expect(s.lines.map((l) => [l.credit - l.debit, l.balance])).toEqual([
      [10000, 10000],
      [-10000, 0],
    ]);
    expect(s.warnings).toEqual([]);
  });

  it('phrases take # for a digit and * for any text', () => {
    const f: StatementFormat = {
      ...fmt('rbl-savings'),
      tableStart: 'Head * Balance',
      tableEnd: 'Page # of',
      skip: [],
      wrap: 'after',
    };
    const out = applyFormat(
      split(`Head Date Narration Balance
01/09/2026 A 10.00 10.00
Page 1 of 2
02/09/2026 B 5.00 15.00`),
      f,
    );
    // the heading is kept above the table; the page after "Page 1 of 2" prints no heading, so the table ends there
    expect(out).toEqual(['Head Date Narration Balance', '01/09/2026 A 10.00 10.00']);
  });

  it('your copy of a built-in format takes its place; your own formats come first', () => {
    const mine = {
      ...fmt('yes-savings'),
      id: 'x',
      builtIn: false,
      replaces: 'yes-savings',
      name: 'Mine',
    };
    const other = { ...fmt('rbl-savings'), id: 'y', builtIn: false, replaces: null, name: 'Other' };
    const all = effectiveStatementFormats(BUILT_IN_STATEMENT_FORMATS, [mine, other]);
    expect(all[0]!.name).toBe('Other');
    expect(all.filter((f) => f.name === 'Mine')).toHaveLength(1);
    expect(all.some((f) => f.id === 'yes-savings')).toBe(false);
    expect(all).toHaveLength(BUILT_IN_STATEMENT_FORMATS.length + 1);
  });
});

// a made-up Jana statement of two accounts, as the bank prints it (narration around the date line)
const JANA = split(`
TEST HOLDER
Statement Period : 01/09/2026 to 30/09/2026
the Jana Small Finance Bank Ltd. within 30 days from date of statement.
Account Number : 0000000000005714 Branch Code : 0000-TEST
Account Summary from 01/09/2026 to 30/09/2026
Opening Balance Deposit Amount Withdrawals Closing Balance
Statement
Txn Date Narration Reference Deposits Withdrawal Balance
01/09/2026 Opening Balance 0.00 0.00 50.00
Int Paid To
06/09/2026 0001/1 - DEPOSIT CLOSED 10,000.00 0.00 10,050.00
Maturity - 06-Sep-2026
IMPS OUT to NRE
08/09/2026 0002 SELF 0.00 10,000.00 50.00
Closing Balance 0.00 0.00 50.00
Account Number : 0000000000001454 Branch Code : 0000-TEST
Account Summary from 01/09/2026 to 30/09/2026
Statement
Txn Date Narration Reference Deposits Withdrawal Balance
01/09/2026 Opening Balance 0.00 0.00 20.00
30/09/2026 Credit Interest 1.00 0.00 21.00
Closing Balance 0.00 0.00 21.00
`);

describe('Jana: one PDF of several accounts', () => {
  it('is split by each account’s number, the narration around its date line put on it', () => {
    const parts = readStatementParts(JANA, BUILT_IN_STATEMENT_FORMATS);
    expect(parts.map((p) => [p.last4, p.formatName])).toEqual([
      ['5714', fmt('jana-savings').name],
      ['1454', fmt('jana-savings').name],
    ]);
    expect(parts[0]!.lines.map((l) => [l.date, l.credit - l.debit])).toEqual([
      ['2026-09-06', 10000],
      ['2026-09-08', -10000],
    ]);
    expect(parts[0]!.lines[0]!.narration).toMatch(/Int Paid To.*DEPOSIT CLOSED.*Maturity/);
    expect(parts[0]!.lines[1]!.narration).toMatch(/IMPS OUT to NRE/);
    expect(parts[1]!.lines.map((l) => [l.date, l.credit - l.debit])).toEqual([['2026-09-30', 1]]);
    expect(parts.every((p) => p.breaks === 0)).toBe(true);
  });
});
