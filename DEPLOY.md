# Setting up Family Wealth OS for a new household

This copy of Family Wealth OS has the full application and an **empty database**. It holds no household's data. The examples
inside it use invented names.

Setting up one household takes about 45 minutes. You need three free accounts and no programming.

| Service                         | What it does                                       | Plan                                                                    |
| ------------------------------- | -------------------------------------------------- | ----------------------------------------------------------------------- |
| **Supabase**                    | The database and the sign-in                       | Free: two active projects per organisation                              |
| **Vercel**                      | Runs the website                                   | Hobby is free, for personal use only. Use **Pro** for a paying client.  |
| **GitHub**                      | Holds the code; runs the optional nightly jobs     | Free                                                                    |
| Gmail app password _(optional)_ | Sends the daily summary and the alerts             | Free                                                                    |
| An AI key _(optional)_          | Reads bank e-mails and statements                  | OpenRouter, NVIDIA, Groq, Google Gemini or Anthropic; most have free use |

Keep the values you collect (addresses, keys, the database password) in a password manager. Never put them in the code or in a
chat.

---

## Step 1: Choose where the site's code comes from

**A. Straight from the template (recommended).** The household's site is built from the template repository. Every update of
the template reaches the site by itself. Use this when you look after the site for the household.

**B. A copy owned by the household.** Open the template repository on GitHub, then **Use this template → Create a new
repository** (private). The household owns that copy and takes updates when it chooses (see _Updating a site_ below). Use this
when the household must hold its own code.

> A site built from the `template` branch of the original repository works too. Vercel builds the main branch first, so
> switch the project's production branch to `template` (Vercel → Settings → Environments → Production → Branch Tracking)
> before you share the address.

## Step 2: Create the Supabase project

1. Go to [supabase.com](https://supabase.com) and choose **New project**.
2. Give it a name, for example `wealth-sharma`. Choose **Generate a password**, then copy the database password and keep it
   safe.
3. Choose the region nearest the household: **Mumbai** for India, **Singapore** for South-East Asia.
4. Wait about two minutes while the project is created.
5. Open **Project Settings → API Keys** and copy three values:
   - the **Project URL**, for example `https://abcdefghijklmnop.supabase.co`;
   - the **publishable** key (or the legacy `anon` key);
   - the **secret** key (or the legacy `service_role` key). It can open every record, so share it with nothing but Vercel.

## Step 3: Create the empty database

1. In Supabase, open **SQL Editor → New query**.
2. Open [`supabase/empty-database.sql`](supabase/empty-database.sql) in this repository on GitHub, choose **Raw**, then
   select all and copy it.
3. Paste it into the query, then choose **Run**. After a few seconds it shows _Success. No rows returned_.
4. To check it, run this query. It must show the version written at the top of `empty-database.sql`:

   ```sql
   select max(version) from supabase_migrations.schema_migrations;
   ```

The file has every table, rule and function the app needs, and no data. It is safe to run again: a second run changes nothing.

## Step 4: Create the website on Vercel

1. Go to [vercel.com](https://vercel.com) and choose **Add New… → Project**, then import the repository from Step 1.
2. Set **Root Directory** to `apps/web`. The framework (Next.js) is detected by itself.
3. Under **Environment Variables**, add:

   | Name                            | Value                                                     |
   | ------------------------------- | --------------------------------------------------------- |
   | `NEXT_PUBLIC_SUPABASE_URL`      | the Project URL                                           |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | the publishable (or `anon`) key                           |
   | `SUPABASE_SERVICE_ROLE_KEY`     | the secret (or `service_role`) key; tick **Sensitive**    |
   | `SMTP_USER` _(optional)_        | the Gmail address that sends the daily summary            |
   | `SMTP_APP_PASSWORD` _(optional)_ | that Gmail account's app password; tick **Sensitive**    |

4. Choose **Deploy**. The first build takes about three minutes. Note the site's address, for example
   `https://wealth-sharma.vercel.app`.
5. Open **Settings → Functions → Function Region** and choose the region nearest the Supabase project (**Mumbai, bom1** for a
   Mumbai database). Then redeploy: **Deployments → ⋯ → Redeploy**.
6. Open the address in a private browser window. If Vercel asks you to log in, open **Settings → Deployment Protection** and
   make sure Vercel Authentication does not cover the production address, or add a custom domain (Step 8).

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

## Step 7: Updating a site

**Code.** With choice A, every update of the template is built and goes live by itself. With choice B, the household's
repository takes updates when you copy the template into it again (or use **Sync fork** if it was made as a fork).

**Database.** When an update changes the database, its message in the template's history says so (_database changes: run
supabase/empty-database.sql again_). Open that household's **SQL Editor** and run the new
[`supabase/empty-database.sql`](supabase/empty-database.sql) as in Step 3. Only the new parts run; everything already there is
skipped, and no data is touched. Do it soon after the update: until then, a page that needs the new part may show an error.

To see whether a household's database is up to date, run the check from Step 3.4 and compare it with the version at the top of
the file.

## Step 8: Optional extras

- **A custom domain** (for example `wealth.sharma.in`): Vercel → **Settings → Domains → Add**. Then set the address in Supabase
  (Step 5.1) and in the app (**Settings → Connections → This app's web address**). The steps are in
  [docs/runbooks/change-domain.md](docs/runbooks/change-domain.md).
- **GitHub jobs** (choice B only). In the household's repository, open **Settings → Secrets and variables → Actions** and add:
  - _Variables:_ `SUPABASE_URL` (the Project URL), `SUPABASE_PROJECT_REF` (its first part, before `.supabase.co`) and
    `SUPABASE_PUBLISHABLE_KEY`.
  - _Secrets:_ `SUPABASE_DB_PASSWORD`, `SUPABASE_SERVICE_ROLE_KEY`, `SMTP_USER` and `SMTP_APP_PASSWORD`.

  The **Apply database migrations** job then brings the database up to date on every update by itself, and **Keep Supabase
  awake** stops a free project from pausing.

## Step 9: Backups

- **Choice B:** run `scripts/backup/make-key.sh` on a computer, commit the `scripts/backup/PUBLIC_KEY` it writes, and keep the
  private key in a password manager. The **Daily database backup** job then saves an encrypted copy every night in the
  `backups` branch. The details are in [docs/runbooks/backup-and-restore.md](docs/runbooks/backup-and-restore.md).
- **Choice A:** Supabase **Pro** keeps daily backups for seven days. You can also give the household a repository of its own
  (choice B) just for the nightly backup.

## Step 10: The daily summary e-mail

1. In the Gmail account that will send it, turn on two-step verification, then make an app password
   (**Google Account → Security → App passwords**).
2. Put the address and the app password in Vercel as `SMTP_USER` and `SMTP_APP_PASSWORD` (Step 4.3), then redeploy.
3. In the app, open **Settings → Daily summary e-mail** and choose who receives it.

---

## If something goes wrong

| What you see                                          | What to do                                                                                                    |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| The SQL Editor shows an error in Step 3               | Nothing was changed. Check that the whole file was pasted (it is long), then run it again.                   |
| The site says it cannot reach the database            | Check the three Supabase values in Vercel (Step 4.3), then redeploy.                                         |
| Vercel asks for a login on the site's address         | Step 4.6.                                                                                                     |
| _Invalid login credentials_                           | Make the login again with **Auto Confirm User** ticked (Step 6.1).                                           |
| Password-reset e-mails never arrive                   | Custom SMTP (Step 5.3).                                                                                       |
| Bank e-mails are not read, or no summary each morning | **Settings → Connections:** the web address must be the site's own (Step 6.2).                               |
| A page shows an error after an update                 | Run `supabase/empty-database.sql` again (Step 7).                                                             |
