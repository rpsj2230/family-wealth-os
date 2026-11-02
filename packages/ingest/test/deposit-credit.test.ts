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
import type { KnownAccount } from '../src/bank-email';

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
