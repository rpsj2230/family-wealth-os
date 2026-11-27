/* eslint-disable no-console */
/**
 * Fund statements from Gmail, from GitHub Actions (Actions > Read fund statements from Gmail, run by hand: it always scans at once).
 * The job itself is the site's (apps/web/lib/jobs/statements.ts), which runs after the bank e-mails every time the database's
 * scheduler starts them, and on "Scan now"; statements already imported are skipped, so a run here and one on the site never take a
 * statement in twice.
 */
import { runStatementsJob } from '../../apps/web/lib/jobs/statements';
import { connectDb, need } from './shared';

await runStatementsJob({
  db: connectDb(),
  gmail: { user: need('SMTP_USER'), pass: need('SMTP_APP_PASSWORD') },
  force: process.env.STATEMENTS_FORCE === '1',
  log: (line) => console.log(line),
}).catch((e: Error) => {
  console.error('Gmail statements failed:', e.message);
  process.exit(1);
});
