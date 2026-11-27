import { describe, expect, it } from 'vitest';
import { chainOrder } from '../src/trail-store';

const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

describe('chainOrder: the bank’s own order within a day', () => {
  it('a first day that opens with ₹1 tests, then a credit and the deposits it paid for', () => {
    const d = '2024-04-06';
    const rows = [
      { id: 'a', date: d, amount: -500000, balance: 0 },
      { id: 'b', date: d, amount: -500000, balance: 500000 },
      { id: 'c', date: d, amount: -1, balance: 1 },
      { id: 'e', date: d, amount: -1, balance: 0 },
      { id: 'f', date: d, amount: 1000000, balance: 1000000 },
      { id: 'g', date: d, amount: 1, balance: 2 },
      { id: 'h', date: d, amount: 1, balance: 1 },
    ];
    const o = ids(chainOrder(rows));
    // every balance follows from the one before
    const byId = new Map(rows.map((r) => [r.id, r]));
    let bal = byId.get(o[0]!)!.balance! - byId.get(o[0]!)!.amount;
    for (const id of o) {
      const r = byId.get(id)!;
      expect(Math.abs(bal + r.amount - r.balance)).toBeLessThan(0.01);
      bal = r.balance;
    }
    // the credit comes before both deposits
    expect(o.indexOf('f')).toBeLessThan(o.indexOf('a'));
    expect(o.indexOf('f')).toBeLessThan(o.indexOf('b'));
  });

  it('a credit and two deposits after a smaller payment that also fits the balance at first', () => {
    const rows = [
      { id: 'p', date: '2024-11-01', amount: 5, balance: 10558.44 },
      { id: 'a', date: '2024-11-16', amount: -400000, balance: 10558.44 },
      { id: 'b', date: '2024-11-16', amount: -558, balance: 10000.44 },
      { id: 'c', date: '2024-11-16', amount: 800000, balance: 810558.44 },
      { id: 'e', date: '2024-11-16', amount: -400000, balance: 410558.44 },
    ];
    expect(ids(chainOrder(rows))).toEqual(['p', 'c', 'e', 'a', 'b']);
  });

  it('a day whose balances do not chain (a gap) still comes out, line by line, and lines with no balance go last', () => {
    const rows = [
      { id: 'x', date: '2024-01-02', amount: -10, balance: 5 },
      { id: 'y', date: '2024-01-02', amount: 20, balance: 999 },
      { id: 'z', date: '2024-01-02', amount: 7, balance: null },
    ];
    const o = chainOrder(rows);
    expect(o).toHaveLength(3);
    expect(o.map((r) => r.seq)).toEqual([0, 1, 2]);
    expect(ids(chainOrder([rows[0]!, rows[2]!]))).toEqual(['x', 'z']);
  });
});
