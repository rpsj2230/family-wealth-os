/**
 * The site's own web address, kept in one place (the database: mail_job_timer.site_url, migration 20261122000100). The scheduler
 * calls it every 4 hours and each morning, and the daily e-mail's links lead to it, so a new domain is one change in Settings.
 */

/** "wealth.example.com", "https://Wealth.Example.com/", "https://wealth.example.com/home" → "https://wealth.example.com"; null when it is not a web address. */
export function normaliseSiteUrl(input: string): string | null {
  let t = input.trim();
  if (!t) return null;
  if (!/^[a-z]+:\/\//i.test(t)) t = `https://${t}`;
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  // a real name with a dot in it: never localhost or a bare word
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host)) return null;
  return `https://${host}`;
}

/** Whether this app answers at the address: its health page, as the daily job checks before using an address (core liveAppUrl). */
export async function answersAsThisApp(
  url: string,
  get: typeof fetch = fetch,
  timeoutMs = 10_000,
): Promise<boolean> {
  try {
    const res = await get(`${url}/api/health`, {
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'manual',
      cache: 'no-store',
    });
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    return (res.status === 200 || res.status === 503) && !!body && 'supabase' in body;
  } catch {
    return false;
  }
}
