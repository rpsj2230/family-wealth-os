import { accountLast4 } from '../src/bank-statement';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  firstNamed,
  last4FromFileName,
  maskedAccountTail,
  orderForSender,
  bankFitsSender,
  openBankStatement,
  namesPerson,
  pickStatementAccount,
  senderBankWord,
  type StatementAccount,
} from '../src/bank-statement-mail';
import type { BankStatement } from '../src/bank-statement';

// Every name, number and password is invented.
const stmt = (last4: string | null): BankStatement => ({
  lines: [],
  last4,
  from: '2026-09-01',
  to: '2026-09-30',
  opening: 0,
  closing: 0,
  layout: 'debit-credit',
  breaks: 0,
  warnings: [],
});
const wrong = Object.assign(new Error('Incorrect Password'), { name: 'PasswordException' });

describe('opening an e-mailed bank statement', () => {
  it('needs no password when the file has none', async () => {
    const r = await openBankStatement(new Uint8Array(), [], async () => stmt('1234'));
    expect(r).toMatchObject({ ok: true, ownerId: null });
  });
  it('tries each saved password and says whose opened it', async () => {
    const read = async (_b: Uint8Array, p?: string) => {
      if (p !== 'SECOND') throw wrong;
      return stmt('1234');
    };
    const r = await openBankStatement(
      new Uint8Array(),
      [
        { ownerId: 'a', passwords: ['FIRST'], panLast4: null },
        { ownerId: 'b', passwords: ['OTHER', 'SECOND'], panLast4: null },
      ],
      read,
    );
    expect(r).toMatchObject({ ok: true, ownerId: 'b' });
  });
  it('fails without naming any password when none fits', async () => {
    const r = await openBankStatement(
      new Uint8Array(),
      [{ ownerId: 'a', passwords: ['SECRET1'], panLast4: null }],
      async () => {
        throw wrong;
      },
    );
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain('SECRET1');
  });
});

describe('the account an e-mailed statement belongs to', () => {
  const acc = (id: string, ownerId: string, last4: string, bank: string): StatementAccount => ({
    id,
    ownerId,
    last4,
    bank,
    currency: 'INR',
  });
  const accounts = [
    acc('h1', 'r', '1234', 'HDFC Bank'),
    acc('y1', 'g', '1234', 'Yes Bank'),
    acc('y2', 'r', '5678', 'Yes Bank'),
    acc('a1', 'r', '9999', 'AU Small Finance Bank'),
    acc('i1', 'r', '9999', 'IDFC First Bank'),
  ];
  it('reads the bank from the sender', () => {
    expect(senderBankWord('estatement@hdfcbank.net')).toBe('hdfcbank');
    expect(senderBankWord('x@mail.yesbank.in')).toBe('yesbank');
    expect(senderBankWord('RBL Bank <estatement@rbl.bank.in>')).toBe('rbl');
    expect(senderBankWord('x@idfcfirst.bank.in')).toBe('idfcfirst');
    expect(bankFitsSender('AU Small Finance Bank', 'aubank')).toBe(true);
    expect(bankFitsSender('IDFC First Bank', 'aubank')).toBe(false);
  });
  it('the last four digits, then the bank that sent it, then whose password opened it', () => {
    expect(pickStatementAccount(stmt('5678'), null, 'a@yesbank.in', accounts)).toMatchObject({
      ok: true,
      account: { id: 'y2' },
    });
    // sent by HDFC itself: the HDFC account ending 1234, whoever's password opened it
    expect(pickStatementAccount(stmt('1234'), 'g', 'a@hdfcbank.net', accounts)).toMatchObject({
      account: { id: 'h1' },
    });
    // forwarded from a family mailbox (no bank in the sender): whose password opened it decides
    expect(pickStatementAccount(stmt('1234'), 'g', 'me@example.test', accounts)).toMatchObject({
      account: { id: 'y1' },
    });
    expect(pickStatementAccount(stmt('9999'), 'r', 'a@aubank.in', accounts)).toMatchObject({
      account: { id: 'a1' },
    });
  });
  it('a statement with no account number is placed when the bank and the holder leave one account', () => {
    expect(pickStatementAccount(stmt(null), 'r', 'a@hdfcbank.net', accounts)).toMatchObject({
      ok: true,
      account: { id: 'h1' },
    });
  });
  it('saves nothing when the account is not certain', () => {
    // two people's accounts at the sender's bank, and nothing to say whose
    expect(pickStatementAccount(stmt(null), null, 'a@yesbank.in', accounts).ok).toBe(false);
    expect(pickStatementAccount(stmt('0000'), 'r', 'a@hdfcbank.net', accounts).ok).toBe(false);
    expect(pickStatementAccount(stmt('9999'), 'r', 'a@rblbank.com', accounts).ok).toBe(false);
  });
});

// Invented statements (test/fixtures): the same one plain and locked with the two encryptions banks use, password "SAMP1234".
const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`./fixtures/${name}.pdf`, import.meta.url)));

describe('a locked statement PDF, end to end', () => {
  const saved = [
    { ownerId: 'other', passwords: ['NOT-IT'], panLast4: null },
    { ownerId: 'r', passwords: ['ABCDE1234F', 'SAMP1234'], panLast4: null },
  ];
  for (const name of ['sample-bank-statement-aes', 'sample-bank-statement-rc4'])
    it(`${name}: opened with the saved password, every line read, and placed on its account`, async () => {
      expect((await openBankStatement(fixture(name), [])).ok).toBe(false);
      const r = await openBankStatement(fixture(name), saved);
      if (!r.ok) throw new Error(r.reason);
      expect(r.ownerId).toBe('r');
      expect(r.stmt).toMatchObject({
        last4: '5678',
        // the period printed on the statement (1 to 30 September), not its first line (3 September)
        from: '2026-09-01',
        to: '2026-09-30',
        opening: 100_000,
        closing: 137_912,
        breaks: 0,
      });
      expect(r.stmt.lines.map((l) => [l.date, l.credit - l.debit, l.balance])).toEqual([
        ['2026-09-03', -2_500, 97_500],
        ['2026-09-10', 50_000, 147_500],
        ['2026-09-15', -10_000, 137_500],
        ['2026-09-30', 412, 137_912],
      ]);
      const placed = pickStatementAccount(r.stmt, r.ownerId, 'estatement@samplebank.bank.in', [
        { id: 'mine', ownerId: 'r', last4: '5678', bank: 'Sample Bank', currency: 'INR' },
        { id: 'theirs', ownerId: 'other', last4: '5678', bank: 'Other Bank', currency: 'INR' },
      ]);
      expect(placed).toMatchObject({ ok: true, account: { id: 'mine' } });
    });
  it('the plain copy needs no password', async () => {
    const r = await openBankStatement(fixture('sample-bank-statement'), []);
    expect(r).toMatchObject({ ok: true, ownerId: null });
  });
});

describe('pickStatementAccount: the holder’s name, the mailbox and the bank tell accounts apart', () => {
  const accts = [
    {
      id: 'r1',
      ownerId: 'r',
      last4: '1454',
      bank: 'Jana Small Finance Bank',
      currency: 'INR',
      owner: 'Rustam',
    },
    {
      id: 'g1',
      ownerId: 'g',
      last4: '1454',
      bank: 'Equitas Small Finance Bank',
      currency: 'INR',
      owner: 'Rachna',
    },
    {
      id: 'g2',
      ownerId: 'g',
      last4: '1454',
      bank: 'Jana Small Finance Bank',
      currency: 'INR',
      owner: 'Rachna',
    },
    {
      id: 'g3',
      ownerId: 'g',
      last4: '1113',
      bank: 'ESAF Small Finance Bank',
      currency: 'INR',
      owner: 'Rachna',
    },
  ];
  it('the name printed in the heading picks the holder', () => {
    const r = pickStatementAccount(
      { last4: '1454', header: 'Statement of account\nMRS RACHNA SINGH\nNRO savings' },
      null,
      'estatement@janabank.com',
      accts,
    );
    expect(r).toMatchObject({ ok: true, account: { id: 'g2' } });
  });
  it('else the mailbox it was sent to', () => {
    const r = pickStatementAccount(
      { last4: '1454' },
      null,
      'statements@janabank.com',
      accts,
      'Rustam Singh <x@y.z>',
    );
    expect(r).toMatchObject({ ok: true, account: { id: 'r1' } });
  });
  it('a statement with no account number: the one account of that person at the sender’s bank', () => {
    const r = pickStatementAccount(
      { last4: null, header: 'RACHNA SINGH' },
      null,
      'estatement@esafbank.com',
      accts,
    );
    expect(r).toMatchObject({ ok: true, account: { id: 'g3' } });
  });
  it('names a person only by a whole word', () => {
    expect(namesPerson('MRS RACHNA SINGH', 'Rachna')).toBe(true);
    expect(namesPerson('RACHNAX', 'Rachna')).toBe(false);
  });
});

describe('orderForSender: the password saved for the sending bank is tried first', () => {
  const people = [
    {
      ownerId: 'asha',
      passwords: ['ABCDE1234F', 'abcde1234f', 'ASHA0101', 'cust99'],
      panLast4: '234F',
      banks: [
        { bank: 'HDFC Bank', password: 'ASHA0101' },
        { bank: 'Yes Bank', password: 'cust99' },
      ],
    },
    {
      ownerId: 'ravi',
      passwords: ['RAVI-PAN-X', 'ravi-pan-x', 'RAVI0202'],
      panLast4: '678K',
      banks: [{ bank: 'Yes Bank', password: 'RAVI0202' }],
    },
  ];

  it('mail from Yes Bank: the people with a Yes Bank password come first, that password first', () => {
    const out = orderForSender(people, 'estatement@yesbank.in');
    expect(out.map((c) => c.passwords[0])).toEqual(['cust99', 'RAVI0202']);
    // nothing is dropped
    expect(out[0]!.passwords.sort()).toEqual([...people[0]!.passwords].sort());
  });

  it('mail from HDFC Bank: only Asha has a password for it, so she comes first', () => {
    const out = orderForSender([...people].reverse(), 'alerts@hdfcbank.net');
    expect(out[0]!.ownerId).toBe('asha');
    expect(out[0]!.passwords[0]).toBe('ASHA0101');
    expect(out[1]!.passwords[0]).toBe('RAVI-PAN-X');
  });

  it('an unknown sender keeps the saved order', () => {
    expect(orderForSender(people, 'someone@example.org')).toEqual(people);
  });
});

describe('a statement that comes to one person’s mailbox is put on the holder’s account, by what the PDF shows', () => {
  const accts = [
    {
      id: 'r-hdfc',
      ownerId: 'r',
      last4: '4321',
      bank: 'HDFC Bank',
      currency: 'INR',
      owner: 'Rustam',
    },
    {
      id: 'v-idfc',
      ownerId: 'v',
      last4: '7788',
      bank: 'IDFC First Bank',
      currency: 'INR',
      owner: 'Virat',
    },
    {
      id: 'r-yes',
      ownerId: 'r',
      last4: '9999',
      bank: 'Yes Bank',
      currency: 'INR',
      owner: 'Rustam',
    },
  ];
  it('the holder is the family member named first (a minor before the guardian; a joint account’s first holder)', () => {
    expect(firstNamed('VIRAT SINGH U/G RUSTAM SINGH', ['Rustam', 'Virat'])).toBe('Virat');
    expect(firstNamed('RUSTAM SINGH & RACHNA SINGH', ['Rachna', 'Rustam'])).toBe('Rustam');
    expect(firstNamed('Statement of account', ['Rustam'])).toBeNull();
  });
  it('Virat’s statement that came to Rustam’s mailbox goes to Virat’s account, by its number and name', () => {
    const r = pickStatementAccount(
      { last4: '7788', header: 'IDFC FIRST Bank\nVIRAT SINGH U/G RUSTAM SINGH' },
      'r',
      'estatement@idfcfirstbank.com',
      accts,
      'rustam@example.test',
    );
    expect(r).toMatchObject({ ok: true, account: { id: 'v-idfc' } });
  });
  it('a statement in Virat’s name is never put on Rustam’s account, even when the last four digits match one of his', () => {
    const r = pickStatementAccount(
      { last4: '9999', header: 'Yes Bank\nVIRAT SINGH U/G RUSTAM SINGH' },
      'r',
      'estatements@yesbank.in',
      accts,
      'rustam@example.test',
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/in Virat's name.*Rustam's/);
  });
  it('a statement that names nobody is placed by its number alone', () => {
    const r = pickStatementAccount(
      { last4: '4321', header: 'HDFC Bank statement' },
      null,
      'alerts@hdfcbank.net',
      accts,
    );
    expect(r).toMatchObject({ ok: true, account: { id: 'r-hdfc' } });
  });
});

describe('the last four digits in a statement file’s name', () => {
  it('reads them where the bank masks the rest', () => {
    expect(last4FromFileName('Sep2026_432c5ade5e…6215f40a9bf80da_XX4256.pdf')).toBe('4256');
    expect(last4FromFileName('Statement of October 2026_xxxxx3193.pdf')).toBe('3193');
    expect(last4FromFileName('Statement_2026MTH09_XXXXX534_741.pdf')).toBeNull();
    expect(last4FromFileName('statement.pdf')).toBeNull();
  });
});

describe('an account on record without its number yet', () => {
  const accts = [
    { id: 'r-rbl', ownerId: 'r', last4: null, bank: 'RBL Bank', currency: 'INR', owner: 'Rustam' },
    { id: 'g-rbl', ownerId: 'g', last4: null, bank: 'RBL Bank', currency: 'INR', owner: 'Rachna' },
  ];
  it('takes the statement when it is at the sender’s bank and the holder’s, and learns its last four digits', () => {
    const r = pickStatementAccount(
      { last4: '3193', header: 'Statement of Account\nMR. RUSTAM PRANAV SINGH JADON' },
      null,
      'RBL Bank <estatement@rbl.bank.in>',
      accts,
    );
    expect(r).toMatchObject({ ok: true, account: { id: 'r-rbl' }, learnLast4: '3193' });
  });
  it('not when the statement names nobody, or the sender is not that bank', () => {
    expect(
      pickStatementAccount({ last4: '3193', header: 'Statement' }, null, 'x@rbl.bank.in', accts).ok,
    ).toBe(false);
    expect(
      pickStatementAccount(
        { last4: '3193', header: 'MR. RUSTAM SINGH' },
        null,
        'x@hdfcbank.net',
        accts,
      ).ok,
    ).toBe(false);
  });
});

describe('an account number printed masked, only its last three digits shown', () => {
  const text = [
    'STATEMENT OF CUSTOMER',
    '1XXXX256',
    '1XXXX256',
    '1XXXX256',
    'Summary for Customer ID - 12344256',
    'Account No Account Type Currency Balance',
    '15XXXXXXX258 Savings Account INR 12,345.67',
    'Card Number : XXXXXXXXXX3668',
    '15XXXXXXX901 TERM DEPOSIT - NRE INR 5,00,000.00',
    'Account Number Customer ID',
    '15XXXXXXX258 12344256',
  ].join('\n');
  it('reads the savings account’s tail, not a deposit’s', () => {
    expect(maskedAccountTail(text)).toBe('258');
    expect(maskedAccountTail('Statement of account')).toBeNull();
  });
  it('a three-digit tail finds the account whose last four end with it, at the sender’s bank', () => {
    const accts = [
      {
        id: 'a',
        ownerId: 'r',
        last4: '7258',
        bank: 'IndusInd Bank',
        currency: 'INR',
        owner: 'Rustam',
      },
      {
        id: 'b',
        ownerId: 'g',
        last4: '5400',
        bank: 'IndusInd Bank',
        currency: 'INR',
        owner: 'Rachna',
      },
    ];
    expect(
      pickStatementAccount(
        { last4: '258', header: 'x' },
        null,
        'Bank <estatement@indusind.com>',
        accts,
      ),
    ).toMatchObject({ ok: true, account: { id: 'a' } });
  });
});

describe('the account number: only a labelled one, and learned only from that, never onto a closed account', () => {
  it('reads "Acct Number" and passes over a MICR code after "Savings Account"', () => {
    expect(accountLast4(['Acct Number : XXXXXXXXXX3668'])).toBe('3668');
    expect(accountLast4(['NRE Savings Account 400025005 MICR'])).toBeNull();
    expect(accountLast4(['Account No : XXXXXXXX1234'])).toBe('1234');
    expect(accountLast4(['Savings Account -NRE - 409001235076'])).toBe('5076');
  });
  const accts = [
    {
      id: 'open',
      ownerId: 'r',
      last4: null,
      bank: 'AU Small Finance Bank',
      currency: 'INR',
      owner: 'Rustam',
    },
    {
      id: 'shut',
      ownerId: 'r',
      last4: null,
      bank: 'AU Small Finance Bank',
      currency: 'INR',
      owner: 'Rustam',
      closed: true,
    },
  ];
  it('a number from the file name or a masked one is never learned', () => {
    for (const from of ['file', 'masked'] as const)
      expect(
        pickStatementAccount(
          { last4: '3193', header: 'MR. RUSTAM SINGH', last4From: from },
          null,
          'x@aubank.in',
          accts,
        ).ok,
      ).toBe(false);
  });
  it('a labelled number is learned onto the open account only', () => {
    expect(
      pickStatementAccount(
        { last4: '7787', header: 'MR. RUSTAM SINGH' },
        null,
        'x@aubank.in',
        accts,
      ),
    ).toMatchObject({ ok: true, account: { id: 'open' }, learnLast4: '7787' });
  });
});

describe('a statement is never placed by digits that are not its account number', () => {
  it('a masked mobile number on an account line is passed over; the row under "Account No" is read', () => {
    const text = [
      'Balance Requirement : Rs 10,000 ( NRE / NRO Savings Account ), Mobile No for SMS : +91-XXXXXX1454',
      'Account No Account Type Product Currency Amount Balance',
      '15XXXXXXX258 SAVINGS NRE INR 0.00 10,000.00',
    ].join('\n');
    expect(maskedAccountTail(text)).toBe('258');
    expect(maskedAccountTail('Account update: call +91 XXXXXX1454')).toBeNull();
  });
  it('the same last four digits at another bank do not take a statement the sender’s bank sent', () => {
    const accts = [
      { id: 'jana', ownerId: 'r', last4: '1454', bank: 'Jana Small Finance Bank', currency: 'INR' },
      { id: 'ind', ownerId: 'r', last4: '7258', bank: 'IndusInd Bank', currency: 'INR' },
    ];
    expect(
      pickStatementAccount({ last4: '1454', last4From: 'masked' }, null, 'x@indusind.com', accts)
        .ok,
    ).toBe(false);
    expect(
      pickStatementAccount({ last4: '258', last4From: 'masked' }, null, 'x@indusind.com', accts),
    ).toMatchObject({ ok: true, account: { id: 'ind' } });
  });
});
