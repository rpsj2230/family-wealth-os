import { NextResponse } from 'next/server';
import { backgroundOf, toCpuGuardState, type GuardBackground } from '@fwos/core';

export const dynamic = 'force-dynamic';

/**
 * Connectivity check used during setup. Reports whether the three environment variables exist
 * and whether Supabase Auth answers. It never returns keys, URLs or error bodies.
 */
export async function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY;

  const env = {
    NEXT_PUBLIC_SUPABASE_URL: Boolean(url),
    NEXT_PUBLIC_SUPABASE_ANON_KEY: Boolean(anon),
    SUPABASE_SERVICE_ROLE_KEY: Boolean(service),
  };

  let supabase: 'not_configured' | 'reachable' | 'unreachable' = 'not_configured';
  if (url && anon) {
    try {
      const res = await fetch(`${url.replace(/\/$/, '')}/auth/v1/health`, {
        headers: { apikey: anon },
        cache: 'no-store',
        signal: AbortSignal.timeout(5000),
      });
      supabase = res.ok ? 'reachable' : 'unreachable';
    } catch {
      supabase = 'unreachable';
    }
  }

  // whether the service key belongs to this project and can read its logins (yes / no only: no counts, no addresses)
  let serviceKey: 'not_configured' | 'works' | 'other_project' | 'rejected' = 'not_configured';
  if (url && service) {
    const ref = projectRef(url);
    const keyRef = jwtRef(service);
    if (ref && keyRef && ref !== keyRef) serviceKey = 'other_project';
    else
      try {
        const res = await fetch(`${url.replace(/\/$/, '')}/auth/v1/admin/users?page=1&per_page=1`, {
          headers: { apikey: service, Authorization: `Bearer ${service}` },
          cache: 'no-store',
          signal: AbortSignal.timeout(5000),
        });
        serviceKey = res.ok ? 'works' : 'rejected';
      } catch {
        serviceKey = 'rejected';
      }
  }

  // Whether the site still does its background work, by the server-time guard: 'paused' at its stop level, so a fallback outside
  // the site (the "while the site is down" job on GitHub) can take the work over; 'on' when the guard cannot be read.
  let background: GuardBackground = 'on';
  if (url && service && serviceKey === 'works')
    try {
      const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/rpc/cpu_guard_state`, {
        method: 'POST',
        headers: {
          apikey: service,
          Authorization: `Bearer ${service}`,
          'content-type': 'application/json',
        },
        body: '{}',
        cache: 'no-store',
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) background = backgroundOf(toCpuGuardState(await res.json())?.stage);
    } catch {
      background = 'on';
    }

  const ok =
    Object.values(env).every(Boolean) && supabase === 'reachable' && serviceKey === 'works';
  return NextResponse.json(
    { ok, env, supabase, serviceKey, background },
    { status: ok ? 200 : 503 },
  );
}

/** The project reference in https://<ref>.supabase.co. */
function projectRef(url: string): string | null {
  return /^https:\/\/([a-z0-9]+)\.supabase\.co/i.exec(url)?.[1] ?? null;
}

/** The project reference inside a legacy JWT key (newer sb_secret_ keys carry none). */
function jwtRef(key: string): string | null {
  const part = key.split('.')[1];
  if (!part) return null;
  try {
    const claims = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as { ref?: string };
    return claims.ref ?? null;
  } catch {
    return null;
  }
}
