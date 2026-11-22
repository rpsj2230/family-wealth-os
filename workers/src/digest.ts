/* eslint-disable no-console */
/**
 * The daily job from GitHub Actions (Actions > Daily summary email, run by hand; the test e-mail lives here). The job itself is the
 * site's (apps/web/lib/jobs/daily.ts), which the site's own scheduler runs every morning; a run here on the same day sends nothing
 * twice, as every send is claimed in the delivery log first.
 */
import { createClient } from '@supabase/supabase-js';
import { liveAppUrl } from '@fwos/core';
import { runDailyJob } from '../../apps/web/lib/jobs/daily';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SMTP_USER, SMTP_APP_PASSWORD, APP_URL } =
  process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !SMTP_USER || !SMTP_APP_PASSWORD) {
  console.error(
    'SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SMTP_USER and SMTP_APP_PASSWORD are required',
  );
  process.exit(2);
}
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
// links go to the site's address on file (Settings → Connections, the one place it is kept), or APP_URL when a run gives one; while
// neither answers as this site, to the project's own Vercel address (it outlives any domain)
const onFile = await db
  .from('mail_job_timer')
  .select('site_url')
  .not('site_url', 'is', null)
  .limit(1)
  .maybeSingle()
  .then(
    (r) => (r.data as { site_url: string } | null)?.site_url ?? null,
    () => null,
  );
const live = await liveAppUrl(APP_URL || onFile);
if (live.skipped.length)
  console.log(`Links: ${live.skipped.join(', ')} did not answer as this site; using ${live.url}`);
const flag = (k: string) => ['1', 'true'].includes(String(process.env[k] ?? '').toLowerCase());

const r = await runDailyJob({
  db,
  serviceKey: SUPABASE_SERVICE_ROLE_KEY,
  smtp: { user: SMTP_USER, pass: SMTP_APP_PASSWORD },
  appUrl: live.url,
  // the report date is the date in Singapore, where you live
  date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Singapore' }).format(new Date()),
  test: flag('DIGEST_TEST'),
  inactivityDryRun: flag('DRY_RUN') || flag('INACTIVITY_DRY_RUN'),
  log: (line) => console.log(line),
});
if (!r.ok) process.exitCode = 1;
