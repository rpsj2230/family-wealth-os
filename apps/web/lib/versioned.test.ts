import { beforeEach, describe, expect, it, vi } from 'vitest';

let version: string | null = '1';
let rpcFails = false;
let user = 'user-a';
let noSession = false;
const supabase = {
  rpc: vi.fn(async (name: string) => {
    if (name !== 'data_version') throw new Error('unexpected');
    return rpcFails
      ? { data: null, error: { message: 'function data_version does not exist' } }
      : { data: version, error: null };
  }),
};
vi.mock('./data', () => ({
  loadContext: async () => {
    // a background job (the daily summary) has no signed-in session: the real loader throws
    if (noSession) throw new Error('Supabase is not configured');
    return { supabase, userId: user, email: '', householdId: 'h', role: 'admin' };
  },
}));

const { versioned, forgetPageData } = await import('./versioned');

describe('versioned page data', () => {
  beforeEach(() => {
    forgetPageData();
    version = '1';
    rpcFails = false;
    user = 'user-a';
    noSession = false;
  });

  it('outside a signed-in page view (the daily summary job) reads afresh instead of failing', async () => {
    noSession = true;
    const load = vi.fn(async () => ({ total: 7 }));
    expect(await versioned('home-digest', [7, 30], load)).toEqual({ total: 7 });
    expect(await versioned('home-digest', [7, 30], load)).toEqual({ total: 7 });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('reads once and reuses it while nothing in the database changed', async () => {
    const load = vi.fn(async () => ({ total: 42 }));
    expect(await versioned('portfolio', [], load)).toEqual({ total: 42 });
    expect(await versioned('portfolio', [], load)).toEqual({ total: 42 });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('reads again as soon as anything was written', async () => {
    let n = 0;
    const load = vi.fn(async () => ++n);
    expect(await versioned('portfolio', [], load)).toBe(1);
    version = '2';
    expect(await versioned('portfolio', [], load)).toBe(2);
    expect(await versioned('portfolio', [], load)).toBe(2);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('keeps each person shown, period and signed-in user apart', async () => {
    const load = vi.fn(async () => Math.random());
    const a = await versioned('home', ['1Y'], load);
    const b = await versioned('home', ['3M'], load);
    expect(a).not.toBe(b);
    expect(await versioned('home', ['1Y'], load)).toBe(a);
    user = 'user-b';
    const c = await versioned('home', ['1Y'], load);
    expect(c).not.toBe(a);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('does not keep a result read while something was being written', async () => {
    let n = 0;
    const load = vi.fn(async () => {
      n++;
      if (n === 1) version = '2'; // a job wrote while this was being read
      return n;
    });
    expect(await versioned('portfolio', [], load)).toBe(1);
    expect(await versioned('portfolio', [], load)).toBe(2);
    expect(await versioned('portfolio', [], load)).toBe(2);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('keeps nothing on an older database without the number, and nothing that failed', async () => {
    rpcFails = true;
    const load = vi.fn(async () => 1);
    await versioned('portfolio', [], load);
    await versioned('portfolio', [], load);
    expect(load).toHaveBeenCalledTimes(2);
    rpcFails = false;
    const bad = vi.fn(async () => {
      throw new Error('network');
    });
    await expect(versioned('x', [], bad)).rejects.toThrow('network');
    await expect(versioned('x', [], bad)).rejects.toThrow('network');
    expect(bad).toHaveBeenCalledTimes(2);
  });
});
