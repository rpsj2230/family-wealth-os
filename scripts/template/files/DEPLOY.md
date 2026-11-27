# Setting up Family Wealth OS for a new household

This copy of Family Wealth OS has the full application and an **empty database**. It holds no household's data. The examples
inside it use invented names.

**Who does what.** You, the maintainer, set up each household and update it when you choose. Each household gets its own
repository, website and database. It never gets access to your repositories, so it cannot take updates by itself: a new
version reaches it only when you send it (Step 7).

Setting up one household takes about 30 minutes, with three free accounts and no programming. The first deploy creates the
database by itself.

| Service                         | What it does                                   | Plan                                                                     |
| ------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------ |
| **Supabase**                    | The database and the sign-in                   | Free: two active projects per organisation                               |
| **Vercel**                      | Runs the website                               | Hobby is free, for personal use only. Use **Pro** for a paying client.   |
| **GitHub**                      | Holds the code; runs the optional nightly jobs | Free                                                                     |
| Gmail app password _(optional)_ | Sends the daily summary and the alerts         | Free                                                                     |
| An AI key _(optional)_          | Reads bank e-mails and statements              | OpenRouter, NVIDIA, Groq, Google Gemini or Anthropic; most have free use |

Keep the values you collect (addresses, keys, the database password) in a password manager. Never put them in the code or in a
chat.

---

## Step 1: Make the household's repository

1. On GitHub, choose **New repository**. Name it, for example, `wealth-sharma`, make it **Private**, and leave it **empty**
   (no README, licence or `.gitignore`). Make it under your own account: the button's token reaches one account's
   repositories only.
2. **The first time only: set up the Update a household button** in your main project. Everything is in GitHub; nothing goes
   in Vercel.
   1. Create a token: GitHub → your profile photo → **Settings → Developer settings → Personal access tokens →
      Fine-grained tokens → Generate new token**
      ([direct link](https://github.com/settings/personal-access-tokens/new)). Name it `Update a household` and give it an
      expiry date (renew it before then). **Resource owner:** your account. **Repository access:** **Only select
      repositories**, then the household's repository, never your main project. **Permissions:** **Contents: Read and
      write**. Generate it and copy it: GitHub shows it only once.
   2. Your main project → **Settings → Secrets and variables → Actions → Secrets → New repository secret**. Name:
      `HOUSEHOLDS_TOKEN`. Secret: the token.
3. **For every household, the first included:**
   1. Add its repository to the token: **Developer settings → Fine-grained tokens →** the token **→ Edit → Repository
      access**.
   2. Add a line for it to your main project's `HOUSEHOLDS` variable (**Settings → Secrets and variables → Actions →
      Variables**; the first time, **New repository variable** named `HOUSEHOLDS`): a short name, then the repository, for
      example `sharma your-github-name/wealth-sharma`.
4. Copy the template in: your main project → **Actions → Update a household → Run workflow**. Enter the name, untick
   **Preview**, and choose **Run workflow**.

The repository then holds the app and the empty database, and no data of anyone. Your own repositories stay private: the
household is never given access to them.

## Step 2: Create the Supabase project

1. Go to [supabase.com](https://supabase.com) and choose **New project**.
2. Give it a name, for example `wealth-sharma`. Choose **Generate a password**, then copy the **database password** and keep
   it safe: Step 3 needs it.
3. Choose the region nearest the household: **Mumbai** for India, **Singapore** for South-East Asia.
4. Wait about two minutes while the project is created.
5. Open **Project Settings → API Keys** and copy three values:
   - the **Project URL**, for example `https://abcdefghijklmnop.supabase.co`;
   - the **publishable** key (or the legacy `anon` key);
   - the **secret** key (or the legacy `service_role` key). It can open every record, so give it to nothing but Vercel.

## Step 3: Create the website on Vercel

1. Go to [vercel.com](https://vercel.com) and choose **Add New… → Project**, then import the household's repository from
   Step 1.
2. Set **Root Directory** to `apps/web`. The framework (Next.js) is detected by itself.
3. Under **Environment Variables**, add:

   | Name                             | Value                                                                        |
   | -------------------------------- | ---------------------------------------------------------------------------- |
   | `NEXT_PUBLIC_SUPABASE_URL`       | the Project URL                                                              |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY`  | the publishable (or `anon`) key                                              |
   | `SUPABASE_SERVICE_ROLE_KEY`      | the secret (or `service_role`) key; tick **Sensitive**                       |
   | `SUPABASE_DB_PASSWORD`           | the database password; tick **Sensitive**. Each deploy uses it to create and update the database |
   | `SMTP_USER` _(optional)_         | the Gmail address that sends the daily summary                               |
   | `SMTP_APP_PASSWORD` _(optional)_ | that Gmail account's app password; tick **Sensitive**                        |

4. Choose **Deploy**. (If no deployment starts, use **Deployments → Create Deployment** with the branch `main`.) The first
   build takes about three minutes. On the way, it creates the empty database: the build log
   shows `Database update: 77 of 77 changes to apply` and then `done` (the numbers grow as the app grows). Note the site's
   address, for example `https://wealth-sharma.vercel.app`.
5. Open **Settings → Functions → Function Region** and choose the region nearest the Supabase project (**Mumbai, bom1** for a
   Mumbai database). Then redeploy: **Deployments → ⋯ → Redeploy**.
6. Open the address in a private browser window. If Vercel asks you to log in, open **Settings → Deployment Protection** and
   make sure Vercel Authentication does not cover the production address, or add a custom domain (Step 8).

## Step 4: Check the database

In Supabase, open **SQL Editor → New query** and run:

```sql
select max(version) from supabase_migrations.schema_migrations;
```

It must show the version written at the top of [`supabase/empty-database.sql`](supabase/empty-database.sql).

**Without `SUPABASE_DB_PASSWORD`**, the deploy leaves the database alone, and you create it by hand instead. Open
`supabase/empty-database.sql` on GitHub, choose **Raw**, then select all and copy it. Paste it into a new query and choose
**Run**. After a few seconds it shows _Success. No rows returned_. The file is safe to run again: a second run changes nothing.

## Step 5: Sign-in settings in Supabase

1. **Authentication → URL Configuration:** set **Site URL** to the site's address, and add `https://<the address>/**` under
   **Redirect URLs**.
2. **Authentication → Sign In / Providers:** keep **Email** on, and turn **Allow new users to sign up** off. The app has no
   public sign-up: you make each login yourself (Step 6), so nobody else can make one.
3. **Authentication → Emails → SMTP Settings** _(recommended)_: turn on custom SMTP so password-reset e-mails reach everyone.
   Supabase's own sender reaches only the project's team, and only a few times an hour. For Gmail: host `smtp.gmail.com`, port
   `465`, user the Gmail address, password the app password.

## Step 6: First sign-in and the household

1. In Supabase, open **Authentication → Users → Add user → Create new user**. Enter the e-mail and a password, and tick **Auto
   Confirm User**. Make one login for each person who will use the app.
2. Open the site and sign in. The first screen asks for the household's name: enter it and choose **Create**. The app records
   its own address for its scheduler at this moment (**Settings → Connections → This app's web address**).
3. To let the second person in, use **Add your spouse** on the home page with the e-mail of the login you made for them.
4. Go through **Settings**: the people, the daily summary e-mail, and **Bank e-mails and AI** (add an AI key there). The
   `docs` folder explains each part, starting with [docs/SETTINGS.md](docs/SETTINGS.md).

The site is now ready. The scheduler in the database asks the site to read bank e-mails every four hours and to send the
summary each morning. Nothing else has to run for that.

## Step 7: Updating a household

Only you update a household, and only when you choose: for example, after a new version has run well on your own site.
Nothing reaches its repository or its site otherwise, and the household cannot fetch updates from your GitHub. Everything is
compared with the **template**, never with your main project.

1. **See how far behind it is.** In your main project on GitHub: **Actions → Update a household → Run workflow**. Enter the
   household's name (or `all`), leave **Preview** ticked, and choose **Run workflow**. The run's summary says, for each
   household, how many template updates it is behind, the date of its copy and of the newest template, and which database
   changes would come. Nothing is sent.
2. **Send it.** Run it again with **Preview** unticked. Only the newest template is sent. If the household's repository has
   changes that did not come from the template, it refuses and changes nothing.
3. **It goes live by itself.** The household's Vercel project deploys the new version. The deploy first brings the database
   up to date (every new change, or none), then puts the new version live. If a change cannot be applied, the build stops and
   the site keeps the version it had. The build log's `Database update:` lines say what happened
   ([docs/runbooks/database-updates.md](docs/runbooks/database-updates.md)).

Without `SUPABASE_DB_PASSWORD` in the household's Vercel project, the deploy leaves the database alone. Then, before step 2,
run the new `supabase/empty-database.sql` in the household's SQL Editor: only the new parts run, and no data is touched.

## Step 8: Optional extras

- **A custom domain** (for example `wealth.sharma.in`): Vercel → **Settings → Domains → Add**. Then set the address in Supabase
  (Step 5.1) and in the app (**Settings → Connections → This app's web address**). The steps are in
  [docs/runbooks/change-domain.md](docs/runbooks/change-domain.md).
- **GitHub jobs** that can be run by hand (read bank e-mails or fund statements now, refresh prices or rates). In the
  household's repository, open **Settings → Secrets and variables → Actions** and add:
  - _Variables:_ `SUPABASE_URL` (the Project URL) and `SUPABASE_PROJECT_REF` (its first part, before `.supabase.co`).
  - _Secrets:_ `SUPABASE_DB_PASSWORD`, `SUPABASE_SERVICE_ROLE_KEY`, `SMTP_USER` and `SMTP_APP_PASSWORD`.

## Step 9: Backups

1. On a computer, run `scripts/backup/make-key.sh`. Keep the private key it makes in a password manager: only it can open a
   backup.
2. In the household's repository, add the variable `BACKUP_AGE_PUBLIC_KEY` (the public key it printed), plus the variable
   `SUPABASE_PROJECT_REF` and the secret `SUPABASE_DB_PASSWORD` (Step 8).
3. The **Daily database backup** job then saves an encrypted copy every night in the repository's `backups` branch. Until the
   key is set, it is skipped. The details are in [docs/runbooks/backup-and-restore.md](docs/runbooks/backup-and-restore.md).

Supabase **Pro** also keeps daily backups for seven days.

## Step 10: The daily summary e-mail

1. In the Gmail account that will send it, turn on two-step verification, then make an app password
   (**Google Account → Security → App passwords**).
2. Put the address and the app password in Vercel as `SMTP_USER` and `SMTP_APP_PASSWORD` (Step 3.3), then redeploy.
3. In the app, open **Settings → Daily summary e-mail** and choose who receives it.

---

## If something goes wrong

| What you see                                                    | What to do                                                                                    |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| The build stops: `Database update: the database password was refused` | Check `SUPABASE_DB_PASSWORD` in Vercel (Step 3.3), then redeploy.                       |
| The build stops: `Database update: <file> failed`               | Nothing was changed and the site kept its version. Send the line to whoever maintains the template. |
| The button refuses: the repository has commits that did not come from the template | Someone changed the household's copy. Nothing was overwritten. Find out what changed before going on. |
| The site says it cannot reach the database                      | Check the three Supabase values in Vercel (Step 3.3), then redeploy.                          |
| Vercel asks for a login on the site's address                   | Step 3.6.                                                                                     |
| _Invalid login credentials_                                     | Make the login again with **Auto Confirm User** ticked (Step 6.1).                           |
| Password-reset e-mails never arrive                             | Custom SMTP (Step 5.3).                                                                       |
| Bank e-mails are not read, or no summary each morning           | **Settings → Connections:** the web address must be the site's own (Step 6.2).               |
| A page shows an error after an update | Without `SUPABASE_DB_PASSWORD`: run `supabase/empty-database.sql` in its SQL Editor (Step 7). |
