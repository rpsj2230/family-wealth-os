import { DEFAULT_APP_URL } from './digest';

/**
 * The site's addresses for links in e-mails, in order of preference: the ones given (APP_URL, comma-separated, e.g. a custom domain),
 * then the project's own Vercel address, which lasts as long as the project does. Empty and repeated entries are dropped; a trailing
 * slash is removed.
 */
export function appUrlCandidates(configured: string | null | undefined): string[] {
  const list = [...(configured ?? '').split(','), DEFAULT_APP_URL]
    .map((u) => u.trim().replace(/\/+$/, ''))
    .filter((u) => /^https?:\/\/[^\s/]+/i.test(u));
  return [...new Set(list)];
}

type Fetch = (
  url: string,
  init?: { signal?: AbortSignal; redirect?: 'manual' },
) => Promise<{
  status: number;
  json(): Promise<unknown>;
}>;

/**
 * The first address that is still this site. A custom domain that has lapsed may not answer at all, or may show a registrar's parking
 * page that answers every path, so an address counts only when its health check answers with this app's own reply (a body naming
 * `supabase`, whether or not the database is reachable at that moment). With none answering, the last one (the Vercel address).
 */
export async function liveAppUrl(
  configured: string | null | undefined,
  opts: { fetch?: Fetch; timeoutMs?: number } = {},
): Promise<{ url: string; skipped: string[] }> {
  const list = appUrlCandidates(configured);
  const get = opts.fetch ?? (globalThis.fetch as unknown as Fetch);
  const skipped: string[] = [];
  for (const url of list) {
    try {
      const res = await get(`${url}/api/health`, {
        signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
        redirect: 'manual',
      });
      const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if ((res.status === 200 || res.status === 503) && body && 'supabase' in body)
        return { url, skipped };
    } catch {
      // no answer: try the next
    }
    skipped.push(url);
  }
  return { url: list[list.length - 1]!, skipped };
}
