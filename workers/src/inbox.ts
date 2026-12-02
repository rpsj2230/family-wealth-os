/* eslint-disable no-console */
/**
 * The bank-mail job from GitHub Actions (Actions > Read bank emails, run by hand). The job itself is the site's
 * (apps/web/lib/jobs/inbox.ts), which the database's scheduler starts on the site every 4 hours; messages already handled are
 * skipped, so a run here and one on the site never take a message in twice.
 */
import { runInboxJob } from '../../apps/web/lib/jobs/inbox';
import { connectDb, need } from './shared';

const r = await runInboxJob({
  db: connectDb(),
  gmail: { user: need('SMTP_USER'), pass: need('SMTP_APP_PASSWORD') },
  days: Number(process.env.INBOX_DAYS || 35),
  // a run by hand also tries again the bank statements that were not read; a run on GitHub's timer does so once a day, in its first
  // run after midnight UTC, as the site's own timer does (apps/web/lib/jobs/inbox-seen.ts)
  ...(process.env.GITHUB_EVENT_NAME === 'schedule' ? {} : { retryStatements: true }),
  log: (line) => console.log(line),
}).catch((e: Error) => {
  console.error('Inbox job failed:', e.message);
  process.exit(1);
});
if (!r.ok) process.exitCode = 1;
