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

## Recommended: a separate template repository to share

GitHub grants access per repository, not per branch. Anyone given this repository can also read main, with this household's
data. So share a separate repository instead. Set it up once:

1. GitHub → **New repository**, for example `wealth-template`. Make it **private** and **empty** (no README, no licence).
2. In that repository: **Settings → General → Template repository**: tick it. Others can then use **Use this template**.
3. Make a token for the copy: GitHub → **Settings → Developer settings → Fine-grained tokens → Generate new token**.
   - _Repository access:_ only `wealth-template`.
   - _Permissions:_ **Contents: Read and write**.
4. In **this** repository: **Settings → Secrets and variables → Actions**.
   - Add the secret `TEMPLATE_TOKEN`: the token from step 3.
   - Add the variable `TEMPLATE_REPO`: for example `your-github-name/wealth-template`.
5. Run **Actions → Template sync → Run workflow** once. The template repository then gets the copy, and gets it again on every
   push to main.

Each household's Vercel project then imports `wealth-template` (DEPLOY.md, Step 1, choice A). The template repository is
overwritten on every sync: do not edit it directly.

## What reaches a household's site, and when

Nothing, until you deploy it. The template stays up to date with main by itself, but the copy's `apps/web/vercel.json` turns off
Vercel's automatic deploys (set by `TRANSFORM` in `config.mjs`). So a change to this app reaches the template within minutes, and
reaches a household's site only when you deploy it there (DEPLOY.md, Step 7): one household at a time, when you choose. That
deploy also brings that household's database up to date. This household's own site keeps deploying on every push to main.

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

Each copy's production deploy brings its own database up to date when its Vercel project has `SUPABASE_DB_PASSWORD`. A new
household's first deploy creates the whole empty database (`docs/runbooks/database-updates.md`). Without that setting,
`supabase/empty-database.sql` does the same by hand in the SQL Editor.
