import { shouldFlush, toCpuGuardState, type CpuGuardState } from '@fwos/core';
import { onMeteredHost } from '@fwos/data';

/**
 * The site's own count of the processor time it uses, for the server-time guard (migration 20261207000200).
 *
 * `process.cpuUsage()` is the time this whole server process has used since it started (user + system). The meter remembers the
 * last reading; a flush sends what was used since to the database's running total (cpu_guard_add). Because the reading is for the
 * whole process, any flush catches up on everything the process did (start-up, pages, buttons, jobs, several requests at once), and
 * nothing is counted twice. What is lost is only the time used after a process's last flush, when the host retires it.
 *
 * It sends only when there is enough to report or enough time has passed (both numbers come back from the database with every
 * answer, so they are Settings, not code), never throws, and puts the time back when the call fails, so nothing is dropped.
 * Off the metered host (GitHub's jobs, a Codespace, a test) it does nothing.
 */
export interface Meter {
  last: { user: number; system: number };
  pendingMs: number;
  lastFlushAt: number;
  busy: boolean;
  /** the two numbers of the last answer; null until the first one, so the first flush always reports */
  limits: { minMs: number; maxSeconds: number } | null;
}

/** A meter with a zero baseline: its first reading counts everything since the process started, start-up included. */
export const newMeter = (now = 0): Meter => ({
  last: { user: 0, system: 0 },
  pendingMs: 0,
  lastFlushAt: now,
  busy: false,
  limits: null,
});

const meter = newMeter(Date.now());

/** While the database cannot count (its update is not applied yet, or it does not answer), ask again only this often. */
const RETRY_SECONDS = 300;

interface Rpc {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: unknown }>;
}

export interface MeterDeps {
  cpu?: () => { user: number; system: number };
  now?: () => number;
  metered?: () => boolean;
  state?: Meter;
}

/**
 * Reports the processor time used since the last report, when it is due (always with `force`, as a job does when it ends). Answers
 * the guard's state when a report was made, else null. Never throws.
 */
export async function flushCpu(
  db: Rpc,
  opts: { force?: boolean } = {},
  deps: MeterDeps = {},
): Promise<CpuGuardState | null> {
  const m = deps.state ?? meter;
  try {
    if (!(deps.metered ?? onMeteredHost)()) return null;
    const cpu = (deps.cpu ?? (() => process.cpuUsage()))();
    const now = (deps.now ?? Date.now)();
    // microseconds since the last reading, as milliseconds
    m.pendingMs += Math.max(0, cpu.user - m.last.user + (cpu.system - m.last.system)) / 1000;
    m.last = cpu;
    if (m.busy) return null;
    const due =
      opts.force || m.limits === null
        ? m.pendingMs > 0
        : shouldFlush({
            pendingMs: m.pendingMs,
            sinceLastMs: now - m.lastFlushAt,
            minMs: m.limits.minMs,
            maxSeconds: m.limits.maxSeconds,
          });
    if (!due) return null;
    const send = Math.round(m.pendingMs);
    if (send <= 0) return null;
    m.pendingMs -= send;
    m.busy = true;
    const keep = () => {
      // not counted: keep the time for the next try, and wait before asking again
      m.pendingMs += send;
      m.lastFlushAt = now;
      m.limits = { minMs: Number.MAX_SAFE_INTEGER, maxSeconds: RETRY_SECONDS };
    };
    try {
      const r = await db.rpc('cpu_guard_add', { p_ms: send });
      const state = r.error ? null : toCpuGuardState(r.data);
      if (!state) {
        keep();
        return null;
      }
      m.lastFlushAt = now;
      m.limits = { minMs: state.flushMinMs, maxSeconds: state.flushMaxSeconds };
      return state;
    } catch {
      keep();
      return null;
    } finally {
      m.busy = false;
    }
  } catch {
    return null;
  }
}
