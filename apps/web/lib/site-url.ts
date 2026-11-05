import { headers } from 'next/headers';
import { DEFAULT_APP_URL } from '@fwos/core';

/**
 * The site's own address as the browser reached it (the custom domain, or the Vercel address when that is the one in use), so links
 * made on a page lead back to the same site. Outside a request, the Vercel address.
 */
export async function siteUrl(): Promise<string> {
  try {
    const h = await headers();
    const host = h.get('x-forwarded-host') ?? h.get('host');
    if (!host) return DEFAULT_APP_URL;
    const proto = h.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https');
    return `${proto}://${host}`;
  } catch {
    return DEFAULT_APP_URL;
  }
}
