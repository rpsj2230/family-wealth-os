import { describe, expect, it } from 'vitest';
import {
  depositCreditFromJson,
  looksLikeDepositCredit,
  matchDepositCredit,
  parseDepositCredit,
  type DepositCredit,
  type KnownDeposit,
  type KnownSavings,
} from '../src/deposit-credit';
import { runInbox, type InboxIo, type InboxRow } from '../src/inbox-run';
import { bankForDomain, bankNamesMatch, senderDomain, type KnownAccount } from '../src/bank-email';

// sample wordings of a deposit paid back (numbers and names are made up)
const MATURED = `Dear Customer, Your YES BANK Term Deposit No. XXXXXXXXXX1234 has matured and the proceeds of INR 20,71,388.00 have been credited to your Account No. XXXXXXXX0037 on 01-NOV-2026. For queries call 1800 1200.`;
const CLOSED_WITH_BALANCE = `Your A/C XXXXXXX0037 has been credited with INR 20,71,388.00 on 01-11-2026 towards TD closure of TD no XXXX1234. Available balance INR 21,30,000.00.`;
const AMOUNT_FIRST = `INR 5,00,000.00 credited to a/c **0051 on 16-Nov-26 being maturity of Fixed Deposit 0278991234.`;

describe('looksLikeDepositCredit', () => {
  it('knows a deposit payout by its subject alone', () => {
    expect(looksLikeDepositCredit('Fwd: YBL-TD Credit Alert', '')).toBe(true);
    expect(looksLikeDepositCredit('FD closure proceeds', '')).toBe(true);
  });
  it('leaves balance alerts, openings and renewals alone', () => {
    expect(
      looksLikeDepositCredit('Account update', 'Available Balance on 28-OCT-26 is INR 1,234'),
    ).toBe(false);
    expect(
      looksLikeDepositCredit('FD booked', 'Your Fixed Deposit has been opened for INR 5,00,000'),
    ).toBe(false);
    expect(
      looksLikeDepositCredit('FD auto renewed', 'Your FD matured and was auto-renewed for 1 year'),
    ).toBe(false);
  });
});

describe('parseDepositCredit', () => {
  it('reads amount, day, deposit number and the account it went into', () => {
    expect(
      parseDepositCredit({
        bank: 'YES',
        subject: 'YBL-TD Credit Alert',
        text: MATURED,
        receivedOn: '2026-11-01',
      }),
    ).toEqual({
      bank: 'YES',
      depositLast4: '1234',
      accountLast4: '0037',
      amount: 2071388,
      on: '2026-11-01',
      source: 'rule',
      senderVerified: true,
    });
  });
  it('takes the credited amount, never the balance printed beside it', () => {
    const c = parseDepositCredit({
      bank: 'YES',
      subject: 'YBL-TD Credit Alert',
      text: CLOSED_WITH_BALANCE,
    });
    expect(c?.amount).toBe(2071388);
    expect(c?.depositLast4).toBe('1234');
    expect(c?.on).toBe('2026-11-01');
  });
  it('reads the amount-first wording', () => {
    const c = parseDepositCredit({ bank: 'HDFC', subject: 'Credit alert', text: AMOUNT_FIRST });
    expect(c).toMatchObject({
      amount: 500000,
      on: '2026-11-16',
      depositLast4: '1234',
      accountLast4: '0051',
    });
  });
  it('reads nothing from a sender that is not a bank', () => {
    expect(
      parseDepositCredit({ bank: null, subject: 'YBL-TD Credit Alert', text: MATURED }),
    ).toBeNull();
  });
  it('falls back to the day the e-mail came when no date is printed', () => {
    const c = parseDepositCredit({
      bank: 'YES',
      subject: 'YBL-TD Credit Alert',
      text: 'Maturity proceeds of INR 1,00,000.00 of your Term Deposit XXXX9876 are credited.',
      receivedOn: '2026-11-02',
    });
    expect(c).toMatchObject({ amount: 100000, on: '2026-11-02', depositLast4: '9876' });
  });
});

describe('depositCreditFromJson (the AI answer)', () => {
  const o = { bank: 'YES', senderVerified: true, today: '2026-11-02' };
  it('takes a valid answer', () => {
    expect(
      depositCreditFromJson(
        {
          depositCredit: {
            amount: '2071388',
            on: '2026-11-01',
            depositLast4: 'XX1234',
            accountLast4: null,
          },
        },
        o,
      ),
    ).toMatchObject({ amount: 2071388, depositLast4: '1234', source: 'ai' });
  });
  it('says "none" when the AI found none, and drops nonsense', () => {
    expect(depositCreditFromJson({ depositCredit: null }, o)).toBeNull();
    expect(depositCreditFromJson({ depositCredit: { amount: 5, on: '2027-01-01' } }, o)).toBeNull();
    expect(depositCreditFromJson({ readings: [] }, o)).toBeUndefined();
  });
});

const dep = (o: Partial<KnownDeposit>): KnownDeposit => ({
  assetId: 'fd1',
  institution: 'YES Bank',
  ownerId: 'rupash',
  status: 'active',
  principal: 1500000,
  maturityOn: '2026-11-01',
  maturityAmount: 2071000,
  refLast4: null,
  linkedLast4: '0037',
  ...o,
});
const sav: KnownSavings[] = [
  { assetId: 'nre37', institution: 'YES Bank', ownerId: 'rupash', last4: '0037', currency: 'INR' },
  { assetId: 'nre51', institution: 'YES Bank', ownerId: 'ragini', last4: '0051', currency: 'INR' },
];
const credit = (o: Partial<DepositCredit> = {}): DepositCredit => ({
  bank: 'YES',
  depositLast4: null,
  accountLast4: null,
  amount: 2071388,
  on: '2026-11-01',
  source: 'rule',
  senderVerified: true,
  ...o,
});

describe('matchDepositCredit', () => {
  it('matches by the deposit number', () => {
    const r = matchDepositCredit(
      credit({ depositLast4: '1234' }),
      [dep({ refLast4: '1234' }), dep({ assetId: 'fd2', refLast4: '5555' })],
      sav,
      'YES Bank',
    );
    expect(r).toEqual({
      status: 'matched',
      depositId: 'fd1',
      accountId: 'nre37',
      autoSettle: true,
      hold: null,
    });
  });
  it('matches by date and maturity amount when no number is on file, and places the money in the linked account', () => {
    const r = matchDepositCredit(
      credit({ depositLast4: '1234' }),
      [
        dep({}),
        dep({
          assetId: 'ragini',
          ownerId: 'ragini',
          maturityOn: '2026-11-16',
          maturityAmount: 1750000,
          linkedLast4: '0051',
        }),
      ],
      sav,
      'YES Bank',
    );
    expect(r).toMatchObject({
      status: 'matched',
      depositId: 'fd1',
      accountId: 'nre37',
      autoSettle: true,
    });
  });
  it('never settles a deposit that is still running on paper for weeks (closed early waits for you)', () => {
    const r = matchDepositCredit(
      credit({ depositLast4: '1234', on: '2026-10-01' }),
      [dep({ refLast4: '1234' })],
      sav,
      'YES Bank',
    );
    expect(r).toMatchObject({ status: 'matched', autoSettle: false });
  });
  it('does not guess between two deposits that fit equally', () => {
    const r = matchDepositCredit(credit(), [dep({}), dep({ assetId: 'fd2' })], sav, 'YES Bank');
    expect(r.status).toBe('ambiguous');
  });
  it('finds none at another bank or for another amount', () => {
    expect(
      matchDepositCredit(credit(), [dep({ institution: 'HDFC Bank' })], sav, 'YES Bank').status,
    ).toBe('none');
    expect(matchDepositCredit(credit({ amount: 900000 }), [dep({})], sav, 'YES Bank').status).toBe(
      'none',
    );
  });
  it('ignores a deposit already marked matured', () => {
    expect(matchDepositCredit(credit(), [dep({ status: 'matured' })], sav, 'YES Bank').status).toBe(
      'none',
    );
  });
});

describe('runInbox: a deposit payout e-mail settles the deposit', () => {
  const accounts: KnownAccount[] = [
    {
      assetId: 'nre37',
      institution: 'YES Bank',
      last4: '0037',
      currency: 'INR',
      type: 'bank_account',
      ownerId: 'rupash',
    },
  ];
  const setup = (deposits: KnownDeposit[], result: 'settled' | 'already' = 'settled') => {
    const rows: InboxRow[] = [];
    const settled: unknown[] = [];
    const lines: unknown[] = [];
    const io: InboxIo = {
      accounts: async () => accounts,
      latestObservation: async () => ({ amount: 100, asOf: '2026-10-28', source: 'email' }),
      alreadySeen: async () => false,
      record: async (r) => void rows.push(r),
      apply: async () => undefined,
      pdfText: async () => '',
      deposits: async () => deposits,
      settleDeposit: async (s) => {
        settled.push(s);
        return result;
      },
      addAlertLine: async (l) => void lines.push(l),
    };
    return { io, rows, settled, lines };
  };
  const mail = {
    messageId: 'td1',
    from: 'YES BANK <alerts@yes.bank.in>',
    subject: 'YBL-TD Credit Alert',
    text: MATURED,
    receivedOn: '2026-11-01',
    attachments: [],
  };

  it('marks the deposit matured, places the money and adds the line to the account', async () => {
    const t = setup([dep({ refLast4: '1234' })]);
    const rep = await runInbox([mail], t.io, { today: '2026-11-02', ai: null });
    expect(rep.applied).toBe(1);
    expect(t.settled).toEqual([
      expect.objectContaining({
        depositId: 'fd1',
        accountId: 'nre37',
        on: '2026-11-01',
        amount: 2071388,
      }),
    ]);
    expect(t.lines).toEqual([
      expect.objectContaining({ assetId: 'nre37', amount: 2071388, balance: null }),
    ]);
    expect(t.rows[0]).toMatchObject({ outcome: 'applied', assetId: 'fd1' });
    expect(t.rows[0]!.reason).toMatch(/marked matured/);
  });

  it('says so when it was already settled, without a second line', async () => {
    const t = setup([dep({ refLast4: '1234' })], 'already');
    await runInbox([mail], t.io, { today: '2026-11-02', ai: null });
    expect(t.lines).toEqual([]);
    expect(t.rows[0]!.reason).toMatch(/already marked matured/);
  });

  it('asks you when two deposits fit', async () => {
    const t = setup([dep({}), dep({ assetId: 'fd2' })]);
    const rep = await runInbox(
      [{ ...mail, text: MATURED.replace('XXXXXXXXXX1234', 'XXXXXXXXXX9999') }],
      t.io,
      {
        today: '2026-11-02',
        ai: null,
      },
    );
    expect(rep.needsReview).toBe(1);
    expect(t.settled).toEqual([]);
    expect(t.rows[0]!.reason).toMatch(/2 deposits fit/);
  });

  it('still records the balance of an alert that also carries one, with the payout noted', async () => {
    const t = setup([dep({ refLast4: '1234' })]);
    const applied: unknown[] = [];
    t.io.apply = async (a) => void applied.push(a);
    const withBalance = `Dear Customer, your A/C. No. XX0037 on 01-NOV-2026 was credited with INR 20,71,388.00 towards Term Deposit No. XXXX1234 maturity. Available Balance on 01-NOV-26 is INR 21,30,000.00`;
    await runInbox([{ ...mail, text: withBalance }], t.io, { today: '2026-11-02', ai: null });
    expect(t.settled).toHaveLength(1);
    expect(applied).toHaveLength(1);
    expect(t.rows[0]).toMatchObject({ outcome: 'applied', assetId: 'nre37' });
    expect(t.rows[0]!.reason).toMatch(/deposit paid back/);
  });
});

// ------------------------------------------------------------------------------------------------
// Every bank, not one: the wordings banks use for a deposit paid back (amounts, numbers and dates made up)
// ------------------------------------------------------------------------------------------------
const BANKS: {
  from: string;
  institution: string;
  subject: string;
  text: string;
  want: Partial<DepositCredit>;
}[] = [
  {
    from: 'HDFC Bank <alerts@hdfcbank.bank.in>',
    institution: 'HDFC Bank',
    subject: 'Your Fixed Deposit has matured',
    text: 'Dear Customer, Your Fixed Deposit no. XXXXXXXX4321 has matured. The maturity proceeds of Rs. 5,12,345.00 have been credited to your account ending 0037 on 02-11-2026.',
    want: { amount: 512345, on: '2026-11-02', depositLast4: '4321', accountLast4: '0037' },
  },
  {
    from: 'ICICI Bank <credit_cards@icicibank.com>',
    institution: 'ICICI Bank',
    subject: 'FD Maturity Intimation',
    text: 'Your FD 001234564321 has matured on 02-Nov-2026. An amount of Rs 5,12,345.00 has been credited to your Account XX0037.',
    want: { amount: 512345, on: '2026-11-02', depositLast4: '4321', accountLast4: '0037' },
  },
  {
    from: 'SBI <donotreply.sbiatm@sbi.co.in>',
    institution: 'State Bank of India',
    subject: 'TDR closure',
    text: 'Your TDR A/c No. XXXXXXX4321 has been closed and Rs.5,12,345.00 credited to your SB A/c XXXXXX0037 on 02Nov26.',
    want: { amount: 512345, on: '2026-11-02', depositLast4: '4321', accountLast4: '0037' },
  },
  {
    from: 'Axis Bank Alerts <alerts@axisbank.com>',
    institution: 'Axis Bank',
    subject: 'Credit alert',
    text: 'INR 5,12,345.00 credited to A/c no. XX0037 on 02-11-2026 at 09:12:45 IST. Info- FD CLOSURE 912004321. Avl Bal INR 6,00,000.00',
    want: { amount: 512345, on: '2026-11-02', depositLast4: '4321', accountLast4: '0037' },
  },
  {
    from: 'Kotak Mahindra Bank <bankalerts@kotak.bank.in>',
    institution: 'Kotak Mahindra Bank',
    subject: 'Deposit matured',
    text: 'Rs.5,12,345.00 is credited to your Kotak Bank NRE Savings a/c XX0037 on 02-Nov-2026 towards maturity of FD XXXX4321.',
    want: { amount: 512345, on: '2026-11-02', depositLast4: '4321', accountLast4: '0037' },
  },
  {
    from: 'IDFC FIRST Bank <noreply@idfcfirst.bank.in>',
    institution: 'IDFC FIRST Bank',
    subject: 'Account credited',
    text: 'Your A/C XXXXXXX0037 has been credited with INR 5,12,345.00 on 02-11-2026 towards FD maturity proceeds of FD XXXX4321. New balance is INR 6,00,000.00.',
    want: { amount: 512345, on: '2026-11-02', depositLast4: '4321' },
  },
  {
    // a bank in no list: any sender under .bank.in is a bank (RBI reserves the domain for banks)
    from: 'Federal Bank <alerts@federalbank.bank.in>',
    institution: 'Federal Bank',
    subject: 'Term Deposit closed',
    text: 'Dear Customer, your Term Deposit A/c 1234564321 is closed on maturity. Rs 5,12,345.00 credited to your NRE SB A/c XX0037 on 02/11/2026.',
    want: { amount: 512345, on: '2026-11-02', depositLast4: '4321', accountLast4: '0037' },
  },
  {
    from: 'Bank of Baroda <alerts@bankofbaroda.bank.in>',
    institution: 'Bank of Baroda',
    subject: 'Deposit repaid',
    text: 'Amount of INR 5,12,345.00 repaid against your Fixed Deposit No. XXXX4321 and credited into your account XXXX0037 on 02-11-2026.',
    want: { amount: 512345, on: '2026-11-02', depositLast4: '4321', accountLast4: '0037' },
  },
];

describe('every bank: a deposit paid back is read and settled whoever sends it', () => {
  for (const b of BANKS)
    it(`${b.institution}: "${b.subject}"`, async () => {
      const rows: InboxRow[] = [];
      const settled: { depositId: string; accountId: string | null; amount: number }[] = [];
      const io: InboxIo = {
        accounts: async () => [
          {
            assetId: 'sav',
            institution: b.institution,
            last4: '0037',
            currency: 'INR',
            type: 'bank_account',
            ownerId: 'r',
          },
        ],
        latestObservation: async () => ({ amount: 1, asOf: '2026-11-03', source: 'email' }),
        alreadySeen: async () => false,
        record: async (r) => void rows.push(r),
        apply: async () => undefined,
        pdfText: async () => '',
        deposits: async () => [
          dep({
            institution: b.institution,
            ownerId: 'r',
            principal: 400000,
            maturityOn: '2026-11-02',
            maturityAmount: 512000,
            linkedLast4: '0037',
          }),
        ],
        settleDeposit: async (s) => {
          settled.push(s);
          return 'settled';
        },
      };
      await runInbox(
        [
          {
            messageId: 'x',
            from: b.from,
            subject: b.subject,
            text: b.text,
            receivedOn: '2026-11-02',
            attachments: [],
          },
        ],
        io,
        { today: '2026-11-03', ai: null },
      );
      expect(settled).toEqual([
        expect.objectContaining({ depositId: 'fd1', accountId: 'sav', amount: 512345 }),
      ]);
      expect(rows.at(-1)!.reason).toMatch(/deposit paid back/);
    });

  it('reads the details the same way for each', () => {
    for (const b of BANKS) {
      const bank = bankForDomain(senderDomain(b.from));
      expect(bank, b.from).not.toBeNull();
      const c = parseDepositCredit({
        bank,
        subject: b.subject,
        text: b.text,
        receivedOn: '2026-11-02',
      });
      expect(c, b.institution).toMatchObject(b.want);
    }
  });
});

describe('bankForDomain and bankNamesMatch', () => {
  it('takes any .bank.in sender as a bank, and nothing else', () => {
    expect(bankForDomain('alerts.federalbank.bank.in')).toBe('FEDERALBANK');
    expect(bankForDomain('bankofbaroda.bank.in')).toBe('BANKOFBARODA');
    expect(bankForDomain('federalbank.bank.in.evil.com')).toBeNull();
    expect(bankForDomain('mybank-in.com')).toBeNull();
  });
  it('agrees on one bank however it is written, and keeps different banks apart', () => {
    expect(bankNamesMatch('FEDERALBANK', 'Federal Bank')).toBe(true);
    expect(bankNamesMatch('BANKOFBARODA', 'Bank of Baroda')).toBe(true);
    expect(bankNamesMatch('SBI', 'State Bank of India')).toBe(true);
    expect(bankNamesMatch('KOTAK', 'Kotak Mahindra Bank')).toBe(true);
    expect(bankNamesMatch('IDFC', 'IDFC FIRST Bank')).toBe(true);
    expect(bankNamesMatch('Bank of India', 'Central Bank of India')).toBe(false);
    expect(bankNamesMatch('Indian Bank', 'Indian Overseas Bank')).toBe(false);
    expect(bankNamesMatch('AU', 'AU Small Finance Bank')).toBe(true);
  });
});
