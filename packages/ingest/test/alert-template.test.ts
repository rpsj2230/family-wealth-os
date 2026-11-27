import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_TEMPLATES,
  compileTemplate,
  effectiveTemplates,
  readWithTemplate,
  templateProblems,
  type AlertTemplate,
} from '../src/alert-template';
import { parseBankEmail } from '../src/bank-email';
import { parseDepositCredit } from '../src/deposit-credit';

describe('every built-in format reads its own sample', () => {
  for (const t of BUILT_IN_TEMPLATES)
    it(`${t.id}`, () => {
      expect(templateProblems(t)).toEqual([]);
      const f = readWithTemplate(t.template, t.sample);
      expect(f, t.name).not.toBeNull();
      if (t.kind === 'balance') {
        expect(f!.account).toMatch(/^\d{4}$/);
        expect(f!.balance).toBeGreaterThan(0);
        // a format without {date} takes the day the e-mail arrived (IndusInd prints none)
        if (/\{date\}/.test(t.template)) expect(f!.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        else expect(f!.date).toBeNull();
      } else {
        expect(f!.amount).toBeGreaterThan(0);
        expect(f!.account ?? f!.deposit).toMatch(/^\d{4}$/);
      }
    });

  it('ids are unique', () => {
    expect(new Set(BUILT_IN_TEMPLATES.map((t) => t.id)).size).toBe(BUILT_IN_TEMPLATES.length);
  });
});

describe('readWithTemplate', () => {
  const T =
    'An amount of INR {amount} has been credited to your A/C. No. {account} on {date}{skip}Term Deposit No. {deposit}';
  it('reads each part, keeping the last four digits of numbers', () => {
    expect(
      readWithTemplate(
        T,
        'An amount of INR 20,71,388.00 has been credited to your A/C. No. XX0037 on 01-NOV-2026 09:12:10 on account of maturity of Term Deposit No. XXXXXX1234.',
      ),
    ).toEqual({
      account: '0037',
      deposit: '1234',
      amount: 2071388,
      balance: null,
      date: '2026-11-01',
    });
  });
  it('ignores capitals, spacing and small punctuation', () => {
    expect(
      readWithTemplate(
        T,
        'AN AMOUNT OF INR 5,00,000 has been   credited to your A/C No: XX0037 on 01/11/2026, maturity of term deposit no XXXX9876',
      ),
    ).toMatchObject({ account: '0037', deposit: '9876', amount: 500000, date: '2026-11-01' });
  });
  it('reads the ways banks print a day', () => {
    for (const [d, want] of [
      ['01-NOV-2026', '2026-11-01'],
      ['01-11-2026 at 09:12:37', '2026-11-01'],
      ['NOV 01, 2026 09:36 AM', '2026-11-01'],
      ['01Nov26', '2026-11-01'],
    ] as const)
      expect(
        readWithTemplate(
          'Credited on {date} to A/c {account} INR {amount}',
          `Credited on ${d} to A/c XX0037 INR 100.00`,
        )?.date,
        d,
      ).toBe(want);
  });
  it('is null for an e-mail in another format', () => {
    expect(readWithTemplate(T, 'Your OTP is 123456. Do not share it.')).toBeNull();
  });
  it('a broken template reads nothing rather than failing', () => {
    expect(compileTemplate('INR {amont} credited')).toBeNull();
    expect(readWithTemplate('INR {amont} credited', 'INR 5 credited')).toBeNull();
  });
});

describe('templateProblems', () => {
  it('names what is missing for each kind, and unknown parts', () => {
    expect(templateProblems({ kind: 'balance', template: 'balance is {balance}' })).toEqual(
      expect.arrayContaining(['a balance format needs {account}']),
    );
    expect(templateProblems({ kind: 'payout', template: 'credited to A/c {account}' })).toContain(
      'a payout format needs {amount}',
    );
    expect(
      templateProblems({ kind: 'payout', template: 'INR {amont} to A/c {account}' })[0],
    ).toMatch(/\{amont\} is not a known part/);
    expect(templateProblems({ kind: 'payout', template: '{amount} {account}' })).toContain(
      'add some of the bank’s own words, so other e-mails do not match',
    );
  });
});

describe('your changes take the place of the built-ins', () => {
  const yesBalance = BUILT_IN_TEMPLATES.find((t) => t.id === 'yes-balance')!;
  const mine = (o: Partial<AlertTemplate>): AlertTemplate => ({
    ...yesBalance,
    id: 'row-1',
    builtIn: false,
    replaces: 'yes-balance',
    ...o,
  });

  it('a changed built-in replaces it in place; one you add comes after', () => {
    const added = mine({ id: 'row-2', replaces: null, bank: 'Federal Bank', name: 'Federal' });
    const eff = effectiveTemplates(BUILT_IN_TEMPLATES, [
      mine({ template: 'changed {account} on {date} INR {balance}' }),
      added,
    ]);
    expect(eff).toHaveLength(BUILT_IN_TEMPLATES.length + 1);
    expect(eff.find((t) => t.replaces === 'yes-balance')!.template).toBe(
      'changed {account} on {date} INR {balance}',
    );
    expect(eff.at(-1)!.id).toBe('row-2');
  });

  it('a switched-off built-in no longer reads', () => {
    const text = yesBalance.sample;
    const from = '<alerts@yes.bank.in>';
    expect(parseBankEmail({ from, subject: 'x', text }).kind).toBe('balance');
    const off = effectiveTemplates(BUILT_IN_TEMPLATES, [mine({ enabled: false })]);
    expect(parseBankEmail({ from, subject: 'x', text }, off).kind).toBe('unknown');
  });

  it('a changed format reads the e-mail the old one could not', () => {
    const newFormat =
      'Dear Customer, Your YES BANK account XX1111 balance as at 02/11/2026 stands at INR 9,999.00';
    const from = '<alerts@yes.bank.in>';
    expect(parseBankEmail({ from, subject: 'x', text: newFormat }).kind).toBe('unknown');
    const changed = effectiveTemplates(BUILT_IN_TEMPLATES, [
      mine({ template: 'YES BANK account {account} balance as at {date} stands at INR {balance}' }),
    ]);
    expect(parseBankEmail({ from, subject: 'x', text: newFormat }, changed)).toMatchObject({
      kind: 'balance',
      reading: { last4: '1111', amount: 9999, asOf: '2026-11-02', templateId: 'row-1' },
    });
  });

  it('a payout format you add for any bank reads its payout, even with no deposit words', () => {
    const t: AlertTemplate = {
      id: 'row-3',
      bank: 'Federal Bank',
      kind: 'payout',
      name: 'Federal payout',
      template:
        'Rs {amount} credited to your A/c {account} on {date} being proceeds of {skip}{deposit}',
      sample: '',
      enabled: true,
      builtIn: false,
    };
    expect(
      parseDepositCredit(
        {
          bank: 'FEDERALBANK',
          subject: 'Alert',
          text: 'Rs 5,12,345.00 credited to your A/c XX0037 on 02-11-2026 being proceeds of 1234564321',
        },
        [...BUILT_IN_TEMPLATES, t],
      ),
    ).toMatchObject({
      amount: 512345,
      accountLast4: '0037',
      depositLast4: '4321',
      on: '2026-11-02',
    });
  });
});
