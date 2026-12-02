import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { supabaseEnv } from './lib/supabase/env';

// /confirm and /postpone: the links in the inactivity alert, for people who cannot sign in (they show nothing from the household)
// /robots.txt is public so search engines can read that they may not look at anything
// /api/cron: the site's scheduler, which has no session; each such route checks the scheduler's secret itself
const PUBLIC_PATHS = [
  '/login',
  '/api/health',
  '/api/cron',
  '/demo',
  '/confirm',
  '/postpone',
  '/robots.txt',
];

/**
 * Runs before every page: refreshes the Supabase session cookie and sends signed-out visitors to /login.
 * No page or API in the app is reachable without a session except /login, /api/health and the scheduler's /api/cron (which
 * checks its own secret).
 */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isPublic = PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p + '/'));
  const env = supabaseEnv();

  let response = NextResponse.next({ request });
  if (!env) {
    // Not configured: only the login page (which explains this) is available.
    return isPublic ? response : NextResponse.redirect(new URL('/login', request.url));
  }

  const supabase = createServerClient(env.url, env.anonKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        list.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  // the token is checked by its signature (no call to the auth server when the project signs with asymmetric keys); an expired
  // session is refreshed and the new cookies set on the response
  const { data } = await supabase.auth.getClaims();
  const user = data?.claims?.sub ? data.claims : null;

  // a password-reset link that Supabase sent to the site's home page: on to the page that checks it
  if (!user && pathname === '/' && request.nextUrl.searchParams.has('code')) {
    const url = request.nextUrl.clone();
    url.pathname = '/login/reset/confirm';
    return NextResponse.redirect(url);
  }
  if (!user && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.search = '';
    return NextResponse.redirect(url);
  }
  if (user && pathname === '/login') {
    const url = request.nextUrl.clone();
    url.pathname = '/';
    url.search = '';
    return NextResponse.redirect(url);
  }
  return response;
}

// Not run for the files that are the same for everyone, nor for the scheduler's jobs and the health check, which have no session
// and check what they need themselves (each call of this function is work for the site).
export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|icon.png|apple-icon.png|robots.txt|brand/|api/cron/|api/health).*)',
  ],
};
