import { describe, expect, it } from 'vitest';
import { isFreshMove, marketDay } from '../src/market-day';

describe('the day of a fund price move', () => {
  it('uses the date in India: the morning summary at 19:53 UTC is already the next day there', () => {
    expect(marketDay(new Date('2026-11-14T19:53:00Z'))).toBe('2026-11-15');
    expect(marketDay(new Date('2026-11-14T18:00:00Z'))).toBe('2026-11-14');
    expect(marketDay(new Date('2026-11-14T18:30:00Z'))).toBe('2026-11-15');
  });

  it('counts Friday’s move once: in Saturday’s summary, not again on Sunday or Monday', () => {
    const fri = '2026-11-13';
    // summaries dated Sat 14, Sun 15 and Mon 16 Nov (built at 19:53 UTC the evening before)
    const sat = marketDay(new Date('2026-11-13T19:53:00Z'));
    const sun = marketDay(new Date('2026-11-14T19:53:00Z'));
    const mon = marketDay(new Date('2026-11-15T19:53:00Z'));
    expect([sat, sun, mon]).toEqual(['2026-11-14', '2026-11-15', '2026-11-16']);
    expect(isFreshMove(fri, sat)).toBe(true);
    expect(isFreshMove(fri, sun)).toBe(false);
    expect(isFreshMove(fri, mon)).toBe(false);
    // Monday's prices, out on Monday evening, count in Tuesday's summary
    expect(isFreshMove('2026-11-16', marketDay(new Date('2026-11-16T19:53:00Z')))).toBe(true);
  });

  it('on the page during the day: yesterday’s price is still today’s news; a price from earlier is not', () => {
    expect(isFreshMove('2026-11-13', '2026-11-14')).toBe(true);
    expect(isFreshMove('2026-11-13', '2026-11-15')).toBe(false);
    expect(isFreshMove('2026-11-16', '2026-11-16')).toBe(true);
    expect(isFreshMove(null, '2026-11-16')).toBe(false);
  });
});
