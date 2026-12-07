import { describe, expect, it } from 'vitest';
import {
  aiPausedReason,
  backgroundOf,
  cycleBoundary,
  cycleBounds,
  guardPercent,
  guardStage,
  guardWords,
  hoursMinutes,
  parseHostUsed,
  resetText,
  sampleGuardState,
  shouldFlush,
  toCpuGuardState,
} from '../src/cpu-guard';
import { attentionItems } from '../src/home';

const levels = { alertPct: 60, slowPct: 70, stopPct: 80 };
const iso = (d: Date) => d.toISOString();

describe('the server-time guard: levels', () => {
  it('names the level a percentage stands for', () => {
    expect(guardStage(0, levels)).toBe(0);
    expect(guardStage(59.99, levels)).toBe(0);
    expect(guardStage(60, levels)).toBe(1);
    expect(guardStage(69.9, levels)).toBe(1);
    expect(guardStage(70, levels)).toBe(2);
    expect(guardStage(80, levels)).toBe(3);
    expect(guardStage(140, levels)).toBe(3);
    expect(guardStage(Number.NaN, levels)).toBe(0);
  });

  it('says what the health check reports for each level', () => {
    expect([0, 1, 2, 3].map((s) => backgroundOf(s as 0 | 1 | 2 | 3))).toEqual([
      'on',
      'on',
      'slow',
      'paused',
    ]);
    expect(backgroundOf(null)).toBe('on');
  });
});

describe('the server-time guard: the host’s month', () => {
  it('starts on the day at the time, or on the month’s last day when it has no such day', () => {
    expect(iso(cycleBoundary(2026, 11, 31, '07:30'))).toBe('2026-12-31T07:30:00.000Z');
    expect(iso(cycleBoundary(2027, 1, 31, '07:30'))).toBe('2027-02-28T07:30:00.000Z');
    expect(iso(cycleBoundary(2028, 1, 31, '07:30'))).toBe('2028-02-29T07:30:00.000Z');
    expect(iso(cycleBoundary(2026, 10, 31, '07:30'))).toBe('2026-11-30T07:30:00.000Z');
  });

  it('finds the cycle a moment falls in, as the database does', () => {
    const c = cycleBounds(new Date('2026-12-07T00:00:00Z'), 31, '07:30');
    expect([iso(c.start), iso(c.end)]).toEqual([
      '2026-11-30T07:30:00.000Z',
      '2026-12-31T07:30:00.000Z',
    ]);
    // the reset moment itself starts the new cycle
    const d = cycleBounds(new Date('2026-12-31T07:30:00Z'), 31, '07:30');
    expect([iso(d.start), iso(d.end)]).toEqual([
      '2026-12-31T07:30:00.000Z',
      '2027-01-31T07:30:00.000Z',
    ]);
    const e = cycleBounds(new Date('2027-03-01T00:00:00Z'), 31, '07:30');
    expect([iso(e.start), iso(e.end)]).toEqual([
      '2027-02-28T07:30:00.000Z',
      '2027-03-31T07:30:00.000Z',
    ]);
    // across the new year, with another day
    const f = cycleBounds(new Date('2027-01-03T00:00:00Z'), 5, '00:00');
    expect([iso(f.start), iso(f.end)]).toEqual([
      '2026-12-05T00:00:00.000Z',
      '2027-01-05T00:00:00.000Z',
    ]);
  });
});

describe('the server-time guard: the percentage', () => {
  const cycle = { start: new Date('2026-11-30T07:30:00Z'), end: new Date('2026-12-31T07:30:00Z') };

  it('compares this site’s time with its part of the allowance', () => {
    // a third of 240 minutes is 80 minutes; 40 minutes used is half of it
    const r = guardPercent({
      ownMs: 40 * 60_000,
      allowanceMinutes: 240,
      sharePct: 100 / 3,
      cycle,
    });
    expect(r.ownPct).toBeCloseTo(50, 6);
    expect(r.hostPct).toBeNull();
    expect(r.pct).toBeCloseTo(50, 6);
  });

  it('takes the higher of its own reading and the host’s figure plus its use since', () => {
    const r = guardPercent({
      ownMs: 30 * 60_000,
      allowanceMinutes: 240,
      sharePct: 50,
      host: { usedMinutes: 180, at: '2026-12-05T10:00:00Z', ownMsThen: 20 * 60_000 },
      cycle,
    });
    expect(r.ownPct).toBeCloseTo(25, 6);
    // 180 minutes seen on the host, plus the 10 this site used since: 190 of 240
    expect(r.hostPct).toBeCloseTo((190 / 240) * 100, 6);
    expect(r.pct).toBe(r.hostPct);
  });

  it('leaves out a host figure from another month', () => {
    const r = guardPercent({
      ownMs: 30 * 60_000,
      allowanceMinutes: 240,
      sharePct: 100,
      host: { usedMinutes: 230, at: '2026-11-20T10:00:00Z', ownMsThen: 0 },
      cycle,
    });
    expect(r.hostPct).toBeNull();
    expect(r.pct).toBeCloseTo(12.5, 6);
  });
});

describe('the server-time guard: reporting', () => {
  it('reports when enough has gathered, or some has and enough time passed', () => {
    const base = { minMs: 500, maxSeconds: 30 };
    expect(shouldFlush({ pendingMs: 0, sinceLastMs: 999_999, ...base })).toBe(false);
    expect(shouldFlush({ pendingMs: 499, sinceLastMs: 1000, ...base })).toBe(false);
    expect(shouldFlush({ pendingMs: 500, sinceLastMs: 0, ...base })).toBe(true);
    expect(shouldFlush({ pendingMs: 3, sinceLastMs: 30_000, ...base })).toBe(true);
  });
});

describe('the server-time guard: the database’s answer', () => {
  const answer = {
    ownMs: 9_000_000,
    ownAllowanceMs: 14_400_000,
    ownPct: 62.5,
    hostMs: null,
    hostPct: null,
    allowanceMs: 14_400_000,
    pct: 62.5,
    stage: 1,
    cycleStart: '2026-11-30T07:30:00+00:00',
    cycleEnd: '2026-12-31T07:30:00+00:00',
    allowanceMinutes: 240,
    sharePct: 100,
    alertPct: 60,
    slowPct: 70,
    stopPct: 80,
    cycleDay: 31,
    cycleTime: '07:30',
    slowGapHours: 12,
    flushMinMs: 500,
    flushMaxSeconds: 30,
    hostUsedMinutes: null,
    hostAt: null,
    alert: 1,
  };

  it('reads a complete answer', () => {
    const s = toCpuGuardState(answer)!;
    expect(s.stage).toBe(1);
    expect(s.alert).toBe(1);
    expect(s.cycleEnd).toBe('2026-12-31T07:30:00.000Z');
    expect(s.hostPct).toBeNull();
  });

  it('refuses anything that is not one, so a broken guard holds nothing back', () => {
    expect(toCpuGuardState(null)).toBeNull();
    expect(toCpuGuardState('ok')).toBeNull();
    expect(toCpuGuardState([])).toBeNull();
    expect(toCpuGuardState({ ...answer, stage: 7 })).toBeNull();
    expect(toCpuGuardState({ ...answer, cycleEnd: 'soon' })).toBeNull();
    const { pct: _pct, ...withoutPct } = answer;
    expect(toCpuGuardState(withoutPct)).toBeNull();
  });
});

describe('the server-time guard: words', () => {
  it('writes hours and minutes', () => {
    expect(hoursMinutes(0)).toBe('0 min');
    expect(hoursMinutes(20_000)).toBe('under a minute');
    expect(hoursMinutes(42 * 60_000)).toBe('42 min');
    expect(hoursMinutes(185 * 60_000)).toBe('3 h 05 min');
  });

  it('writes the reset moment', () => {
    expect(resetText('2026-12-31T07:30:00Z')).toBe('31 Dec 2026, 07:30 UTC');
    expect(resetText('nonsense')).toBe('the start of the next month');
  });

  it('says nothing special below the alert level', () => {
    const w = guardWords(sampleGuardState(41));
    expect(w.tone).toBe('ok');
    expect(w.banner).toBeNull();
    expect(w.attention).toBeNull();
    expect(w.line).toContain('41%');
  });

  it('adds a line to Needs you at the alert level, and no banner', () => {
    const w = guardWords(sampleGuardState(63));
    expect(w.attention).toContain('63%');
    expect(w.banner).toBeNull();
  });

  it('shows a banner in slow mode and when background work is paused, with the reset date', () => {
    const slow = guardWords(sampleGuardState(72));
    expect(slow.pill).toBe('Slow mode');
    expect(slow.banner).toContain('Slow mode is on until 31 Dec 2026, 07:30 UTC');
    const stop = guardWords(sampleGuardState(84));
    expect(stop.tone).toBe('bad');
    expect(stop.banner).toContain('paused until 31 Dec 2026, 07:30 UTC');
    expect(stop.banner).toContain('Pages, sign-in and buttons work as usual');
  });

  it('explains a paused AI with the date', () => {
    expect(aiPausedReason(sampleGuardState(72))).toContain('until 31 Dec 2026, 07:30 UTC');
  });

  it('puts its line first in Needs you, and leaves it out below the alert level', () => {
    const base = {
      today: '2026-12-07',
      toConfirm: { count: 1, amount: 100_000 },
      overdueLoans: [],
      maturingSoon: { count: 0, amount: 0, days: 30 },
      staleBalances: 0,
      noValue: 0,
      uninsured: { amount: 0, banks: 0, limit: 500_000 },
      inboxReview: 0,
      tasks: [],
      taskDays: 7,
      policies: [],
      policyDays: 30,
    };
    const items = attentionItems({ ...base, serverTime: sampleGuardState(84) });
    expect(items[0]).toMatchObject({
      key: 'server-time',
      tone: 'bad',
      href: '/settings?tab=connections#server-time',
    });
    expect(attentionItems({ ...base, serverTime: sampleGuardState(63) })[0]!.tone).toBe('warn');
    expect(
      attentionItems({ ...base, serverTime: sampleGuardState(41) }).some(
        (x) => x.key === 'server-time',
      ),
    ).toBe(false);
    expect(attentionItems(base).some((x) => x.key === 'server-time')).toBe(false);
  });
});

describe('the server-time guard: the figure from the host’s page', () => {
  it('reads it the ways a person types it', () => {
    expect(parseHostUsed('4h 9m')).toBe(249);
    expect(parseHostUsed('4 h 09 min')).toBe(249);
    expect(parseHostUsed('4:09')).toBe(249);
    expect(parseHostUsed('2.5h')).toBe(150);
    expect(parseHostUsed('45m')).toBe(45);
    expect(parseHostUsed('249')).toBe(249);
    expect(parseHostUsed(' 1,249 ')).toBe(1249);
  });

  it('refuses what is not a time', () => {
    for (const t of ['', '  ', 'lots', '4h9', '-3', 'h']) expect(parseHostUsed(t)).toBeNull();
  });
});
