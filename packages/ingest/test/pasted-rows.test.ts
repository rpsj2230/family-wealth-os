import { describe, expect, it } from 'vitest';
import { readAppList, readPastedRows } from '../src/pasted-rows';

// Rows as a browser copies a net-banking table (tab-separated); every name and amount is invented.
const tsv = (rows: string[][]) => rows.map((r) => r.join('\t')).join('\n');
const moves = (s: ReturnType<typeof readPastedRows>) =>
  s.lines.map((l) => [l.date, l.credit - l.debit, l.balance]);

describe('rows pasted from net banking', () => {
  const rows = [
    [
      '03/09/2026',
      'UPI/SAMPLE FRIEND/samplefriend@okaxis',
      '000011112222',
      '2,500.00',
      '',
      '97,500.00',
    ],
    ['10/09/2026', 'NEFT CR SAMPLE EMPLOYER', 'N123456789', '', '50,000.00', '1,47,500.00'],
    ['15/09/2026', 'ACH D SAMPLE MUTUAL FUND', '000033334444', '10,000.00', '', '1,37,500.00'],
  ];
  const want = [
    ['2026-09-03', -2_500, 97_500],
    ['2026-09-10', 50_000, 147_500],
    ['2026-09-15', -10_000, 137_500],
  ];
  it('without the heading row: the columns are worked out, the reference number is not taken for an amount', () => {
    const s = readPastedRows(tsv(rows));
    expect(moves(s)).toEqual(want);
    expect(s.breaks).toBe(0);
  });
  it('newest first, as most banks show it, reads the same', () => {
    expect(moves(readPastedRows(tsv([...rows].reverse())))).toEqual(want);
  });
  it('money in printed before money out: the balances settle which column is which', () => {
    const swapped = rows.map((r) => [r[0]!, r[1]!, r[2]!, r[4]!, r[3]!, r[5]!]);
    expect(moves(readPastedRows(tsv(swapped)))).toEqual(want);
  });
  it('with the heading row copied too', () => {
    const s = readPastedRows(
      tsv([
        ['Date', 'Narration', 'Chq/Ref No', 'Withdrawal Amt', 'Deposit Amt', 'Closing Balance'],
        ...rows,
      ]),
    );
    expect(moves(s)).toEqual(want);
  });
  it('one amount column marked Dr or Cr', () => {
    const s = readPastedRows(
      tsv([
        ['03-09-2026', 'UPI SAMPLE FRIEND', '2,500.00', 'Dr', '97,500.00'],
        ['10-09-2026', 'NEFT SAMPLE EMPLOYER', '50,000.00', 'Cr', '1,47,500.00'],
      ]),
    );
    expect(moves(s)).toEqual(want.slice(0, 2));
  });
  it('anything else reads as no lines, so nothing is saved', () => {
    expect(readPastedRows('hello\nthis is not a statement').lines).toEqual([]);
  });
});

describe('a list copied from the bank app', () => {
  const LIST = `Recent upto 15 transaction(s)

Yesterday

CREDIT VIA INTERNAL-RTGS/INDBR1202611160000000/ASHA K/INDB0000098//PHOB

+ ₹9,32,742.00
11 Nov, 2026

CREDIT VIA INTERNAL-IMPS/631513100000/ASHA K/ESFB/3294/Transfer

+ ₹995.00
05 Nov, 2026

CREDIT VIA INTERNAL-RTGS/HDFCR5202611050000/PPFAS MUTUAL FUND REDEMPTION ACCOUN/HDFC0000240//PHOB

+ ₹2,45,376.80
04 Nov, 2026

SINGLE SIDE DEBIT AD-NACH/INDIAN CLEARIN/O6810340000000

₹75,000.00
03 Nov, 2026

DEBIT VIA INTERNAL T-Ecom/68556156/IndiaIdeas/BSE/MutualFundLumsump

₹7,50,000.00
31 Oct, 2026

CREDIT INTEREST CRED-MONTHLY INTEREST CREDIT

+ ₹24,899.00`;

  it('reads each item: the date line, the narration and the amount, "+" for money in', () => {
    const s = readPastedRows(LIST, '2026-11-17');
    const got = s.lines.map((l) => [l.date, l.credit - l.debit]);
    expect(got).toEqual(
      expect.arrayContaining([
        ['2026-11-16', 932742],
        ['2026-11-11', 995],
        ['2026-11-05', 245376.8],
        ['2026-11-04', -75000],
        ['2026-11-03', -750000],
        ['2026-10-31', 24899],
      ]),
    );
    expect(s.lines).toHaveLength(6);
    expect(s.lines.find((l) => l.debit === 750000)!.narration).toMatch(/MutualFundLumsump/);
  });

  it('a table pasted with tabs is not taken for such a list', () => {
    expect(readAppList('11-Nov-2026\tSALARY\t\t1,000.00\t5,000.00', '2026-11-17')).toBeNull();
  });
});
