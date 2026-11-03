/**
 * The statement formats the app ships with: one per bank the family holds, written from each bank's own e-mailed statement (its
 * layout, every digit and every uncommon word masked). Shown on Settings > Statement passwords; a saved copy of yours takes the
 * place of one (replaces = its id), and "Put back" returns to it. A format that finds no line gives way to the standard rules, so a
 * bank that changes its layout never loses a statement. Pure.
 */
import type { StatementFormat } from './statement-format';

const B = (f: Omit<StatementFormat, 'enabled' | 'builtIn' | 'replaces'>): StatementFormat => ({
  ...f,
  enabled: true,
  builtIn: true,
  replaces: null,
});

export const BUILT_IN_STATEMENT_FORMATS: StatementFormat[] = [
  B({
    id: 'yes-savings',
    bank: 'Yes Bank',
    name: 'Yes Bank e-statement (savings)',
    identify: ['Statement Of Transactions In', 'Summary as on'],
    tableStart: 'Value Date Description Withdrawals Deposits',
    // each page ends at its help-line footer; the last at the period's totals; a table of the deposits follows the transactions
    tableEnd: '" on +, Opening Balance :, Term Deposits Details',
    skip: ['Date * No.'],
    accountStart: null,
    dateOrder: 'dmy',
    wrap: 'around',
    sample: '',
  }),
  B({
    id: 'equitas-savings',
    bank: 'Equitas Small Finance Bank',
    name: 'Equitas consolidated statement (every account of the customer)',
    identify: ['Small Finance Bank', 'account no.: #', 'Statement for the period from'],
    tableStart: 'Transaction Value Date Reference',
    // each page ends at its footer; an account's transactions end where the next account's summary starts
    tableEnd: 'PAGE * OF, Statement for Account No.',
    skip: [],
    // each account's part starts at its heading, "Statement for your account no.: 1234567890"
    accountStart: 'account no.: #',
    dateOrder: 'dmy',
    wrap: 'after',
    sample: '',
  }),
  B({
    id: 'au-savings',
    bank: 'AU Small Finance Bank',
    name: 'AU Small Finance Bank statement',
    identify: ['Account Details (', 'No. of Credit Transactions'],
    tableStart: 'Withdrawals (* Deposits (',
    // each page ends at its help line; the transactions end at the interest summary and the table of deposits
    tableEnd: '+## ###-, Interest * on * savings in, Term Deposits Details',
    skip: ['Date No.'],
    accountStart: null,
    dateOrder: 'dmy',
    wrap: 'around',
    sample: '',
  }),
  B({
    id: 'idfc-savings',
    bank: 'IDFC FIRST Bank',
    name: 'IDFC FIRST Bank e-statement (savings)',
    identify: ['FIRST BANK LIMITED', 'SAVINGS ACCOUNT DETAILS FOR'],
    tableStart: 'Value Date Transaction Details',
    tableEnd: 'FIRST BANK LIMITED',
    skip: [],
    accountStart: null,
    dateOrder: 'dmy',
    wrap: 'around',
    sample: '',
  }),
  B({
    id: 'rbl-savings',
    bank: 'RBL Bank',
    name: 'RBL Bank e-statement (savings)',
    identify: ['Statement Date:', 'Withdrawals (Dr) Deposits (Cr)'],
    tableStart: 'Withdrawals (Dr) Deposits (Cr)',
    tableEnd: 'Total',
    skip: [],
    accountStart: null,
    dateOrder: 'dmy',
    wrap: 'around',
    sample: '',
  }),
  B({
    id: 'indusind-savings',
    bank: 'IndusInd Bank',
    name: 'IndusInd Bank statement of customer',
    identify: ['STATEMENT OF CUSTOMER', 'Customer ID'],
    tableStart: 'Date Particulars Chq',
    tableEnd: 'This is a computer generated statement',
    skip: [],
    accountStart: null,
    dateOrder: 'dmy',
    wrap: 'after',
    sample: '',
  }),
  B({
    id: 'esaf-savings',
    bank: 'ESAF Small Finance Bank',
    name: 'ESAF Small Finance Bank statement',
    identify: ['Type of Account:', 'Customer Number', 'TRANSACTION DETAILS'],
    tableStart: 'DATE TRANSACTION DETAILS',
    tableEnd: 'Page:',
    // the contact line printed above each page number
    skip: [' | '],
    accountStart: null,
    dateOrder: 'dmy',
    wrap: 'after',
    sample: '',
  }),
  B({
    id: 'jana-savings',
    bank: 'Jana Small Finance Bank',
    name: 'Jana Small Finance Bank statement (every account of the customer)',
    identify: ['Jana Small Finance Bank', 'Txn Date Narration Reference'],
    tableStart: 'Txn Date Narration Reference',
    tableEnd: 'Closing Balance',
    skip: [],
    // each account's part starts at its own number, "Account Number : 1234567890123456"
    accountStart: 'Account Number : #',
    dateOrder: 'dmy',
    wrap: 'around',
    sample: '',
  }),
  B({
    id: 'hdfc-savings',
    bank: 'HDFC Bank',
    name: 'HDFC Bank e-statement (savings)',
    identify: ['Statement From :', 'Account Branch', 'Sweep in FD'],
    // the columns HDFC prints: Date, Narration, Chq./Ref.No., Value Dt, Withdrawal Amt., Deposit Amt., Closing Balance
    tableStart: 'Withdrawal Amt',
    tableEnd: 'STATEMENT SUMMARY, End of Statement',
    skip: [],
    accountStart: null,
    dateOrder: 'dmy',
    wrap: 'after',
    sample: '',
  }),
];

/** The formats in force: yours first (your own, not in place of a built-in one), then each built-in one or your copy of it. */
export function effectiveStatementFormats(
  builtIns: readonly StatementFormat[],
  yours: readonly StatementFormat[],
): StatementFormat[] {
  const over = new Map(yours.filter((y) => y.replaces).map((y) => [y.replaces!, y]));
  return [
    ...yours.filter((y) => !y.replaces || !builtIns.some((b) => b.id === y.replaces)),
    ...builtIns.map((b) => over.get(b.id) ?? b),
  ];
}
