import { describe, expect, it } from 'vitest';
import { alertMovement, isPayeeConfirmation } from '../src/alert-line';
import { BUILT_IN_TEMPLATES, readWithTemplate, templateProblems } from '../src/alert-template';
import { movementAlertAccount, parseBankEmail, type KnownAccount } from '../src/bank-email';
import { runInbox, type InboxIo, type InboxMessage, type InboxRow } from '../src/inbox-run';

// IndusInd's own alerts, as the household received them (other people's names and long references replaced)
const IMPS_DEBIT = `Dear Customer,

Your account XXXXXXX5400 debited with Rs. 428 on 23-05-26 and account XXXXXXX1065/SOMEONE PRA will be credited.(IMPS Ref no. 000000000000). Call 18602677777 to report issue - IndusInd Bank`;
const SHORT_CREDIT = `Dear Customer,

Your IndusInd Account 16XXXXX5400 has been credited for INR 800000 towards R/IDFBR00000000000000000000/IDFB0010201/Mrs SOMEONE SI. Call 18602677777 to report issue-IndusInd Bank`;
const SHORT_DEBIT = `Dear Customer,

Your IndusInd Account 16XXXXX5400 has been debited for INR 558 towards N/INDBN00000000000/YESB/SOMEONE J. Call 18602677777 to report issue-IndusInd Bank`;
const NEFT_DONE = `Dear Customer,

Your NEFT Transaction with ref. number INDBN00000000000 for Rs 558 has been credited to the beneficiary. Call 18602677777 to report issue-IndusInd Bank`;
const LONG_CREDIT = `Dear Customer,

Thank you for banking with us.

Your IndusInd Bank Account No. 16XXXXXX5400 has been Credited for INR 800,000.00 towards R/IDFBR00000000000000000000/IDFB0010201/Mrs SOMEONE SI.

The balance available in your Account is INR 810,558.44.

For any further assistance or guidance, please contact your Relationship Manager. Alternatively, call our Phone Banking centre at 18602677777 or write to us at reachus@indusind.com.

Warm regards,
Team IndusInd Bank`;
const LONG_DEBIT = `Dear Customer,

Thank you for banking with us.

Your IndusInd Bank Account No. 16XXXXXX5400 has been Debited for INR 400,000.00 towards Transfer/Debit for FD A/c 300000001234.

The balance available in your Account is INR 10,558.44.

Warm regards,
Team IndusInd Bank`;

const FROM = 'IndusInd Bank <transactionalert@indusind.bank.in>';
const accounts: KnownAccount[] = [
  {
    assetId: 'indus',
    institution: 'IndusInd Bank',
    last4: '5400',
    currency: 'INR',
    type: 'bank_account',
  },
];

describe('IndusInd alerts', () => {
  it('the balance format is built in, needs no date and reads both e-mails with the balance', () => {
    const t = BUILT_IN_TEMPLATES.find((x) => x.id === 'indusind-balance')!;
    expect(templateProblems(t)).toEqual([]);
    expect(readWithTemplate(t.template, t.sample)).toMatchObject({
      account: '5400',
      balance: 810_558.44,
      date: null,
    });
    const credit = parseBankEmail({
      from: FROM,
      subject: 'Transaction alert',
      text: LONG_CREDIT,
      receivedOn: '2026-11-05',
    });
    expect(credit).toMatchObject({
      kind: 'balance',
      reading: { last4: '5400', amount: 810_558.44, asOf: '2026-11-05', senderVerified: true },
    });
    const debit = parseBankEmail({
      from: FROM,
      subject: 's',
      text: LONG_DEBIT,
      receivedOn: '2026-11-06',
    });
    expect(debit).toMatchObject({
      kind: 'balance',
      reading: { amount: 10_558.44, asOf: '2026-11-06' },
    });
    expect(alertMovement(LONG_DEBIT)).toMatchObject({ amount: -400_000 });
  });

  it('the short alerts are read as a movement on the right account, with the other side', () => {
    expect(alertMovement(IMPS_DEBIT)).toEqual({ amount: -428, words: 'to SOMEONE PRA a/c 1065' });
    expect(
      movementAlertAccount({
        from: FROM,
        subject: 's',
        text: IMPS_DEBIT,
        receivedOn: '2026-05-23',
      }),
    ).toMatchObject({ last4: '5400', asOf: '2026-05-23' });
    expect(alertMovement(SHORT_CREDIT)).toMatchObject({ amount: 800_000 });
    expect(alertMovement(SHORT_CREDIT)!.words).toMatch(/SOMEONE SI$/);
    expect(
      movementAlertAccount({
        from: FROM,
        subject: 's',
        text: SHORT_CREDIT,
        receivedOn: '2026-11-05',
      }),
    ).toMatchObject({ last4: '5400', asOf: '2026-11-05' });
    expect(alertMovement(SHORT_DEBIT)).toMatchObject({ amount: -558 });
    expect(alertMovement(SHORT_DEBIT)!.words).not.toMatch(/report issue/i);
  });

  it('the NEFT note that the payee has the money is not a movement on your account', () => {
    expect(isPayeeConfirmation(NEFT_DONE)).toBe(true);
    expect(isPayeeConfirmation(SHORT_CREDIT)).toBe(false);
  });

  it('through the inbox: lines and the balance applied, the payee note ignored, nothing left to review', async () => {
    const rows: InboxRow[] = [];
    const lines: { amount: number; balance: number | null; date: string }[] = [];
    const applied: number[] = [];
    const io: InboxIo = {
      accounts: async () => accounts,
      latestObservation: async () => ({ amount: 10_558.44, asOf: '2026-10-01', source: 'email' }),
      alreadySeen: async () => false,
      record: async (r) => {
        rows.push(r);
      },
      apply: async (a) => {
        applied.push(a.reading.amount);
      },
      pdfText: async () => '',
      addAlertLine: async (l) => {
        lines.push({ amount: l.amount, balance: l.balance, date: l.date });
      },
    };
    const msg = (id: string, text: string, at: string): InboxMessage => ({
      messageId: id,
      from: FROM,
      subject: 'Transaction alert',
      text,
      receivedOn: at.slice(0, 10),
      receivedAt: at,
      attachments: [],
    });
    const r = await runInbox(
      [
        msg('1', IMPS_DEBIT, '2026-11-05T03:00:00Z'),
        msg('2', SHORT_CREDIT, '2026-11-05T04:00:00Z'),
        msg('3', LONG_CREDIT, '2026-11-05T04:02:00Z'),
        msg('4', SHORT_DEBIT, '2026-11-05T05:00:00Z'),
        msg('5', NEFT_DONE, '2026-11-05T05:30:00Z'),
      ],
      io,
      { today: '2026-11-05', ai: null },
    );
    expect(r).toMatchObject({ needsReview: 0, errors: 0 });
    expect(rows.find((x) => x.messageId === '5')).toMatchObject({ outcome: 'ignored' });
    expect(applied).toEqual([810_558.44]);
    expect(lines).toEqual([
      { amount: -428, balance: null, date: '2026-05-23' },
      { amount: 800_000, balance: null, date: '2026-11-05' },
      { amount: 800_000, balance: 810_558.44, date: '2026-11-05' },
      { amount: -558, balance: null, date: '2026-11-05' },
    ]);
  });
});

// AU Small Finance Bank: the debit and credit alerts carry the balance and its day
const AU_DEBIT = `Debit Alert
Dear SOMEONE,
Account ending with XXXXXXXXXX7787 debited for Rs. 2,00,000.00, transaction info IBR IMPS Transfer . Clear balance in account is Rs. 96.76 as on 20-JUN-2025, 16:04.

NOTE: Please contact the nearest branch or call 1800 313 313 for queries or SMS BLOCK 7787 to 8506914141 if not done by you.

Yours truly,
AU Small Finance Bank Ltd.`;
const AU_INTEREST = `Credit to the account
Dear SOMEONE,
Account ending with XXXXXXXXXX7787 is credited with Rs. 1.00, transaction info 01032026000041 Interest Credit. Clear balance in account is Rs. 196.52 as on 01-MAR-2026, 00:00.

Yours truly,
AU Small Finance Bank Ltd.`;
const AU_CREDIT = `Credit to the account
Dear SOMEONE,
Account ending with XXXXXXXXXX7787 is credited with Rs. 95.76, transaction info 67604102902700240 BRANCH IFT. Clear balance in account is Rs. 195.52 as on 03-FEB-2026, 16:40.

Yours truly,
AU Small Finance Bank Ltd.`;

describe('AU Small Finance Bank alerts', () => {
  const AU = 'AU Small Finance Bank <customercare@aubank.in>';
  it('reads the account, the balance and its day from the debit and the credit alerts', () => {
    const read = (text: string) =>
      parseBankEmail({ from: AU, subject: 'Alert', text, receivedOn: '2026-11-05' });
    expect(read(AU_DEBIT)).toMatchObject({
      kind: 'balance',
      reading: { last4: '7787', amount: 96.76, asOf: '2025-06-20', senderVerified: true },
    });
    expect(read(AU_INTEREST)).toMatchObject({
      reading: { last4: '7787', amount: 196.52, asOf: '2026-03-01' },
    });
    expect(read(AU_CREDIT)).toMatchObject({
      reading: { last4: '7787', amount: 195.52, asOf: '2026-02-03' },
    });
  });
  it('and the movement with what it was', () => {
    expect(alertMovement(AU_DEBIT)).toEqual({ amount: -200_000, words: 'IBR IMPS Transfer' });
    expect(alertMovement(AU_INTEREST)).toMatchObject({ amount: 1 });
    expect(alertMovement(AU_INTEREST)!.words).toMatch(/Interest Credit$/);
    expect(alertMovement(AU_CREDIT)).toMatchObject({ amount: 95.76 });
    expect(alertMovement(AU_CREDIT)!.words).toMatch(/BRANCH IFT$/);
  });
});
