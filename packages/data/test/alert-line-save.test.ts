import { describe, expect, it } from 'vitest';
import { ALERTS_FILE, saveAlertLine } from '../src/statement-save';
import { fakeDb } from './fake-db';

const HH = 'hh';
const lines = (f: ReturnType<typeof fakeDb>) => f.rows('statement_lines');

describe('alert lines: one movement told twice (a short alert and the e-mail with the balance) is one line', () => {
  it('the short alert first, then the e-mail with the balance: the line takes the balance', async () => {
    const f = fakeDb();
    const base = { assetId: 'a1', date: '2026-11-05', amount: 800_000 };
    expect(
      await saveAlertLine(f.db, HH, {
        ...base,
        balance: null,
        words: 'R/IDFBR…/RAGINI',
        messageId: '<short@indusind>',
      }),
    ).toBe(true);
    expect(
      await saveAlertLine(f.db, HH, {
        ...base,
        balance: 810_558.44,
        words: 'R/IDFBR…/IDFB0010201/RAGINI',
        messageId: '<long@indusind>',
      }),
    ).toBe(true);
    expect(lines(f)).toHaveLength(1);
    expect(lines(f)[0]).toMatchObject({ amount: 800_000, balance: 810_558.44 });
    expect(f.rows('bank_statements')[0]).toMatchObject({
      file_label: ALERTS_FILE,
      closing: 810_558.44,
    });
  });

  it('the e-mail with the balance first: the short alert after it adds nothing', async () => {
    const f = fakeDb();
    const base = { assetId: 'a1', date: '2026-11-05', amount: -558 };
    await saveAlertLine(f.db, HH, { ...base, balance: 10_000, words: 'N/INDBN…', messageId: 'a' });
    expect(
      await saveAlertLine(f.db, HH, { ...base, balance: null, words: 'N/INDBN…', messageId: 'b' }),
    ).toBe(false);
    expect(lines(f)).toHaveLength(1);
  });

  it('two short alerts of the same amount on one day are still two payments', async () => {
    const f = fakeDb();
    const base = { assetId: 'a1', date: '2026-11-05', amount: -500, balance: null, words: 'UPI' };
    await saveAlertLine(f.db, HH, { ...base, messageId: 'x' });
    await saveAlertLine(f.db, HH, { ...base, messageId: 'y' });
    expect(lines(f)).toHaveLength(2);
  });
});
