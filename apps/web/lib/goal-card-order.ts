/**
 * The order of the goal cards on the Goals page: cards of similar length side by side, the longest first, so a row never pairs a
 * tall card with a short one and leaves a gap. A card's length comes from what it shows: a goal that will miss carries the box
 * with the two ways to hit it, a goal that will hit a shorter box, a goal without a target one line; and one row per holding
 * set aside. Ties keep the order the goals came in. Pure.
 */
export type CardVerdict = 'hit' | 'miss' | 'none' | 'past';

const PACE_LINES: Record<CardVerdict, number> = { miss: 9, hit: 6, none: 2, past: 2 };

export function cardLength(verdict: CardVerdict, holdings: number): number {
  return PACE_LINES[verdict] + Math.max(1, holdings);
}

export function orderCardsByLength<T>(items: T[], length: (item: T) => number): T[] {
  return items
    .map((item, i) => ({ item, i, len: length(item) }))
    .sort((a, b) => b.len - a.len || a.i - b.i)
    .map((x) => x.item);
}
