/**
 * Bank alert formats as templates you can read and change (Settings > Bank alert formats). A template is the bank's own sentence with
 * the parts that change put in braces:
 *
 *   An amount of INR {amount} has been credited to your A/C. No. {account} on {date}{skip}Available Balance on {date} is INR {balance}
 *
 *   {account}  the account's number, masked or not ("XX1234", "****1234", "16XXXXX5400"): its last four digits are kept
 *   {deposit}  a deposit's own number, the same way
 *   {amount}   the money moved (paid back, for a payout)
 *   {balance}  the balance after it
 *   {date}     the day, in any of the ways banks print it ("01-NOV-2026", "01/11/2026", "NOV 01, 2026", "01Nov26"), a time after it allowed;
 *              a balance format without it takes the day the e-mail arrived (IndusInd's balance e-mail prints no date)
 *   {skip}     any words in between (up to about 400 characters)
 *
 * Everything else is matched as written, ignoring capitals, spacing and small punctuation (". : , ; # -"), so "A/C. No." also matches
 * "A/C No:". The first {date} is the one used. Pure: nothing here touches the network or the database.
 */
import { parseAmount, parseBankDate } from './bank-email';

export type TemplateKind = 'balance' | 'payout';

export interface AlertTemplate {
  /** a built-in's own id ("yes-balance"); for one of yours, the row's id */
  id: string;
  /** the bank it is for: a key (YES, HDFC) or a name ("Federal Bank"); only that bank's own e-mails are read with it */
  bank: string;
  kind: TemplateKind;
  name: string;
  template: string;
  /** an e-mail in this format, to test the template against */
  sample: string;
  enabled: boolean;
  /** shipped with the app; when you change one, your copy takes its place (and can be put back) */
  builtIn: boolean;
  /** the built-in this one takes the place of, for a changed built-in */
  replaces?: string | null;
  /** a built-in made from no real e-mail yet: worth checking against one */
  unverified?: boolean;
  /** read from any sender (trusted only from the bank's own address); kept for HDFC's balance alert, which always was */
  anySender?: boolean;
}

export interface TemplateFields {
  account: string | null;
  deposit: string | null;
  amount: number | null;
  balance: number | null;
  date: string | null;
}

export const PLACEHOLDERS = ['account', 'deposit', 'amount', 'balance', 'date', 'skip'] as const;
type Placeholder = (typeof PLACEHOLDERS)[number];

// masked as "XX1234" or "****1234", with the first digits shown as "16XXXXX5400", or not masked at all
const NUMBER = String.raw`(?:\d{0,6}[Xx*]+\s*)?(\d{3,})`;
const MONEY = String.raw`(?:(?:INR|Rs\.?|₹)\s*){0,2}([\d,]+(?:\.\d{1,2})?)`;
const DATE = String.raw`(\d{1,2}[-/\s](?:[A-Za-z]{3,9}|\d{1,2})[-/\s]\d{2,4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}|\d{1,2}[A-Za-z]{3}\d{2,4})(?:[\s-]+(?:at\s+)?\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?)?`;
const PART: Record<Placeholder, string> = {
  account: NUMBER,
  deposit: NUMBER,
  amount: MONEY,
  balance: MONEY,
  date: DATE,
  skip: String.raw`[\s\S]{0,400}?`,
};

/**
 * What each kind must read: a balance needs the account and the balance (the day too, unless the e-mail itself is dated: without
 * {date} the day it arrived is used); a payout needs the amount and a number.
 */
export function templateProblems(t: Pick<AlertTemplate, 'kind' | 'template'>): string[] {
  const out: string[] = [];
  const found = [...t.template.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!.toLowerCase());
  for (const f of found)
    if (!(PLACEHOLDERS as readonly string[]).includes(f))
      out.push(`{${f}} is not a known part; use ${PLACEHOLDERS.map((p) => `{${p}}`).join(' ')}`);
  for (const p of ['account', 'deposit', 'amount', 'balance'] as const)
    if (found.filter((f) => f === p).length > 1) out.push(`{${p}} is used more than once`);
  const has = (p: Placeholder) => found.includes(p);
  if (t.kind === 'balance') {
    if (!has('account')) out.push('a balance format needs {account}');
    if (!has('balance')) out.push('a balance format needs {balance}');
  } else {
    if (!has('amount')) out.push('a payout format needs {amount}');
    if (!has('account') && !has('deposit'))
      out.push('a payout format needs {account} or {deposit}');
  }
  const words = t.template.replace(/\{\w+\}/g, '').replace(/[^A-Za-z]/g, '');
  if (words.length < 6) out.push('add some of the bank’s own words, so other e-mails do not match');
  return out;
}

/** The pattern a template stands for, with the order its parts are captured in; null when the template has problems. */
export function compileTemplate(template: string): { re: RegExp; parts: Placeholder[] } | null {
  const parts: Placeholder[] = [];
  let src = '';
  const pieces = template.split(/(\{\w+\})/);
  for (const piece of pieces) {
    const ph = /^\{(\w+)\}$/.exec(piece)?.[1]?.toLowerCase() as Placeholder | undefined;
    if (ph) {
      if (!(PLACEHOLDERS as readonly string[]).includes(ph)) return null;
      src += PART[ph];
      if (ph !== 'skip') parts.push(ph);
      continue;
    }
    // literal words: capitals, spacing and small punctuation do not matter
    src += piece
      .replace(/\s+/g, ' ')
      .split('')
      .map((ch) =>
        ch === ' '
          ? String.raw`\s*`
          : /[.:,;#-]/.test(ch)
            ? String.raw`[.:,;#-]?`
            : ch.replace(/[\\^$*+?()[\]{}|/]/g, '\\$&'),
      )
      .join('');
  }
  try {
    return { re: new RegExp(src, 'i'), parts };
  } catch {
    return null;
  }
}

/** What a template reads from an e-mail; null when the e-mail is not in that format. */
export function readWithTemplate(template: string, text: string): TemplateFields | null {
  const c = compileTemplate(template);
  if (!c) return null;
  const m = c.re.exec(text.replace(/\s+/g, ' '));
  if (!m) return null;
  const out: TemplateFields = {
    account: null,
    deposit: null,
    amount: null,
    balance: null,
    date: null,
  };
  c.parts.forEach((p, i) => {
    const v = m[i + 1];
    if (v === undefined) return;
    if (p === 'account' || p === 'deposit') out[p] = v.slice(-4);
    else if (p === 'amount' || p === 'balance') out[p] = parseAmount(v);
    else if (p === 'date' && out.date === null) out.date = parseBankDate(v.replace(/\s+/g, ' '));
  });
  return out;
}

/**
 * The templates in force: the built-ins, each replaced by your changed copy when you made one (switched off when you switched it off),
 * and your own added after them.
 */
export function effectiveTemplates(
  builtIns: AlertTemplate[],
  yours: AlertTemplate[],
): AlertTemplate[] {
  const over = new Map(yours.filter((y) => y.replaces).map((y) => [y.replaces!, y]));
  return [
    ...builtIns.map((b) => over.get(b.id) ?? b),
    ...yours.filter((y) => !y.replaces || !builtIns.some((b) => b.id === y.replaces)),
  ];
}

// ------------------------------------------------------------------------------------------------
// The formats the app ships with: the family's banks, from their own alerts (numbers masked)
// ------------------------------------------------------------------------------------------------
const B = (t: Omit<AlertTemplate, 'enabled' | 'builtIn'>): AlertTemplate => ({
  ...t,
  enabled: true,
  builtIn: true,
});

export const BUILT_IN_TEMPLATES: AlertTemplate[] = [
  B({
    id: 'hdfc-balance',
    bank: 'HDFC',
    kind: 'balance',
    name: 'HDFC balance alert',
    template:
      'Available balance in your account ending {account} is Rs. INR {balance} as on {date}',
    sample:
      'Dear Customer, Available balance in your account ending XX7240 is Rs. INR 10,711.96 as on 25-OCT-26.',
    anySender: true,
  }),
  B({
    id: 'yes-balance',
    bank: 'YES',
    kind: 'balance',
    name: 'YES Bank credit / debit alert',
    template: 'your A/C. No. {account}{skip}Available Balance on {date} is INR {balance}',
    sample: `Dear Customer,

An amount of INR 1,00,000.00 has been credited to your A/C. No. XX1111 on 28-OCT-2026 12:57:59 on account of RTGS:RATNR0000000000000001/From:SOMEONE.

Available Balance on 28-OCT-26 is INR 1,23,456.78 and Total available balance (including linked deposits and Limit) is INR 1,23,456.78.`,
  }),
  B({
    id: 'rbl-balance',
    bank: 'RBL',
    kind: 'balance',
    name: 'RBL credit / debit alert',
    template: 'a/c no. ending {account}{skip}on {date}{skip}available balance is INR {balance}',
    sample: `Greetings from RBL Bank!
This is to inform you that your a/c no. ending XX3333 has been debited for INR 556750.0 on 28-10-2026 at 12:57:37 through RTGS trf vide UTR No. RATNH00000000000.
Your available balance is INR 0.05.`,
  }),
  B({
    id: 'equitas-balance',
    bank: 'EQUITAS',
    kind: 'balance',
    name: 'Equitas balance alert',
    template: 'balance in A/c No {account}{skip}as of {date} is INR {balance}',
    sample: `Dear Customer,
The balance in A/c No XXXXXXXX4444 at M P NAGAR as of 06-OCT-2026 is INR 2,82,298.69. You may also login to Equitas Internet / Mobile banking to check for current balance.`,
  }),
  B({
    id: 'equitas-debit',
    bank: 'EQUITAS',
    kind: 'balance',
    name: 'Equitas debit alert',
    template:
      'debited from {skip}account # {account}{skip}on {date}{skip}available balance is INR {balance}',
    sample: `Greetings from Equitas Small Finance Bank!
Please note that an amount of INR 2,157.48 has been debited from account # XXXXXXXX5555 Ref  towards TAX Deducted on 30-SEP-2026. The available balance is INR 3,97,541.17.`,
  }),
  B({
    id: 'equitas-credit',
    bank: 'EQUITAS',
    kind: 'balance',
    name: 'Equitas credit alert',
    template:
      'credited to {skip}account # {account}{skip}on {date}{skip}available balance is INR {balance}',
    sample: `Greetings from Equitas Small Finance Bank!
Please note that an amount of INR 25,000.00 has been credited to account # XXXXXXXX5555 Ref  towards NEFT from SOMEONE on 12-OCT-2026. The available balance is INR 4,22,541.17.`,
  }),
  B({
    id: 'esaf-balance',
    bank: 'ESAF',
    kind: 'balance',
    name: 'ESAF credit / debit alert',
    template: 'account {account}{skip}Date & Time {date}{skip}Ledger Balance (INR) {balance}',
    sample: `Credit Alert
Dear SOMEONE,
An amount of INR 83061.71 credited to your ESAF Small Finance Bank account XXXXXXXX6666 towards the below transaction :
Description	Value
Amount (INR)	83061.71
Date & Time	SEP 08, 2026 01:36 PM
Reference ID	221002
Ledger Balance (INR)	171769.42`,
  }),
  B({
    id: 'idfc-balance',
    bank: 'IDFC',
    kind: 'balance',
    name: 'IDFC FIRST credit / debit alert',
    template: 'A/C {account} has been {skip}on {date}{skip}New balance is INR {balance}',
    sample: `Greetings from IDFC FIRST Bank.
Your A/C XXXXXXX8888 has been credited with INR 113,687.00 on 08-09-2026 17:03:06 vide NEFT payment reference 000000000000 received from SOMEONE.

New balance is INR 8,654,533.93.`,
  }),
  B({
    id: 'jana-balance',
    bank: 'JANA',
    kind: 'balance',
    name: 'Jana credit / debit alert',
    template: 'A/c no. {account}{skip}on {date}{skip}account balance is INR {balance}',
    sample: `Dear Customer,
Thank you for banking with us
Your Jana Bank A/c no. XX7777 is credited with INR 112.00 on 30-SEP-2026.
Info: CASA Credit Interest Capi

Your account balance is INR 112.00.`,
  }),

  B({
    id: 'indusind-balance',
    bank: 'INDUSIND',
    kind: 'balance',
    name: 'IndusInd credit / debit with balance',
    // the e-mail prints no date: the day it arrived is used
    template:
      'Account No. {account} has been {skip}The balance available in your Account is INR {balance}',
    sample: `Dear Customer,

Thank you for banking with us.

Your IndusInd Bank Account No. 16XXXXXX5400 has been Credited for INR 800,000.00 towards R/IDFBR00000000000000000000/IDFB0010201/SOMEONE.

The balance available in your Account is INR 810,558.44.

For any further assistance or guidance, please contact your Relationship Manager.`,
  }),

  B({
    id: 'au-balance',
    bank: 'AU',
    kind: 'balance',
    name: 'AU Small Finance credit / debit alert',
    template:
      'Account ending with {account}{skip}Clear balance in account is Rs. {balance} as on {date}',
    sample: `Debit Alert
Dear SOMEONE,
Account ending with XXXXXXXXXX7787 debited for Rs. 2,00,000.00, transaction info IBR IMPS Transfer . Clear balance in account is Rs. 96.76 as on 20-JUN-2025, 16:04.

NOTE: Please contact the nearest branch or call 1800 313 313 for queries if not done by you.

Yours truly,
AU Small Finance Bank Ltd.`,
  }),

  // payouts: a deposit paid back. The ones marked unverified were written from the bank's credit-alert format, not a real payout
  // e-mail: paste one into the sample and correct the template if it does not read
  B({
    id: 'yes-payout',
    bank: 'YES',
    kind: 'payout',
    name: 'YES Bank deposit paid back (YBL-TD Credit Alert)',
    template:
      'An amount of INR {amount} has been credited to your A/C. No. {account} on {date}{skip}Term Deposit No. {deposit}',
    sample: `Dear Customer,

An amount of INR 20,71,388.00 has been credited to your A/C. No. XX0037 on 01-NOV-2026 09:12:10 on account of maturity of Term Deposit No. XXXXXX1234.`,
    unverified: true,
  }),
  B({
    id: 'rbl-payout',
    bank: 'RBL',
    kind: 'payout',
    name: 'RBL deposit paid back',
    template: 'a/c no. ending {account} has been credited for INR {amount} on {date}{skip}FD',
    sample: `Greetings from RBL Bank!
This is to inform you that your a/c no. ending XX0037 has been credited for INR 2071388.0 on 01-11-2026 at 09:12:37 through FD CLOSURE PROCEEDS.
Your available balance is INR 2130000.05.`,
    unverified: true,
  }),
  B({
    id: 'equitas-payout',
    bank: 'EQUITAS',
    kind: 'payout',
    name: 'Equitas deposit paid back',
    template:
      'an amount of INR {amount} has been credited to account # {account}{skip}FD Closure FD{deposit}{skip}on {date}',
    sample: `Greetings from Equitas Small Finance Bank!
Please note that an amount of INR 20,71,388.00 has been credited to account # XXXXXXXX0037 Ref  towards FD Closure FD300000001234    /1 SOMEONE on 01-NOV-2026. The available balance is INR 21,30,000.35.`,
    unverified: true,
  }),
  B({
    id: 'jana-payout',
    bank: 'JANA',
    kind: 'payout',
    name: 'Jana deposit paid back',
    template: 'A/c no. {account} is credited with INR {amount} on {date}{skip}TD CLOSURE {deposit}',
    sample: `Dear Customer,
Your Jana Bank A/c no. XX0037 is credited with INR 20,71,388.00 on 01-NOV-2026.
Info: TD CLOSURE 1234

Your account balance is INR 21,30,000.00.`,
    unverified: true,
  }),
  B({
    id: 'idfc-payout',
    bank: 'IDFC',
    kind: 'payout',
    name: 'IDFC FIRST deposit paid back',
    template:
      'A/C {account} has been credited with INR {amount} on {date}{skip}FD Closure proceeds of FD {deposit}',
    sample: `Greetings from IDFC FIRST Bank.
Your A/C XXXXXXX0037 has been credited with INR 2,071,388.00 on 01-11-2026 09:03:06 vide FD Closure proceeds of FD 10001234.

New balance is INR 2,130,000.93.`,
    unverified: true,
  }),
];
