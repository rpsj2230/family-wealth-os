import type { NextConfig } from 'next';

// Next.js emits small inline bootstrap scripts, so script-src keeps 'unsafe-inline'; everything else is locked down.
// Data only ever goes to this site and the project's own Supabase host.
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' https://*.supabase.co",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

// A form (sign-in, a save) is taken only from the address the app itself sees, unless that address is listed here. Never set on
// Vercel. The GitHub Codespaces viewer (.devcontainer) sets it, because its page is opened at *.app.github.dev while the app sees
// localhost behind the port forwarding.
const allowedOrigins = (process.env.SERVER_ACTIONS_ALLOWED_ORIGINS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const config: NextConfig = {
  transpilePackages: ['@fwos/core', '@fwos/ingest', '@fwos/data'],
  // mail and PDF readers used by the jobs (lib/jobs): loaded from node_modules as they are, not bundled
  serverExternalPackages: ['exceljs', 'imapflow', 'mailparser', 'unpdf'],
  experimental: {
    serverActions: {
      bodySizeLimit: '6mb',
      ...(allowedOrigins.length > 0 ? { allowedOrigins } : {}),
    },
    // a page seen in the last 30 seconds opens at once from the browser's memory (back, forward, the menu); saving anything
    // clears it, so a change always shows
    staleTimes: { dynamic: 30, static: 300 },
  },
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'Content-Security-Policy', value: csp },
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          // never listed by search engines or AI crawlers, whichever address (custom domain or Vercel) they reach
          { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive, nosnippet, noimageindex' },
        ],
      },
    ];
  },
};

export default config;
