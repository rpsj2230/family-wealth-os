import { describe, expect, it } from 'vitest';
import { cardLength, orderCardsByLength } from './goal-card-order';

describe('goal card order', () => {
  it('puts the long cards together and the short ones together, longest first', () => {
    const goals = [
      { name: 'Marriage', verdict: 'hit' as const, holdings: 1 },
      { name: 'Education A', verdict: 'miss' as const, holdings: 3 },
      { name: 'Flat', verdict: 'none' as const, holdings: 0 },
      { name: 'Education B', verdict: 'miss' as const, holdings: 3 },
      { name: 'Marriage B', verdict: 'hit' as const, holdings: 1 },
    ];
    const out = orderCardsByLength(goals, (g) => cardLength(g.verdict, g.holdings)).map(
      (g) => g.name,
    );
    expect(out).toEqual(['Education A', 'Education B', 'Marriage', 'Marriage B', 'Flat']);
  });

  it('more holdings make a longer card; equal cards keep their order', () => {
    expect(cardLength('hit', 4)).toBeGreaterThan(cardLength('hit', 1));
    expect(cardLength('none', 0)).toBe(cardLength('none', 1));
    const same = [{ n: 'x' }, { n: 'y' }];
    expect(orderCardsByLength(same, () => 1)).toEqual(same);
  });
});
