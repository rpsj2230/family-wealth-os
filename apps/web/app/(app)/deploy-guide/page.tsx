import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { PageHead } from '@/components/PageHead';
import { loadAccess } from '@/lib/data';
import './deploy-guide.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Deployment guide' };

/**
 * The maintainer's guide to the template and to other households: how the system fits together, setting up a household and
 * sending it updates. This page lives in this household's own app only: the template leaves it out (EXCLUDE in
 * scripts/template/config.mjs) and its menu entry with it (lib/owner-menu.ts), so no household's copy has it. The privacy check
 * would also stop the template if it ever got in: it names this household's repository.
 */
export default async function DeployGuide() {
  if ((await loadAccess()).role === 'emergency_viewer') redirect('/emergency');
  const repo =
    process.env.VERCEL_GIT_REPO_OWNER && process.env.VERCEL_GIT_REPO_SLUG
      ? `${process.env.VERCEL_GIT_REPO_OWNER}/${process.env.VERCEL_GIT_REPO_SLUG}`
      : 'rpsj2230/family-wealth-os';
  const gh = `https://github.com/${repo}`;
  const ref = /^https:\/\/([a-z0-9]{20})\.supabase\.(co|in)/.exec(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
  )?.[1];
  const link = {
    repo: gh,
    template: `${gh}/tree/template`,
    deployMd: `${gh}/blob/template/DEPLOY.md`,
    button: `${gh}/actions/workflows/update-household.yml`,
    sync: `${gh}/actions/workflows/template-sync.yml`,
    secrets: `${gh}/settings/secrets/actions`,
    variables: `${gh}/settings/variables/actions`,
    newToken: 'https://github.com/settings/personal-access-tokens/new',
    billing: 'https://github.com/settings/billing',
    supabase: ref
      ? `https://supabase.com/dashboard/project/${ref}`
      : 'https://supabase.com/dashboard',
    vercel: 'https://vercel.com/dashboard',
  };

  return (
    <div className="dg">
      <PageHead
        title="Deployment guide"
        subtitle="How this app, its template and other households fit together, how to set up a new household, and how to send it updates. This page is in your own app only: it is never copied to the template or to a household."
      />

      <nav className="card dg-toc" aria-label="On this page">
        <ol>
          <li>
            <a href="#how">How the system works</a>
          </li>
          <li>
            <a href="#new">Setting up a new household</a>
          </li>
          <li>
            <a href="#send">Sending changes to a household</a>
          </li>
          <li>
            <a href="#wrong">If something goes wrong</a>
          </li>
        </ol>
        <p className="small dg-links">
          <Ext href={link.repo}>Your repository</Ext> · <Ext href={link.template}>The template</Ext>{' '}
          · <Ext href={link.deployMd}>DEPLOY.md</Ext> ·{' '}
          <Ext href={link.button}>Update a household</Ext> ·{' '}
          <Ext href={link.sync}>Template sync</Ext> · <Ext href={link.supabase}>Supabase</Ext> ·{' '}
          <Ext href={link.vercel}>Vercel</Ext>
        </p>
      </nav>

      <section className="card" id="how" aria-labelledby="how-h">
        <h2 id="how-h">1. How the system works</h2>
        <p>
          Everything flows one way: <b>your project → the template → each household</b>. A household
          is only ever made and updated from the template, never from your project.
        </p>
        <ol className="dg-flow">
          <li>
            <b>Your project.</b> This app, its private GitHub repository (<code>{repo}</code>) and
            its Supabase database. Every push to <code>main</code> deploys this site, and the deploy
            brings the database up to date first: its build log says <code>Database update:</code>.
          </li>
          <li>
            <b>The template (blank).</b> The <code>template</code> branch of the same repository: a
            clean copy of the app with invented names, placeholders instead of your addresses, an
            empty database in one file (<code>supabase/empty-database.sql</code>) and the set-up
            guide (<code>DEPLOY.md</code>). The <b>Template sync</b> job rebuilds it after every
            push to <code>main</code>. A privacy check stops it, and nothing is published, if
            anything private is found. It has its own history, never your project&rsquo;s. This
            guide is not in it.
          </li>
          <li>
            <b>Households.</b> Each has its own GitHub, Supabase and Vercel accounts; you keep the
            logins. Its repository holds a copy of the template and changes only when you send it a
            new one with the <b>Update a household</b> button. It never gets access to your
            repository.
          </li>
        </ol>

        <h3>What reaches where</h3>
        <div className="tablewrap">
          <table className="tbl">
            <thead>
              <tr>
                <th scope="col">A change you make</th>
                <th scope="col">Your site</th>
                <th scope="col">The template</th>
                <th scope="col">A household</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Code: pages, calculations, fixes</th>
                <td>Deployed by itself</td>
                <td>Updated by itself</td>
                <td>Only when you send it</td>
              </tr>
              <tr>
                <th scope="row">Database: a new table or column</th>
                <td>Applied by the deploy</td>
                <td>Added to the empty database</td>
                <td>Applied by its own deploy, after you send it</td>
              </tr>
              <tr>
                <th scope="row">Your data, settings and documents</th>
                <td>Stay here</td>
                <td>Never</td>
                <td>Never</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h3>How the one-way flow is enforced</h3>
        <ul>
          <li>
            The <b>Update a household</b> button sends the <code>template</code> branch only. It
            refuses to send to your own repository.
          </li>
          <li>
            Before sending, it checks that the template shares no history with <code>main</code>,
            and runs the privacy check again on exactly what it would send. If either fails, nothing
            is sent.
          </li>
          <li>
            It refuses to update a household&rsquo;s repository that has anything not taken from the
            template, so nothing there is ever overwritten.
          </li>
          <li>
            Never copy, fork or connect your own repository for a household: start every household
            from the button (section 2).
          </li>
        </ul>

        <h3>What has to be in place</h3>
        <ul>
          <li>
            <b>GitHub Actions must be able to run.</b> The template sync, the Update a household
            button and your nightly backups all run there. GitHub stops them while your account has
            a billing problem: <Ext href={link.billing}>Settings → Billing and plans</Ext>.
          </li>
          <li>
            <b>
              <code>SUPABASE_DB_PASSWORD</code>
            </b>{' '}
            in each site&rsquo;s Vercel project (Production, Sensitive). Without it, a deploy leaves
            that site&rsquo;s database alone.
          </li>
        </ul>

        <h3>Where each key lives</h3>
        <div className="tablewrap">
          <table className="tbl">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Where</th>
                <th scope="col">Used for</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">
                  <code>NEXT_PUBLIC_SUPABASE_URL</code>, <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code>,{' '}
                  <code>SUPABASE_SERVICE_ROLE_KEY</code>
                </th>
                <td>Vercel, each site</td>
                <td>The site itself</td>
              </tr>
              <tr>
                <th scope="row">
                  <code>SUPABASE_DB_PASSWORD</code>
                </th>
                <td>
                  Vercel, each site (Production); and a GitHub secret of your repository, for your
                  own jobs
                </td>
                <td>Database updates on deploy; your backups and database jobs</td>
              </tr>
              <tr>
                <th scope="row">
                  <code>SMTP_USER</code>, <code>SMTP_APP_PASSWORD</code>
                </th>
                <td>Vercel, each site</td>
                <td>The daily summary e-mail</td>
              </tr>
              <tr>
                <th scope="row">
                  <code>HOUSEHOLDS</code>
                </th>
                <td>
                  A GitHub <Ext href={link.variables}>variable</Ext> of your repository
                </td>
                <td>The households the button knows: a short name and a repository per line</td>
              </tr>
              <tr>
                <th scope="row">
                  <code>HOUSEHOLD_TOKEN_&lt;NAME&gt;</code>
                </th>
                <td>
                  A GitHub <Ext href={link.secrets}>secret</Ext> of your repository, one per
                  household, made in that household&rsquo;s account
                </td>
                <td>The button: it can write to that household&rsquo;s repository only</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="card" id="new" aria-labelledby="new-h">
        <h2 id="new-h">2. Setting up a new household</h2>
        <p>
          About 30 minutes. Make the household&rsquo;s own GitHub, Supabase and Vercel accounts
          first, and keep their logins in your password manager. Vercel&rsquo;s free Hobby plan is
          for personal use: use Pro for a paying client. Supabase&rsquo;s free plan allows two
          active projects per organisation. The same steps, for sharing, are in{' '}
          <Ext href={link.deployMd}>DEPLOY.md</Ext>.
        </p>

        <h3>A. In the household&rsquo;s GitHub account</h3>
        <ol className="stepper">
          <li>
            <b>New repository</b>, for example <code>wealth-sharma</code>: <b>Private</b> and{' '}
            <b>empty</b> (no README, licence or <code>.gitignore</code>).
          </li>
          <li>
            Make its token: profile photo →{' '}
            <b>
              Settings → Developer settings → Personal access tokens → Fine-grained tokens →
              Generate new token
            </b>{' '}
            (<Ext href={link.newToken}>direct link</Ext>, while signed in to the household&rsquo;s
            account).
            <ul>
              <li>
                <b>Name:</b> <code>Update a household</code>. <b>Expiration:</b> for example one
                year; note the date and renew it before then.
              </li>
              <li>
                <b>Resource owner:</b> the household&rsquo;s account. <b>Repository access:</b>{' '}
                <b>Only select repositories</b>, then its repository.
              </li>
              <li>
                <b>Permissions → Repository permissions → Contents: Read and write.</b>
              </li>
              <li>
                <b>Generate token</b> and copy it: GitHub shows it only once.
              </li>
            </ul>
          </li>
        </ol>

        <h3>B. In your own GitHub repository</h3>
        <ol className="stepper">
          <li>
            <Ext href={link.secrets}>Secrets</Ext> → <b>New repository secret</b>. Name:{' '}
            <code>HOUSEHOLD_TOKEN_</code> and the household&rsquo;s short name in capitals, for
            example <code>HOUSEHOLD_TOKEN_SHARMA</code> (a <code>-</code> in the name becomes{' '}
            <code>_</code>). Secret: the token.
          </li>
          <li>
            <Ext href={link.variables}>Variables</Ext> → <code>HOUSEHOLDS</code> (the first time,{' '}
            <b>New repository variable</b>). Add a line: the short name, then the repository, for
            example <code>sharma sharma-family/wealth-sharma</code>.
          </li>
          <li>
            <Ext href={link.button}>Actions → Update a household → Run workflow</Ext>. Enter the
            name, untick <b>Preview</b>, and choose <b>Run workflow</b>. The household&rsquo;s
            repository now holds the app and the empty database, taken from the template.
          </li>
        </ol>

        <h3>C. In the household&rsquo;s Supabase account</h3>
        <ol className="stepper">
          <li>
            <b>New project.</b> A name, for example <code>wealth-sharma</code>;{' '}
            <b>Generate a password</b> and save it (the database password); the region nearest the
            household (Mumbai for India, Singapore for South-East Asia). Wait about two minutes.
          </li>
          <li>
            <b>Project Settings → API Keys:</b> copy the Project URL, the publishable (or{' '}
            <code>anon</code>) key and the secret (or <code>service_role</code>) key.
          </li>
        </ol>

        <h3>D. In the household&rsquo;s Vercel account</h3>
        <ol className="stepper">
          <li>
            Connect it to the household&rsquo;s GitHub account, then <b>Add New… → Project</b> and
            import the household&rsquo;s repository. <b>Root Directory:</b> <code>apps/web</code>.
          </li>
          <li>
            <b>Environment Variables</b> (Production; tick <b>Sensitive</b> for the secret ones):{' '}
            <code>NEXT_PUBLIC_SUPABASE_URL</code> (the Project URL),{' '}
            <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code> (the publishable key),{' '}
            <code>SUPABASE_SERVICE_ROLE_KEY</code> (the secret key),{' '}
            <code>SUPABASE_DB_PASSWORD</code> (the database password), and, for the daily e-mail,{' '}
            <code>SMTP_USER</code> and <code>SMTP_APP_PASSWORD</code>.
          </li>
          <li>
            <b>Deploy.</b> The first build takes about three minutes and creates the empty database:
            its log shows <code>Database update: … changes to apply</code>, then <code>done</code>.
          </li>
          <li>
            <b>Settings → Functions → Function Region:</b> the one nearest the Supabase project
            (Mumbai is <code>bom1</code>). Then <b>Deployments → ⋯ → Redeploy</b>.
          </li>
          <li>
            Open the site&rsquo;s address in a private window. If Vercel asks for a login,{' '}
            <b>Settings → Deployment Protection</b> must not cover the production address, or add a
            custom domain.
          </li>
        </ol>

        <h3>E. Back in Supabase: sign-in</h3>
        <ol className="stepper">
          <li>
            <b>Authentication → URL Configuration:</b> Site URL = the site&rsquo;s address; add{' '}
            <code>https://&lt;the address&gt;/**</code> to Redirect URLs.
          </li>
          <li>
            <b>Authentication → Sign In / Providers:</b> keep Email on; turn{' '}
            <b>Allow new users to sign up</b> off.
          </li>
          <li>
            <b>Authentication → Emails → SMTP Settings:</b> turn on custom SMTP so password resets
            reach everyone (Gmail: <code>smtp.gmail.com</code>, port <code>465</code>, the address
            and its app password).
          </li>
        </ol>

        <h3>F. The household&rsquo;s first sign-in</h3>
        <ol className="stepper">
          <li>
            <b>Authentication → Users → Add user → Create new user</b> for each person, with{' '}
            <b>Auto Confirm User</b> ticked.
          </li>
          <li>
            Open the site, sign in, enter the household&rsquo;s name and choose <b>Create</b>. The
            app records its own address for its scheduler.
          </li>
          <li>
            <b>Add your spouse</b> on the home page, for the second login. Then go through{' '}
            <b>Settings</b>: the people, the daily summary e-mail, and an AI key under{' '}
            <b>Bank e-mails and AI</b>.
          </li>
        </ol>

        <details className="disclose">
          <summary>G. Optional: a custom domain, nightly backups, the daily e-mail</summary>
          <ul>
            <li>
              <b>Custom domain:</b> the household&rsquo;s Vercel → <b>Settings → Domains → Add</b>;
              then the new address in Supabase (E.1) and in the app (
              <b>Settings → Connections → This app&rsquo;s web address</b>).
            </li>
            <li>
              <b>Nightly backup:</b> run <code>scripts/backup/make-key.sh</code> on a computer and
              keep the private key safe. In the household&rsquo;s repository, add the variable{' '}
              <code>BACKUP_AGE_PUBLIC_KEY</code> (the public key), the variable{' '}
              <code>SUPABASE_PROJECT_REF</code> (the first part of the Project URL) and the secret{' '}
              <code>SUPABASE_DB_PASSWORD</code>. The <b>Daily database backup</b> job then runs
              every night.
            </li>
            <li>
              <b>Daily e-mail:</b> a Gmail app password (Google Account → Security → App passwords),
              as <code>SMTP_USER</code> and <code>SMTP_APP_PASSWORD</code> in Vercel, then redeploy;
              recipients under <b>Settings → Daily summary e-mail</b>.
            </li>
          </ul>
        </details>

        <h3>H. Check before you hand it over</h3>
        <ul className="dg-check">
          <li>The site opens in a private window without a Vercel login.</li>
          <li>Each person can sign in.</li>
          <li>
            <b>Settings → Connections</b> shows the site&rsquo;s own address.
          </li>
          <li>
            Its latest build log says <code>Database update: up to date</code>.
          </li>
          <li>The button&rsquo;s Preview for it says it already has the newest template.</li>
        </ul>
      </section>

      <section className="card" id="send" aria-labelledby="send-h">
        <h2 id="send-h">3. Sending changes to a household</h2>
        <p>
          Your changes reach the template by themselves. A household gets them only when you send
          them, one household at a time. Send after a change has run well on your own site.
        </p>
        <ol className="stepper">
          <li>
            <b>Check that the template has your change.</b>{' '}
            <Ext href={link.sync}>Actions → Template sync</Ext>: the newest run is green, and the{' '}
            <Ext href={link.template}>template</Ext>&rsquo;s newest commit says{' '}
            <code>Template: main at …</code> with your latest commit. If the privacy check stopped
            it, the run names the file; nothing was published until it is fixed.
          </li>
          <li>
            <b>Preview.</b>{' '}
            <Ext href={link.button}>Actions → Update a household → Run workflow</Ext>. Enter the
            household&rsquo;s name (or <code>all</code>), leave <b>Preview</b> ticked, and choose{' '}
            <b>Run workflow</b>. Open the run: for each household it says how many template updates
            it is behind, the date of its copy and of the newest template, and which database
            changes would come. Nothing is sent.
          </li>
          <li>
            <b>Send.</b> Run it again with <b>Preview</b> unticked. Each household&rsquo;s result
            says <code>Done</code>, or why it was not sent.
          </li>
          <li>
            <b>Watch it go live.</b> In the household&rsquo;s Vercel: <b>Deployments</b> → the
            newest → <b>Build Logs</b>. It shows <code>Database update:</code> (the changes applied,
            or up to date), then <b>Ready</b>. Open the household&rsquo;s site.
          </li>
          <li>
            <b>If you need to go back.</b> In the household&rsquo;s Vercel: <b>Deployments</b> → the
            previous one → <b>Instant Rollback</b>. That puts the earlier version live. Database
            changes stay: they only add, so the earlier version works with them.
          </li>
        </ol>
      </section>

      <section className="card" id="wrong" aria-labelledby="wrong-h">
        <h2 id="wrong-h">If something goes wrong</h2>
        <div className="tablewrap">
          <table className="tbl">
            <thead>
              <tr>
                <th scope="col">What you see</th>
                <th scope="col">What to do</th>
              </tr>
            </thead>
            <tbody>
              <Row see="Template sync failed: the privacy check found something">
                The run names the file and the kind of finding, never the text. Nothing was
                published. Have it fixed on <code>main</code> (an invented value in place of a real
                one), then push again.
              </Row>
              <Row see="The button: “No token for …” or “Cannot reach …”">
                That household&rsquo;s token is missing, expired or not allowed to write to its
                repository. Make a new one in the household&rsquo;s GitHub account (2.A) and replace
                its <code>HOUSEHOLD_TOKEN_…</code> secret.
              </Row>
              <Row see="The button: “has commits that did not come from the template”">
                Someone changed the household&rsquo;s repository. Nothing was overwritten. Find out
                what changed before you send anything.
              </Row>
              <Row see="The button: “shares history with main” or “found something private”">
                The template is not as it should be, so nothing was sent. Rebuild it from{' '}
                <code>main</code> (Template sync, or <code>scripts/template/sync.sh</code>).
              </Row>
              <Row see="A household’s build stops: “Database update: … failed”">
                Nothing was changed, and its site kept the version it had. The change has to be
                fixed on <code>main</code> and sent again.
              </Row>
              <Row see="“Database update: the database password was refused”">
                Replace <code>SUPABASE_DB_PASSWORD</code> in that Vercel project, then redeploy.
              </Row>
              <Row see="“Database update: off”">
                That Vercel project has no <code>SUPABASE_DB_PASSWORD</code>. Add it, or run{' '}
                <code>supabase/empty-database.sql</code> in its SQL Editor.
              </Row>
              <Row see="A job did not start: a billing message">
                GitHub runs no job until <Ext href={link.billing}>Billing and plans</Ext> is in
                order.
              </Row>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function Ext({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

function Row({ see, children }: { see: string; children: ReactNode }) {
  return (
    <tr>
      <th scope="row">{see}</th>
      <td>{children}</td>
    </tr>
  );
}
