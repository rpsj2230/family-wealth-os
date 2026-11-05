import { describe, expect, it } from 'vitest';
import { DEFAULT_APP_URL, appUrlCandidates, liveAppUrl } from '../src';

const CUSTOM = 'https://wealth.example.test';
const answers =
  (by: Record<string, { status: number; body: unknown } | 'down'>) => async (url: string) => {
    const a = by[url.replace(/\/api\/health$/, '')] ?? 'down';
    if (a === 'down') throw new Error('getaddrinfo ENOTFOUND');
    return { status: a.status, json: async () => a.body };
  };

describe('the address used in e-mail links', () => {
  it('lists the configured ones first, then the Vercel address, without repeats or trailing slashes', () => {
    expect(appUrlCandidates(`${CUSTOM}/, ${DEFAULT_APP_URL}`)).toEqual([CUSTOM, DEFAULT_APP_URL]);
    expect(appUrlCandidates('')).toEqual([DEFAULT_APP_URL]);
    expect(appUrlCandidates(undefined)).toEqual([DEFAULT_APP_URL]);
    expect(appUrlCandidates('not a url')).toEqual([DEFAULT_APP_URL]);
  });

  it('uses the custom domain while it is this site (even when the database is briefly unreachable)', async () => {
    const r = await liveAppUrl(CUSTOM, {
      fetch: answers({ [CUSTOM]: { status: 503, body: { ok: false, supabase: 'unreachable' } } }),
    });
    expect(r).toEqual({ url: CUSTOM, skipped: [] });
  });

  it('falls back to the Vercel address when the domain no longer answers', async () => {
    const r = await liveAppUrl(CUSTOM, {
      fetch: answers({
        [DEFAULT_APP_URL]: { status: 200, body: { ok: true, supabase: 'reachable' } },
      }),
    });
    expect(r).toEqual({ url: DEFAULT_APP_URL, skipped: [CUSTOM] });
  });

  it('a parking page that answers every path is not this site', async () => {
    const r = await liveAppUrl(CUSTOM, {
      fetch: answers({
        [CUSTOM]: { status: 200, body: { parked: true } },
        [DEFAULT_APP_URL]: { status: 200, body: { ok: true, supabase: 'reachable' } },
      }),
    });
    expect(r.url).toBe(DEFAULT_APP_URL);
  });

  it('with nothing answering, still the Vercel address', async () => {
    expect((await liveAppUrl(CUSTOM, { fetch: answers({}) })).url).toBe(DEFAULT_APP_URL);
  });
});
