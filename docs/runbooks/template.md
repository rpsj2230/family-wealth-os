# The template: a clean copy of the app for other households

The `template` branch of this repository is the app without this household's data: the code, an empty database in one file
(`supabase/empty-database.sql`), and a step-by-step guide (`DEPLOY.md`). The examples in it use invented names. Its history
holds only template commits, never main's.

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

### Set up the button once

Everything is in GitHub; nothing goes in Vercel. Make the first household's empty repository first (DEPLOY.md, Step 1),
because the token has to name it.

1. **Create the token.** GitHub → your profile photo (top right) → **Settings** → **Developer settings** (bottom of the left
   menu) → **Personal access tokens → Fine-grained tokens → Generate new token**. Direct link:
   [github.com/settings/personal-access-tokens/new](https://github.com/settings/personal-access-tokens/new).
   - **Token name:** `Update a household`. **Expiration:** for example one year; note the date and renew it before then.
   - **Resource owner:** your account, the one that holds the households' repositories.
   - **Repository access:** **Only select repositories**, then the households' repositories. Never this repository.
   - **Permissions → Repository permissions → Contents: Read and write.**
   - **Generate token**, then copy it: GitHub shows it only once.
2. **Add the token to this repository.** **Settings → Secrets and variables → Actions → Secrets → New repository secret**.
   Name: `HOUSEHOLDS_TOKEN`. Secret: the token. Then **Add secret**.
3. **List the households.** Same page, **Variables → New repository variable**. Name: `HOUSEHOLDS`. Value: one line per
   household, a short name and then its repository:

   ```text
   sharma  your-github-name/wealth-sharma
   gupta   your-github-name/wealth-gupta
   ```

### For each new household

1. Make its empty private repository (DEPLOY.md, Step 1).
2. Add that repository to the token: **Developer settings → Fine-grained tokens →** the token **→ Edit → Repository
   access**, add it, then **Update**.
3. Add its line to `HOUSEHOLDS`: **Settings → Secrets and variables → Actions → Variables →** `HOUSEHOLDS` → edit.
4. Press the button with its name and **Preview** unticked: it makes the first copy.

Keep the households' repositories under your own account. A fine-grained token reaches the repositories of one account only.
For repositories under several accounts, a classic token with the `repo` scope is needed instead. It can write to every
repository you can, so keep it safe.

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
