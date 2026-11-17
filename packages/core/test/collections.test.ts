import { describe, expect, it } from 'vitest';
import { pushTo } from '../src/collections';

describe('pushTo', () => {
  it('groups values under their key in the order given', () => {
    const m = new Map<string, number[]>();
    for (const [k, v] of [
      ['a', 1],
      ['b', 2],
      ['a', 3],
    ] as const)
      pushTo(m, k, v);
    expect([...m]).toEqual([
      ['a', [1, 3]],
      ['b', [2]],
    ]);
  });

  it('builds a large group in linear time', () => {
    const m = new Map<string, number[]>();
    const t = Date.now();
    for (let i = 0; i < 200_000; i++) pushTo(m, 'x', i);
    expect(m.get('x')!.length).toBe(200_000);
    expect(Date.now() - t).toBeLessThan(1_000);
  });
});
