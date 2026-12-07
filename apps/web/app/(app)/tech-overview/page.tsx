import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { PageHead } from '@/components/PageHead';
import { loadAccess } from '@/lib/data';
import { DeliveryDiagram, RuntimeDiagram } from './Diagrams';
import './tech-overview.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Technical overview' };

/**
 * How the app is built and run: the architecture (two drawings), the schedules, the technology, every outside service and
 * library, the code layout and the security measures. In this household's own app only: the template leaves it out (EXCLUDE in
 * scripts/template/config.mjs) with its menu entry (lib/owner-menu.ts), and the privacy check would stop the template if it ever
 * got in, because it names this household's repository. Keep it true when the system changes.
 */
export default async function TechOverview() {
  if ((await loadAccess()).role === 'emergency_viewer') redirect('/emergency');
  const repo =
    process.env.VERCEL_GIT_REPO_OWNER && process.env.VERCEL_GIT_REPO_SLUG
      ? `${process.env.VERCEL_GIT_REPO_OWNER}/${process.env.VERCEL_GIT_REPO_SLUG}`
      : 'rpsj2230/family-wealth-os';
  const domain = process.env.VERCEL_PROJECT_PRODUCTION_URL || 'wealth.rupash.indevs.in';

  return (
    <div className="to">
      <PageHead
        title="Technical overview"
        subtitle="How Family Wealth OS is built and run: the architecture, the schedules, the technology, and every outside service and library it uses. This page is in your own app only: it is never copied to the template or to a household."
      />

      <nav className="card to-toc" aria-label="On this page">
        <ol>
          <li>
            <a href="#glance">At a glance</a>
          </li>
          <li>
            <a href="#runtime">Architecture: the site while it runs</a>
          </li>
          <li>
            <a href="#delivery">Architecture: from a change to a live site</a>
          </li>
          <li>
            <a href="#schedules">What runs when</a>
          </li>
          <li>
            <a href="#guard">The server-time guard</a>
          </li>
          <li>
            <a href="#tech">Technology</a>
          </li>
          <li>
            <a href="#services">Outside services</a>
          </li>
          <li>
            <a href="#libraries">Libraries</a>
          </li>
          <li>
            <a href="#code">Code layout</a>
          </li>
          <li>
            <a href="#security">Security and privacy</a>
          </li>
        </ol>
      </nav>

      <section className="card" id="glance" aria-labelledby="glance-h">
        <h2 id="glance-h">At a glance</h2>
        <Table
          head={['Item', 'Detail']}
          hideHead
          rows={[
            [
              'Address',
              <>
                <code>{domain}</code>, a sub-domain pointed at Vercel
              </>,
            ],
            [
              'Website',
              'Next.js on Vercel. Pages and jobs run in Sydney (syd1); builds run in Washington (iad1).',
            ],
            [
              'Database',
              'Supabase: PostgreSQL 17 in Sydney (ap-southeast-2), with its logins (Auth). 77 database changes, 62 tables.',
            ],
            [
              'Code',
              <>
                One private GitHub repository, <code>{repo}</code>: <code>main</code> (this app),{' '}
                <code>template</code> (the blank copy for other households) and <code>backups</code>{' '}
                (encrypted).
              </>,
            ],
            ['Language', 'TypeScript everywhere; SQL for the database.'],
            [
              'Scheduler',
              "Inside the database (pg_cron and pg_net), which calls the site's jobs; Vercel's daily cron starts them a second time.",
            ],
            ['Backups', 'Nightly, encrypted, in the backups branch; a restore drill every month.'],
            [
              'Tests',
              'About 3,400 unit tests, 51 database test files and about 1,200 browser tests (phone, tablet, desktop).',
            ],
          ]}
        />
      </section>

      <section className="card" id="runtime" aria-labelledby="runtime-h">
        <h2 id="runtime-h">Architecture: the site while it runs</h2>
        <RuntimeDiagram />
        <ol className="to-steps">
          <li>
            <b>You open a page.</b> Vercel runs it on the server, reads your data from Supabase as
            you, and sends the page. Row-level security lets each household reach its own rows only.
          </li>
          <li>
            <b>Every four hours</b>, the database&rsquo;s scheduler calls the site&rsquo;s{' '}
            <code>/api/cron/inbox</code> job with the site&rsquo;s own key. It reads new bank
            e-mails and fund statements from Gmail, asks an AI provider only about what fixed rules
            cannot read, and saves the results. It looks at each message&rsquo;s envelope first and
            downloads only mail it has not handled yet.
          </li>
          <li>
            <b>Each morning</b> (03:53 Singapore), it calls <code>/api/cron/daily</code>: fund
            prices from AMFI and mfapi.in, exchange rates from Frankfurter, then the summary e-mail
            (Gmail), Telegram, and the inactivity alert.
          </li>
          <li>
            <b>A few pages call out directly:</b> Sync bank rates (the banks&rsquo; own pages), the
            Google Sheet sync, matching funds to schemes (mfapi.in) and the AI key tests.
          </li>
          <li>
            <b>Server work is kept low</b>, because Vercel counts it (and pauses the site on the
            free plan when the month&rsquo;s allowance is used up). Links do not fetch pages ahead
            of a click (<code>components/Link.tsx</code>), so each page opened is one call to the
            site; a bar at the top of the window shows the click was taken. Pages reuse what they
            worked out while the data has not changed. A bank statement the mail job could not read
            is tried again once a day (or when you press Check bank mail now), and the fund
            follow-ups run only after something new came in.
          </li>
        </ol>
      </section>

      <section className="card" id="delivery" aria-labelledby="delivery-h">
        <h2 id="delivery-h">Architecture: from a change to a live site</h2>
        <DeliveryDiagram />
        <ol className="to-steps">
          <li>
            <b>A push to main</b> deploys your site. Its build first applies any new database
            changes (through Supabase&rsquo;s pooler, with <code>SUPABASE_DB_PASSWORD</code>), then
            builds. If a database change fails, nothing goes live and the database is unchanged.
          </li>
          <li>
            <b>Template sync</b> copies <code>main</code> into the template. It swaps names,
            replaces your addresses, leaves out private files, and runs the privacy check. The
            template keeps a history of its own.
          </li>
          <li>
            <b>Update a household</b> sends only the template to a household&rsquo;s own repository,
            after checking that it shares no history with <code>main</code> and holds nothing
            private. The household&rsquo;s Vercel then deploys it and updates its own database.
          </li>
          <li>
            <b>Backups:</b> every night, GitHub Actions exports your database through the pooler,
            restores it into a test database, encrypts it with your public key (age) and stores it
            in the <code>backups</code> branch. Only your private key opens it.
          </li>
        </ol>
      </section>

      <section className="card" id="schedules" aria-labelledby="schedules-h">
        <h2 id="schedules-h">What runs when</h2>
        <Table
          head={['What', 'UTC', 'Singapore', 'Where it runs']}
          rows={[
            [
              'Bank e-mails and fund statements',
              '00:20, then every 4 hours',
              '08:20, 12:20, 16:20, 20:20, 00:20, 04:20',
              'The site, started by the database',
            ],
            [
              'Prices, exchange rates, the summary e-mail, the inactivity alert',
              '19:53',
              '03:53',
              'The site, started by the database',
            ],
            [
              'A second start of both, only if the database’s did not happen',
              '18:00 (inbox), 20:00 (daily)',
              '02:00, 04:00',
              'Vercel Cron, when CRON_SECRET is set; otherwise refused at once',
            ],
            [
              'Fallback: the same jobs while the site does not answer, or while its server-time guard has paused its background work',
              'Every 4 hours (:23) and 19:53',
              'The same',
              'GitHub Actions (Jobs while the site is down); nothing while the site is up and working',
            ],
            ['Nightly backup', '18:30', '02:30', 'GitHub Actions'],
            ['Restore drill', '03:00 on the 5th', '11:00 on the 5th', 'GitHub Actions'],
            ['Code checks (CI)', 'Every push; Sundays 21:23', 'Mondays 05:23', 'GitHub Actions'],
            ['Template sync', 'Every push to main', '', 'GitHub Actions'],
            ['Database update', 'Every production deploy', '', 'The Vercel build'],
          ]}
        />
        <p className="small muted">
          GitHub Actions jobs run only while GitHub billing is in order (or the repository is
          public). Everything that runs on the site does not depend on GitHub.
        </p>
      </section>

      <section className="card" id="guard" aria-labelledby="guard-h">
        <h2 id="guard-h">The server-time guard</h2>
        <p>
          Vercel’s free plan gives the account 4 hours of processor time a month and pauses every
          site on it when they are used up. The site therefore counts the processor time it really
          uses and holds its own background work back before that can happen. The numbers are in
          Settings → Connections → Server time; none is in the code.
        </p>
        <Table
          head={['Part', 'Where', 'What it does']}
          rows={[
            [
              'The count',
              'apps/web/lib/cpu-meter.ts',
              'Reads the process’s own processor time (process.cpuUsage) and adds what is new to the month’s total with one small database call: after a page or an action once enough has gathered, and at the end of each background job. Only on Vercel. A failed call keeps the time for later and never stops a page.',
            ],
            [
              'The total and the levels',
              'supabase/migrations/20261207000200_server_time_guard.sql (cpu_guard_usage, cpu_guard_settings, cpu_guard_state)',
              'One row per month of the host (it starts on the 31st at 07:30 UTC unless changed). The level is the higher of two readings: this site’s time against its part of the allowance, and the figure entered from the host’s usage page plus this site’s time since.',
            ],
            [
              'Alert (60%)',
              'packages/core/src/cpu-guard.ts, home.ts',
              'A line in Needs you on Home and in the summary e-mail, and one Telegram message sent by the database itself (pg_net), once per level per month.',
            ],
            [
              'Slow mode (70%)',
              'start_mail_job_for, /api/cron/inbox, packages/data/src/ai-keys.ts',
              'The database starts the bank e-mail job at most every 12 hours instead of every 4, and AI reading is paused on the site (what needs it waits as “needs review”; statements are tried again daily). The app has no pages that refresh by themselves, so nothing else is slowed.',
            ],
            [
              'Stop (80%)',
              'start_mail_job_for, start_daily_job, /api/cron/*',
              'The database no longer wakes the site: the check runs inside Postgres and costs no Vercel time. The health check answers "background":"paused", and the GitHub fallback then runs the jobs. Pages, sign-in and buttons keep working, with a line above every page that says why.',
            ],
            [
              'The new month',
              'cpu_guard_cycle',
              'The total belongs to its month, so at the host’s reset the level is normal again and everything resumes by itself.',
            ],
            [
              'When the guard fails',
              'cpu_guard_stage, loadCpuGuard',
              'A guard that cannot be read counts as normal: nothing is held back.',
            ],
          ]}
        />
        <p className="small muted">
          Limits: the site’s own measure is close to, not the same as, the host’s figure, and a site
          sees only its own use on an account shared by several sites (give each a part of the
          allowance). The guard makes a pause by the host unlikely, not impossible.
        </p>
      </section>

      <section className="card" id="tech" aria-labelledby="tech-h">
        <h2 id="tech-h">Technology</h2>
        <Table
          head={['Part', 'Technology', 'Version', 'Used for']}
          rows={[
            ['Language', 'TypeScript', '5.9', 'All code'],
            ['Runtime', 'Node.js', '22', 'Builds, jobs and scripts'],
            [
              'Web framework',
              'Next.js (App Router, Turbopack)',
              '16.4',
              'Pages, server actions, API routes',
            ],
            ['Interface', 'React', '19.3', 'The screens'],
            [
              'Styling',
              "Tailwind CSS and the app's own stylesheet",
              '4.3',
              'Layout, phone sizes, light and dark themes',
            ],
            ['Icons', 'Lucide', '1.61', 'Menu and page icons'],
            [
              'Database',
              'PostgreSQL on Supabase',
              '17',
              'All data, row-level security, database functions',
            ],
            [
              'Database extensions',
              'pg_cron, pg_net, pgcrypto',
              '',
              'The scheduler, calls out of the database, random keys',
            ],
            [
              'Workspace',
              'pnpm workspaces (one repository, several packages)',
              '10.9',
              'The website, the calculations, data access, readers, jobs',
            ],
            [
              'Tests',
              'Vitest · Playwright · SQL tests on PostgreSQL',
              '3.2 · 1.63',
              'Unit tests · browser tests on phone, tablet and desktop · database rules',
            ],
            ['Code quality', 'ESLint, Prettier', '10.13 · 3.9', 'Checks and formatting'],
            [
              'Backups',
              'Supabase CLI (pg_dump), age',
              '',
              'Exporting the database, encrypting the copy',
            ],
            ['Delivery', 'GitHub Actions', '', 'CI, backups, template sync, the household button'],
          ]}
        />
      </section>

      <section className="card" id="services" aria-labelledby="services-h">
        <h2 id="services-h">Outside services</h2>
        <Table
          head={['Service', 'What the app uses it for', 'Where its key is kept', 'Plan']}
          rows={[
            [
              'Vercel',
              'Hosts the site, runs its jobs, builds every push, a daily cron',
              'Your Vercel account',
              'Hobby is free for personal use; Pro for paying clients',
            ],
            [
              'Supabase',
              'The database, the logins and the scheduler',
              <>
                <code>NEXT_PUBLIC_SUPABASE_URL</code>, <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code>,{' '}
                <code>SUPABASE_SERVICE_ROLE_KEY</code>, <code>SUPABASE_DB_PASSWORD</code> in Vercel;
                the last two also in GitHub
              </>,
              'Free: two projects; a project left idle for 7 days pauses (the daily jobs keep it active)',
            ],
            [
              'GitHub',
              'The code, the template, the backups, the Actions jobs, and a private copy of the app in Codespaces for when the site is down (.devcontainer)',
              <>
                Secrets and variables of the repository (<code>HOUSEHOLDS</code>,{' '}
                <code>HOUSEHOLD_TOKEN_…</code> and the job secrets)
              </>,
              'Actions need billing in order while the repository is private',
            ],
            [
              'Gmail',
              'Reads bank e-mails and fund statements (IMAP); sends the summary and the alerts (SMTP)',
              <>
                <code>SMTP_USER</code>, <code>SMTP_APP_PASSWORD</code> (a Google app password) in
                Vercel
              </>,
              'Free',
            ],
            [
              'AI: Anthropic (Claude Haiku), OpenRouter, Groq, Google Gemini, NVIDIA',
              'Reads the bank e-mails that fixed rules cannot; a key that fails passes to the next',
              'Settings → Bank e-mails and AI (saved in the database, never shown again)',
              'Free tiers or pay per use; the AI cost page shows what it cost',
            ],
            [
              'AMFI (portal.amfiindia.com)',
              "Every fund's latest price (NAV), each morning",
              'None',
              'Free, public',
            ],
            [
              'mfapi.in',
              "A fund's price history; matching funds to schemes",
              'None',
              'Free, public',
            ],
            [
              'Frankfurter (frankfurter.dev)',
              'Exchange rates (European Central Bank reference rates)',
              'None',
              'Free, public',
            ],
            [
              "The banks' own web pages",
              'Savings and deposit rates (Sync bank rates)',
              'None',
              'Public pages',
            ],
            [
              'Google Sheets API',
              'The sheet sync',
              'A service-account key, saved in Settings (never shown again)',
              'Free',
            ],
            [
              'Telegram Bot API',
              'The daily summary on Telegram',
              'The bot token, saved in Settings (never shown again)',
              'Free',
            ],
            ['WhatsApp', 'Share links for the summary (wa.me)', 'None', 'Free'],
            ['Your domain', 'The address of the site', "Your domain's DNS host", 'As bought'],
          ]}
        />
        <p className="small muted">
          Where data lives: all household data is in Supabase. Vercel keeps only the code and its
          settings. GitHub keeps the code and the encrypted backups. An AI provider receives only
          the text of the e-mails sent to it for reading.
        </p>
      </section>

      <section className="card" id="libraries" aria-labelledby="libraries-h">
        <h2 id="libraries-h">Libraries</h2>
        <Table
          head={['Library', 'Version', 'Used for']}
          rows={[
            ['@supabase/supabase-js, @supabase/ssr', '2.118 · 0.12', 'Database calls and sign-in'],
            ['decimal.js', '10.6', 'Exact money arithmetic in the calculations'],
            ['exceljs', '4.4', 'Reading Excel statements and sheets'],
            ['unpdf', '1.9', 'Reading PDF statements, password-protected ones included'],
            ['imapflow, mailparser', '2.9 · 3.12', 'Reading e-mails from Gmail'],
            ['nodemailer', '10.2', 'Sending the summary and the alerts'],
            ['pg', '8.23', 'The database update during each deploy'],
            ['lucide-react', '1.61', 'Icons'],
            [
              'tailwindcss, clsx, tailwind-merge, class-variance-authority, @radix-ui/react-slot',
              '4.3 · …',
              'Styling helpers',
            ],
            [
              'vitest, @playwright/test, eslint, prettier, tsx',
              '3.2 · 1.63 · 10.13 · 3.9 · 4.23',
              'Tests, checks, formatting, running scripts (development only)',
            ],
          ]}
        />
      </section>

      <section className="card" id="code" aria-labelledby="code-h">
        <h2 id="code-h">Code layout</h2>
        <Table
          head={['Folder', 'What it holds']}
          rows={[
            [
              <code key="w">apps/web</code>,
              'The website: pages, server actions, API routes, and the jobs the site runs (lib/jobs)',
            ],
            [
              <code key="c">packages/core</code>,
              'The calculations: values, goals, tax, the daily summary; no database, no network',
            ],
            [<code key="d">packages/data</code>, 'Reading and writing the database'],
            [
              <code key="i">packages/ingest</code>,
              'Reading e-mails, statements, spreadsheets, AI answers and market data',
            ],
            [
              <code key="k">workers</code>,
              'Scripts that the GitHub jobs run (the test e-mail, rates)',
            ],
            [
              <code key="m">supabase/migrations</code>,
              'The database, one change per file (77); supabase/tests: the database tests',
            ],
            [
              <code key="s">scripts</code>,
              'Backup and restore, the template, the database update shared by both',
            ],
            [<code key="g">.github/workflows</code>, 'The seven GitHub jobs'],
            [<code key="o">docs</code>, 'Guides and runbooks'],
          ]}
        />
      </section>

      <section className="card" id="security" aria-labelledby="security-h">
        <h2 id="security-h">Security and privacy</h2>
        <ul className="to-list">
          <li>
            <b>Row-level security on every table:</b> a signed-in member reaches only their own
            household&rsquo;s rows.
          </li>
          <li>
            <b>Secrets typed into the app are write-only:</b> AI keys, statement passwords, PANs and
            tokens are saved in the database and never shown again.
          </li>
          <li>
            <b>Server-only keys:</b> the service key, the database password and the Gmail password
            live in Vercel (and GitHub for its jobs), never in the browser.
          </li>
          <li>
            <b>The scheduler&rsquo;s key:</b> the database calls the site with a random 64-character
            key that it made itself; the site checks it.
          </li>
          <li>
            <b>Encrypted backups:</b> age, with your public key; only your private key, kept off
            line, opens them.
          </li>
          <li>
            <b>Deployment Protection:</b> Vercel asks for a login on every address except your
            custom domain.
          </li>
          <li>
            <b>The template and households:</b> a privacy check before anything is published or
            sent; households never have access to your repository.
          </li>
          <li>
            <b>Logs:</b> counts, file names and dates only; never amounts, names or passwords.
          </li>
        </ul>
        <p className="small muted">
          Time limits on Vercel: 300 seconds for the jobs; 60 seconds for Settings, the monthly
          update and Sync bank rates.
        </p>
      </section>
    </div>
  );
}

/** A simple table: a header row, then rows whose first cell names the row. */
function Table({
  head,
  rows,
  hideHead = false,
}: {
  head: string[];
  rows: ReactNode[][];
  hideHead?: boolean;
}) {
  return (
    <div className="tablewrap">
      <table className="tbl">
        <thead className={hideHead ? 'to-sronly' : undefined}>
          <tr>
            {head.map((h, i) => (
              <th key={i} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) =>
                j === 0 ? (
                  <th key={j} scope="row">
                    {c}
                  </th>
                ) : (
                  <td key={j}>{c}</td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
