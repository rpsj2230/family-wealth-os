/**
 * The server-time guard (migration 20261207000200). The host gives the site a monthly allowance of processor time and pauses the
 * whole site when it is used up. The site adds the time it really uses to a running total in the database; this file is the
 * arithmetic and the words: which level a percentage is, when the host's cycle starts and ends, the higher of the site's own
 * reading and the host's own figure, and what each level means for the reader.
 *
 * The database works the same numbers out for itself (it decides whether to wake the site); these functions mirror it for the
 * pages, the tests and the sample. Pure: no I/O.
 */

/** 0 normal, 1 alert (a note and one message), 2 slow (less background work, no AI), 3 stop (no background work on the site). */
export type GuardStage = 0 | 1 | 2 | 3;

export interface GuardLevels {
  alertPct: number;
  slowPct: number;
  stopPct: number;
}

export interface CpuGuardState extends GuardLevels {
  /** this site's own processor time in the cycle, and its part of the allowance */
  ownMs: number;
  ownAllowanceMs: number;
  ownPct: number;
  /** the whole account's time, from the figure read on the host's usage page plus this site's time since; null when none was entered */
  hostMs: number | null;
  hostPct: number | null;
  /** the host's allowance for the whole account */
  allowanceMs: number;
  /** the higher of the two readings: this is what the levels are compared with */
  pct: number;
  stage: GuardStage;
  /** ISO moments: the cycle the total belongs to; at `cycleEnd` a new total starts from zero */
  cycleStart: string;
  cycleEnd: string;
  allowanceMinutes: number;
  sharePct: number;
  cycleDay: number;
  /** "07:30", UTC */
  cycleTime: string;
  slowGapHours: number;
  flushMinMs: number;
  flushMaxSeconds: number;
  hostUsedMinutes: number | null;
  hostAt: string | null;
  /** only in the answer to adding time: the level just reached, said once per level per cycle */
  alert: GuardStage | null;
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** The database's answer (cpu_guard_state, cpu_guard_add, set_cpu_guard) as a typed state; null when it is not one. */
export function toCpuGuardState(json: unknown): CpuGuardState | null {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
  const j = json as Record<string, unknown>;
  const need = [
    'ownMs',
    'ownAllowanceMs',
    'allowanceMs',
    'pct',
    'stage',
    'alertPct',
    'slowPct',
    'stopPct',
    'allowanceMinutes',
    'sharePct',
    'cycleDay',
    'slowGapHours',
    'flushMinMs',
    'flushMaxSeconds',
  ] as const;
  const n: Record<string, number> = {};
  for (const k of need) {
    const v = num(j[k]);
    if (v === null) return null;
    n[k] = v;
  }
  const stage = n.stage!;
  if (![0, 1, 2, 3].includes(stage)) return null;
  if (typeof j.cycleStart !== 'string' || typeof j.cycleEnd !== 'string') return null;
  if (!Number.isFinite(Date.parse(j.cycleStart)) || !Number.isFinite(Date.parse(j.cycleEnd)))
    return null;
  const alert = num(j.alert);
  return {
    ownMs: n.ownMs!,
    ownAllowanceMs: n.ownAllowanceMs!,
    ownPct: num(j.ownPct) ?? (n.ownAllowanceMs! > 0 ? (n.ownMs! / n.ownAllowanceMs!) * 100 : 0),
    hostMs: num(j.hostMs),
    hostPct: num(j.hostPct),
    allowanceMs: n.allowanceMs!,
    pct: n.pct!,
    stage: stage as GuardStage,
    cycleStart: new Date(j.cycleStart).toISOString(),
    cycleEnd: new Date(j.cycleEnd).toISOString(),
    alertPct: n.alertPct!,
    slowPct: n.slowPct!,
    stopPct: n.stopPct!,
    allowanceMinutes: n.allowanceMinutes!,
    sharePct: n.sharePct!,
    cycleDay: n.cycleDay!,
    cycleTime: typeof j.cycleTime === 'string' ? j.cycleTime : '',
    slowGapHours: n.slowGapHours!,
    flushMinMs: n.flushMinMs!,
    flushMaxSeconds: n.flushMaxSeconds!,
    hostUsedMinutes: num(j.hostUsedMinutes),
    hostAt: typeof j.hostAt === 'string' ? j.hostAt : null,
    alert: alert === 1 || alert === 2 || alert === 3 ? alert : null,
  };
}

/** The level a percentage stands for. */
export function guardStage(pct: number, l: GuardLevels): GuardStage {
  if (!(pct >= 0)) return 0;
  return pct >= l.stopPct ? 3 : pct >= l.slowPct ? 2 : pct >= l.alertPct ? 1 : 0;
}

const daysIn = (year: number, month0: number) =>
  new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();

/** The cycle's first moment in a month: the day (the month's last day when it has no such day) at the time, UTC. */
export function cycleBoundary(year: number, month0: number, day: number, time: string): Date {
  const [h = 0, m = 0] = time.split(':').map((x) => Number(x) || 0);
  const first = new Date(Date.UTC(year, month0, 1));
  const y = first.getUTCFullYear();
  const mo = first.getUTCMonth();
  return new Date(Date.UTC(y, mo, Math.min(day, daysIn(y, mo)), h, m));
}

/** The cycle a moment falls in: from its first moment up to (not including) the next one's. */
export function cycleBounds(now: Date, day: number, time: string): { start: Date; end: Date } {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const b = cycleBoundary(y, m, day, time);
  return b.getTime() <= now.getTime()
    ? { start: b, end: cycleBoundary(y, m + 1, day, time) }
    : { start: cycleBoundary(y, m - 1, day, time), end: b };
}

export interface GuardReading {
  ownMs: number;
  allowanceMinutes: number;
  sharePct: number;
  /** the figure read on the host's usage page (the whole account), when, and this site's own total at that moment */
  host?: { usedMinutes: number; at: string; ownMsThen: number } | null;
  cycle: { start: Date; end: Date };
}

/**
 * The percentage the levels are compared with: the higher of this site's own time against its part of the allowance, and (when the
 * host's figure was read in this cycle) that figure plus this site's time since, against the whole allowance.
 */
export function guardPercent(r: GuardReading): {
  ownPct: number;
  hostPct: number | null;
  pct: number;
} {
  const allowanceMs = r.allowanceMinutes * 60_000;
  const ownAllowance = (allowanceMs * r.sharePct) / 100;
  const ownPct = ownAllowance > 0 ? (r.ownMs / ownAllowance) * 100 : 0;
  let hostPct: number | null = null;
  if (r.host) {
    const at = Date.parse(r.host.at);
    if (at >= r.cycle.start.getTime() && at < r.cycle.end.getTime() && allowanceMs > 0)
      hostPct =
        ((r.host.usedMinutes * 60_000 + Math.max(0, r.ownMs - r.host.ownMsThen)) / allowanceMs) *
        100;
  }
  return { ownPct, hostPct, pct: Math.max(ownPct, hostPct ?? 0) };
}

/** Whether the site should report its time now: it has enough to report, or it has some and enough time has passed. */
export function shouldFlush(a: {
  pendingMs: number;
  sinceLastMs: number;
  minMs: number;
  maxSeconds: number;
}): boolean {
  if (!(a.pendingMs > 0)) return false;
  return a.pendingMs >= a.minMs || a.sinceLastMs >= a.maxSeconds * 1000;
}

/** "3 h 05 min", "42 min", "under a minute". */
export function hoursMinutes(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000);
  if (min < 1) return ms > 0 ? 'under a minute' : '0 min';
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h > 0 ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
}

/** "31 Dec 2026, 07:30 UTC": the moment the month's total starts again. */
export function resetText(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return 'the start of the next month';
  const date = d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${date}, ${hh}:${mm} UTC`;
}

/** What the health check says about background work, so a fallback outside the site can take over when it is paused. */
export type GuardBackground = 'on' | 'slow' | 'paused';
export const backgroundOf = (stage: GuardStage | null | undefined): GuardBackground =>
  stage === 3 ? 'paused' : stage === 2 ? 'slow' : 'on';

const pctText = (pct: number) => `${Math.floor(pct)}%`;

export interface GuardWords {
  tone: 'ok' | 'warn' | 'bad';
  pill: string;
  /** one sentence for the Settings card */
  line: string;
  /** shown on every page at the slow and stop levels; null otherwise */
  banner: string | null;
  /** the "Needs you" line from the alert level up; null below it */
  attention: string | null;
}

/** The level in words. The same sentences are used on the Settings card, the banner and Home. */
export function guardWords(s: CpuGuardState): GuardWords {
  const reset = resetText(s.cycleEnd);
  const used = pctText(s.pct);
  if (s.stage === 3)
    return {
      tone: 'bad',
      pill: 'Background work paused',
      line: `${used} of this month’s server time is used. To keep the site from being paused by its host, it does no background work until the total starts again on ${reset}: no bank e-mails, no fund statements, no morning prices or summary, no AI reading. Pages, sign-in and buttons work as usual.`,
      banner: `Server time is at ${used} for this month, so the site’s background work is paused until ${reset}. Pages, sign-in and buttons work as usual.`,
      attention: `Server time is at ${used}: background work is paused until ${reset}.`,
    };
  if (s.stage === 2)
    return {
      tone: 'warn',
      pill: 'Slow mode',
      line: `${used} of this month’s server time is used. Slow mode is on until ${reset}: bank e-mails are read at most once every ${s.slowGapHours} hours and AI reading is paused. At ${pctText(s.stopPct)} the background work stops.`,
      banner: `Server time is at ${used} for this month. Slow mode is on until ${reset}: bank e-mails are read less often and AI reading is paused.`,
      attention: `Server time is at ${used}: slow mode is on until ${reset}.`,
    };
  if (s.stage === 1)
    return {
      tone: 'warn',
      pill: 'Getting high',
      line: `${used} of this month’s server time is used. Nothing changes yet. At ${pctText(s.slowPct)} the background jobs slow down, at ${pctText(s.stopPct)} they stop; the total starts again on ${reset}.`,
      banner: null,
      attention: `Server time is at ${used} for this month. At ${pctText(s.slowPct)} the background jobs slow down.`,
    };
  return {
    tone: 'ok',
    pill: 'Normal',
    line: `${used} of this month’s server time is used. The total starts again on ${reset}.`,
    banner: null,
    attention: null,
  };
}

/** Why AI reading is paused, for the places that would have asked a key. */
export const aiPausedReason = (s: Pick<CpuGuardState, 'cycleEnd'>): string =>
  `AI reading is paused to save server time until ${resetText(s.cycleEnd)} (Settings → Connections → Server time).`;

/**
 * The figure on the host's usage page as a person types it, in minutes: "4h 9m", "4 h 09 min", "4:09", "2.5h" or plain minutes
 * ("249"). Null when it is not a time.
 */
export function parseHostUsed(text: string): number | null {
  const t = text.trim().toLowerCase().replace(/,/g, '');
  if (!t) return null;
  const clock = /^(\d{1,4}):([0-5]?\d)$/.exec(t);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  const hm =
    /^(?:(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours))?\s*(?:(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes))?$/.exec(
      t,
    );
  if (hm && (hm[1] !== undefined || hm[2] !== undefined))
    return Math.round((Number(hm[1] ?? 0) * 60 + Number(hm[2] ?? 0)) * 100) / 100;
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}

/** A sample state for the public sample pages and tests: `pct` of a 4-hour allowance used, in a cycle ending 31 December. */
export function sampleGuardState(pct: number, over: Partial<CpuGuardState> = {}): CpuGuardState {
  const levels = { alertPct: 60, slowPct: 70, stopPct: 80 };
  const allowanceMinutes = 240;
  const allowanceMs = allowanceMinutes * 60_000;
  return {
    ...levels,
    ownMs: Math.round((allowanceMs * pct) / 100),
    ownAllowanceMs: allowanceMs,
    ownPct: pct,
    hostMs: null,
    hostPct: null,
    allowanceMs,
    pct,
    stage: guardStage(pct, levels),
    cycleStart: '2026-11-30T07:30:00.000Z',
    cycleEnd: '2026-12-31T07:30:00.000Z',
    allowanceMinutes,
    sharePct: 100,
    cycleDay: 31,
    cycleTime: '07:30',
    slowGapHours: 12,
    flushMinMs: 500,
    flushMaxSeconds: 30,
    hostUsedMinutes: null,
    hostAt: null,
    alert: null,
    ...over,
  };
}
