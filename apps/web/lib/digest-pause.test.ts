import { describe, expect, it } from 'vitest';
import { pauseActive, pausedUntilFor, singaporeToday } from './digest-pause';

describe('pausing the daily summary', () => {
  it('pauses through the next day, week, month, quarter or year', () => {
    expect(pausedUntilFor('2026-11-06', 'day')).toBe('2026-11-07');
    expect(pausedUntilFor('2026-11-06', 'week')).toBe('2026-11-13');
    expect(pausedUntilFor('2026-11-06', 'month')).toBe('2026-12-06');
    expect(pausedUntilFor('2026-11-06', 'quarter')).toBe('2027-02-06');
    expect(pausedUntilFor('2026-11-06', 'year')).toBe('2027-11-06');
    // a month from 31 January ends on the last day of February
    expect(pausedUntilFor('2027-01-31', 'month')).toBe('2027-02-28');
  });

  it('holds through its last day and is over the day after', () => {
    expect(pauseActive('2026-11-13', '2026-11-13')).toBe(true);
    expect(pauseActive('2026-11-13', '2026-11-14')).toBe(false);
    expect(pauseActive(null, '2026-11-13')).toBe(false);
  });

  it('uses the date in Singapore', () => {
    // 20:00 UTC on 6 Nov is already 7 Nov in Singapore
    expect(singaporeToday(new Date('2026-11-06T20:00:00Z'))).toBe('2026-11-07');
  });
});
