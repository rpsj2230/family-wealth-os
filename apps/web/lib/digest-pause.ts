import { addDaysIso, addMonthsIso } from '@fwos/core';

/** How long the daily summary can be paused for (Settings > Notifications). */
export const PAUSE_PERIODS = [
  { key: 'day', label: '1 day' },
  { key: 'week', label: '7 days' },
  { key: 'month', label: '1 month' },
  { key: 'quarter', label: '1 quarter' },
  { key: 'year', label: '1 year' },
] as const;
export type PausePeriod = (typeof PAUSE_PERIODS)[number]['key'];

export const isPausePeriod = (v: string): v is PausePeriod =>
  PAUSE_PERIODS.some((p) => p.key === v);

/**
 * The last day with no summary when it is paused today (the date in Singapore, where the summary is sent): the next 1 or 7 days, or
 * up to the same date 1, 3 or 12 months on. The summary starts again the day after.
 */
export function pausedUntilFor(today: string, period: PausePeriod): string {
  switch (period) {
    case 'day':
      return addDaysIso(today, 1);
    case 'week':
      return addDaysIso(today, 7);
    case 'month':
      return addMonthsIso(today, 1);
    case 'quarter':
      return addMonthsIso(today, 3);
    case 'year':
      return addMonthsIso(today, 12);
  }
}

/** Whether a pause still holds on a day (it lasts through `until`). */
export const pauseActive = (until: string | null | undefined, today: string): until is string =>
  !!until && until >= today;

/** Today in Singapore, where the summary is sent. */
export const singaporeToday = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Singapore' }).format(now);
