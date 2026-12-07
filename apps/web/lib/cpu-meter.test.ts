import { describe, expect, it } from 'vitest';
import { sampleGuardState } from '@fwos/core';
import { flushCpu, newMeter } from './cpu-meter';

/** A stand-in for the database: remembers what was added, answers as cpu_guard_add does (or fails when told to). */
function fakeDb(
  opts: { fail?: boolean; throws?: boolean; minMs?: number; maxSeconds?: number } = {},
) {
  const added: number[] = [];
  return {
    added,
    opts,
    rpc(fn: string, args: Record<string, unknown>) {
      if (opts.throws) return Promise.reject(new Error('network'));
      if (opts.fail)
        return Promise.resolve({ data: null, error: { message: 'function does not exist' } });
      expect(fn).toBe('cpu_guard_add');
      added.push(Number(args.p_ms));
      return Promise.resolve({
        data: sampleGuardState(10, {
          flushMinMs: opts.minMs ?? 500,
          flushMaxSeconds: opts.maxSeconds ?? 30,
        }),
        error: null,
      });
    },
  };
}

/** process.cpuUsage() readings in microseconds, and a clock, both set by the test. */
function world() {
  const w = { user: 0, system: 0, now: 1_000_000 };
  return {
    w,
    deps: (state: ReturnType<typeof newMeter>, metered = true) => ({
      cpu: () => ({ user: w.user, system: w.system }),
      now: () => w.now,
      metered: () => metered,
      state,
    }),
  };
}

describe('the processor-time meter', () => {
  it('does nothing off the host whose time is counted', async () => {
    const { w, deps } = world();
    const db = fakeDb();
    const m = newMeter(w.now);
    w.user = 900_000;
    expect(await flushCpu(db, {}, deps(m, false))).toBeNull();
    expect(db.added).toEqual([]);
    expect(m.pendingMs).toBe(0);
  });

  it('reports everything since the process started the first time, start-up included', async () => {
    const { w, deps } = world();
    const db = fakeDb();
    const m = newMeter(w.now);
    w.user = 300_000;
    w.system = 120_000;
    const s = await flushCpu(db, {}, deps(m));
    expect(db.added).toEqual([420]);
    expect(s?.flushMinMs).toBe(500);
    expect(m.pendingMs).toBe(0);
  });

  it('then waits until enough has gathered, or enough time has passed', async () => {
    const { w, deps } = world();
    const db = fakeDb();
    const m = newMeter(w.now);
    w.user = 100_000;
    await flushCpu(db, {}, deps(m));
    // 200 ms more, 5 seconds later: below both numbers
    w.user += 200_000;
    w.now += 5_000;
    expect(await flushCpu(db, {}, deps(m))).toBeNull();
    // 350 ms more: 550 ms gathered, enough
    w.system += 350_000;
    await flushCpu(db, {}, deps(m));
    expect(db.added).toEqual([100, 550]);
    // a little, then the longest wait passes
    w.user += 40_000;
    w.now += 31_000;
    await flushCpu(db, {}, deps(m));
    expect(db.added).toEqual([100, 550, 40]);
  });

  it('reports at once when a job ends', async () => {
    const { w, deps } = world();
    const db = fakeDb();
    const m = newMeter(w.now);
    w.user = 100_000;
    await flushCpu(db, {}, deps(m));
    w.user += 20_000;
    await flushCpu(db, { force: true }, deps(m));
    expect(db.added).toEqual([100, 20]);
  });

  it('never counts the same time twice across readings', async () => {
    const { w, deps } = world();
    const db = fakeDb({ minMs: 0 });
    const m = newMeter(w.now);
    for (const step of [250_000, 0, 125_000, 1_000_000]) {
      w.user += step;
      await flushCpu(db, {}, deps(m));
    }
    expect(db.added.reduce((a, b) => a + b, 0)).toBe(1375);
  });

  it('keeps the time when the database cannot count it, and asks again only later', async () => {
    const { w, deps } = world();
    const broken = fakeDb({ fail: true });
    const m = newMeter(w.now);
    w.user = 700_000;
    expect(await flushCpu(broken, {}, deps(m))).toBeNull();
    expect(m.pendingMs).toBe(700);
    // more time used straight after: not asked again yet
    const ok = fakeDb();
    w.user += 900_000;
    w.now += 10_000;
    expect(await flushCpu(ok, {}, deps(m))).toBeNull();
    expect(ok.added).toEqual([]);
    // after the wait, everything kept is reported in one go
    w.now += 300_000;
    await flushCpu(ok, {}, deps(m));
    expect(ok.added).toEqual([1600]);
  });

  it('never throws, and keeps the time, when the call itself fails', async () => {
    const { w, deps } = world();
    const m = newMeter(w.now);
    w.user = 250_000;
    await expect(flushCpu(fakeDb({ throws: true }), {}, deps(m))).resolves.toBeNull();
    expect(m.pendingMs).toBe(250);
    expect(m.busy).toBe(false);
  });

  it('does not send a second report while one is on its way', async () => {
    const { w, deps } = world();
    const db = fakeDb({ minMs: 0 });
    const m = newMeter(w.now);
    w.user = 100_000;
    const first = flushCpu(db, {}, deps(m));
    w.user += 50_000;
    const second = flushCpu(db, {}, deps(m));
    await Promise.all([first, second]);
    expect(db.added).toEqual([100]);
    // the 50 ms read meanwhile is still to come
    expect(m.pendingMs).toBe(50);
  });
});
