import { describe, expect, it } from 'vitest';
import { sipDates, sipInstalments } from '../src/estimate';
import { sipSummary } from '../src/fund-timeline';

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe('the SIP date set on a fund', () => {
  it('puts the instalments on that day, not the start date’s day', () => {
    // a fund first bought on the 25th whose SIP is debited on the 4th
    expect(sipDates('2026-10-25', d('2026-10-31'), d('2027-01-31'), 4)).toEqual([
      '2026-11-04',
      '2026-12-04',
      '2027-01-04',
    ]);
    expect(sipDates('2026-10-25', d('2026-10-31'), d('2027-01-31'))).toEqual([
      '2026-11-25',
      '2026-12-25',
      '2027-01-25',
    ]);
  });

  it('never puts an instalment before the start date, and keeps to the month’s last day', () => {
    expect(sipDates('2026-11-18', d('2026-01-01'), d('2027-03-01'), 4)).toEqual([
      '2026-12-04',
      '2027-01-04',
      '2027-02-04',
    ]);
    expect(sipDates('2026-11-18', d('2026-11-18'), d('2027-03-01'), 31)).toEqual([
      '2026-11-30',
      '2026-12-31',
      '2027-01-31',
      '2027-02-28',
    ]);
  });

  it('is used by the plan’s instalments', () => {
    const plan = { monthly: 10_000, startedOn: '2026-10-25', stopped: false, day: 4 };
    expect(sipInstalments(plan, d('2026-10-31'), d('2026-12-31'))).toEqual([
      { date: '2026-11-04', amount: 10_000 },
      { date: '2026-12-04', amount: 10_000 },
    ]);
  });

  it('decides the next instalment shown', () => {
    const base = {
      txns: [],
      sipMonthly: 10_000,
      sipStopped: false,
      startedOn: '2026-10-25',
      today: '2026-11-18',
    };
    expect(sipSummary(base).nextOn).toBe('2026-11-25');
    expect(sipSummary({ ...base, sipDay: 4 }).nextOn).toBe('2026-12-04');
    // due today and not yet on file: today
    expect(sipSummary({ ...base, sipDay: 18 }).nextOn).toBe('2026-11-18');
  });
});
