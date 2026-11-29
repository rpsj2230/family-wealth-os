# The template: a clean copy of the app for other households

The `template` branch of this repository is the app without this household's data: the code, an empty database in one file
(`supabase/empty-database.sql`), and a step-by-step guide (`DEPLOY.md`). The examples in it use invented names. Its history
holds only template commits, never main's.

## The one-way flow

Everything flows one way: **this project (`main`) → the template (blank) → each household**. A household is only ever made
and updated from the template, never from this project. The tools enforce it:

- The **Update a household** button (and `scripts/template/push-to-client.sh`) sends the `template` branch only, and refuses
  to send to this repository.
- Before sending, it checks that the template shares no history with `main` (the template branch has a history of its own),
  and runs the privacy check again on exactly what it would send. If either fails, nothing is sent, even if someone wrote to
  the template branch by hand.
- It refuses to update a household's repository that has commits not taken from the template, so nothing there is ever
  overwritten, and a repository started any other way cannot be updated by it.

Never copy, fork or connect this repository for a household: start every household with the button.

## How it stays up to date

On every push to main, the GitHub job **Template sync** (`.github/workflows/template-sync.yml`) does four things:

1. **Builds** the copy (`scripts/template/build.mjs`). It copies only the paths listed in `scripts/template/config.mjs`,
   swaps names and this household's addresses for invented ones, and makes `supabase/empty-database.sql` from the migrations.
2. **Checks** it (`scripts/template/leak-check.mjs`). It looks for names, this household's project, domain and GitHub account,
   keys, tokens, PANs and personal e-mail addresses. If anything is found, the job stops and **nothing is published**. The log
   names only the file and the kind of finding, never the text.
3. **Commits** it to the `template` branch. A commit that adds database changes says so in its message, so whoever runs a
   household's site knows to run `empty-database.sql` again.
4. **Copies** it to a separate template repository, when one is set up (below).

The job needs GitHub Actions. While Actions cannot run (for example, while billing is blocked), run the same thing by hand:

```bash
scripts/template/sync.sh            # build, check, commit and push the template branch
scripts/template/sync.sh --dry-run  # build and check only; prints where the copy is
```

## Setting up and updating a household

Each household gets a private repository of its own, which you make and update. It never gets access to this repository, so
it cannot fetch anything from it, and nothing is ever pushed to it by itself. Everything is compared with the **template**
branch, never with main.

**The button:** **Actions → Update a household → Run workflow** (`.github/workflows/update-household.yml`).

- **Preview** (ticked by default): for the household named (or `all`), how many template updates it is behind, the date of
  its copy and of the newest template, and which database changes would come. Nothing is sent. The run's summary page shows it.
- **Preview unticked:** sends the newest template. It copies only the template (never main), and it refuses, changing
  nothing, if the household's repository has commits that did not come from the template. For an empty repository it makes
  the first copy, so a new household starts the same way.
- **Then, in the household's repository:** its Vercel project deploys the new version, and the deploy brings its database
  up to date (`docs/runbooks/database-updates.md`). A branch named `template` never deploys by itself anywhere: the copy's
  `apps/web/vercel.json` says so (`TRANSFORM` in `config.mjs`).

### Each household's accounts and token

Each household has its own GitHub, Supabase and Vercel accounts, and you keep their logins. Its repository is in its own
GitHub account, so the button reaches it with a token made **in that account**, which can write to that one repository
only. The token is kept in this repository as a secret, where the household cannot see it. Everything is in
GitHub; nothing goes in Vercel.

**For each new household:**

1. **In the household's GitHub account:** make its empty private repository (DEPLOY.md, Step 1).
2. **Still in that account, make the token:** profile photo → **Settings → Developer settings → Personal access tokens →
   Fine-grained tokens → Generate new token**
   ([direct link](https://github.com/settings/personal-access-tokens/new)).
   - **Name:** `Update a household`. **Expiration:** for example one year; note the date and renew it before then.
   - **Resource owner:** the household's account. **Repository access:** **Only select repositories**, then its repository.
   - **Permissions → Repository permissions → Contents: Read and write.**
   - **Generate token**, then copy it: GitHub shows it only once.
3. **In your own account, in this repository:** **Settings → Secrets and variables → Actions**.
   - **Secrets → New repository secret:** `HOUSEHOLD_TOKEN_` and the household's short name in capitals (`HOUSEHOLD_TOKEN_SHARMA`
     for `sharma`; a `-` in the name becomes `_`). Secret: the token.
   - **Variables →** `HOUSEHOLDS` (the first time, **New repository variable**): add its line, the short name and then the
     repository:

     ```text
     sharma  sharma-family/wealth-sharma
     gupta   gupta-home/wealth-gupta
     ```

4. Press the button with its name and **Preview** unticked: it makes the first copy.

**When a token expires**, the button says so for that household (`Cannot reach …`): make a new token in the household's
account and replace its secret here (the pencil icon next to `HOUSEHOLD_TOKEN_…`).

Households whose repositories are all under one account may share one token instead: the secret `HOUSEHOLDS_TOKEN`, used
for any household that has no `HOUSEHOLD_TOKEN_<NAME>` of its own.

The button runs on GitHub Actions, like the template sync. Without GitHub, the same is one line from a computer:
`scripts/template/push-to-client.sh <owner>/<repository> [--dry-run]`.

## Optional: a copy of the template in a separate repository

The sync can also push the template to the `template` branch of a separate repository of your own, for example to start new
households from it. Never give a household access to it: it holds every update, and a household is updated only by you.

1. GitHub → **New repository**, for example `wealth-template`: **private** and **empty** (no README, no licence).
2. Make a token for the copy: GitHub → **Settings → Developer settings → Fine-grained tokens → Generate new token**, with
   access to that repository only and **Contents: Read and write**.
3. In **this** repository: **Settings → Secrets and variables → Actions**: the secret `TEMPLATE_TOKEN` (the token) and the
   variable `TEMPLATE_REPO` (for example `your-github-name/wealth-template`).
4. Run **Actions → Template sync → Run workflow** once. That repository is overwritten on every sync: do not edit it.

## When the leak check stops the sync

The log lists each file and what kind of thing was found in it. Then:

- **A name or a real-looking value in a test or an example:** change it on main to an invented one (preferred), or add the name
  to `NAMES` in `scripts/template/config.mjs`.
- **A new file or folder that should not be shared at all:** add it to `EXCLUDE` in `config.mjs`.
- **A new top-level folder or file that should be shared:** add it to `INCLUDE`. Nothing outside `INCLUDE` is ever copied.

Then push again, or run `scripts/template/sync.sh`.

## What is left out

Everything not listed in `INCLUDE`. That covers this household's documents (the workbook analysis, the plan, the user guide,
the needs list), the by-hand jobs that fix this household's own records, the workbook tool, this household's backup key, and
`scripts/template` itself. `README.md` and `DEPLOY.md` come from `scripts/template/files`. The RP logo stays: it is the
brand of every copy.

## The database of each copy

A household's production deploy brings its own database up to date when its Vercel project has `SUPABASE_DB_PASSWORD`. A new
household's first deploy creates the whole empty database (`docs/runbooks/database-updates.md`). Without that setting,
`supabase/empty-database.sql` does the same by hand in the SQL Editor.

## The deployment guide and the technical overview in the app

**More tools → Technical overview** (`/tech-overview`) shows how the app is built: two architecture drawings, the schedules,
the technology, every outside service and library. It stays in this app only, like the guide.

**More tools → Deployment guide** (`/deploy-guide`) explains all of this inside the app: how the system works, setting up a
household, and sending it updates. It exists in this household's own app only. The template leaves out the page and its menu
entry (`EXCLUDE` in `config.mjs`; the template gets an empty `apps/web/lib/owner-menu.ts`), and the privacy check would stop the
template if the page ever got in, because it names this repository.
