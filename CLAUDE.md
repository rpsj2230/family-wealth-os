# Notes for Claude sessions on this repository

**Start with `docs/HANDOVER.md`:** where things stand, what is pending (including what to do when Vercel is back, expected
31 Dec 2026) and how to check the state. Keep it up to date when something changes.

## The template branch must follow main

The `template` branch is the clean copy of the app for other households: the code, `supabase/empty-database.sql` and
`DEPLOY.md`, with none of this household's data (see `docs/runbooks/template.md`). The **Template sync** GitHub job rebuilds it
on every push to main.

After every push to main, check that job. If it did not run (for example, GitHub Actions refused to start it), run the same
sync by hand from the up-to-date main checkout:

```bash
scripts/template/sync.sh
```

If its leak check stops the sync, fix the finding on main (an invented value in place of a real one), or adjust
`scripts/template/config.mjs`. Never publish the template around the check.

## Database changes reach the database on deploy

A production deploy on Vercel applies the new files in `supabase/migrations` before it builds the site, when the project has
`SUPABASE_DB_PASSWORD` (`apps/web/scripts/db-update.mjs`, `docs/runbooks/database-updates.md`). A migration that fails stops
the build and changes nothing, so check the deploy's build log (`Database update:` lines) after pushing a migration.

## Households' own repositories

Each household has its own GitHub, Supabase and Vercel accounts (the user keeps their logins). The user updates a household with
the **Update a household** button (`.github/workflows/update-household.yml`), which reaches its repository with a token made
in the household's own account (secret `HOUSEHOLD_TOKEN_<NAME>` here): Preview shows how far it is behind the template, then
a run without Preview sends it. Never push to a household's repository yourself
unless the user asks for that household in this conversation. Never give a household access to this repository or to a
template repository.

## When a deploy does not update the database

If a deploy's build log says `Database update: off` (its Vercel project has no `SUPABASE_DB_PASSWORD`), that deploy left the
database alone. After pushing a migration to such a project, give the user the SQL to run in the Supabase SQL Editor: the new
migration wrapped by `scripts/db/migrations.mjs` (`upgradeSql`), which applies only what is missing and is safe to run twice.

## The one-way flow, and what stays in this app only

This project → the template (blank) → each household; a household is only ever made and updated from the template. Never
create or update a household from `main`, and never weaken the checks in `scripts/template/push-to-client.sh` (no shared
history with main; the privacy check on exactly what is sent). The deployment guide (`apps/web/app/(app)/deploy-guide`) and the technical overview
(`apps/web/app/(app)/tech-overview`), with their menu entries in `apps/web/lib/owner-menu.ts`, are for this app only: keep them
in `EXCLUDE` in `scripts/template/config.mjs`, with the empty `owner-menu.ts` in `scripts/template/files`. When the flow or the
steps change, update the guide, `DEPLOY.md` and `docs/runbooks/template.md` together; when the architecture, a service or a
library changes, update the technical overview.

## GitHub workflows: only these eight

`ci`, `backup` (nightly), `restore-drill` (monthly), `template-sync`, `update-household`, `digest` (a test send by hand),
`rates` (a refresh by hand) and `while-site-down` (the fallback below). The site itself reads the bank e-mails and fund
statements, refreshes prices, sends the daily summary and updates the database on deploy. The one-off repairs and investigations were retired on 27 Nov 2026 (their code is
still in `workers/`, and every old workflow is in the git history). A workflow made for a one-off job is removed again once the
job is done.

**The fallback when the site is down** (`while-site-down`, this app only, not in the template; kept permanently at the user's
request since Vercel paused the site in December 2026): every 4 hours and each morning it asks the site's health check, and only
when the site does not answer it runs the bank e-mails, the fund statements and the morning job on GitHub (the same code,
`workers/src`), with the inactivity alert in log-only mode. It does the same when the health check answers
`"background":"paused"` (the server-time guard at its stop level; the inactivity alert then runs for real). Running alongside the site never takes anything in twice. By hand, it
also runs the Google Sheet sync (preview or write; `workers/src/sheet-sync.ts`, the same figures as the app via
`apps/web/lib/sheet-sync-build.ts`).

**Pending since 2 Dec 2026:** the lower-server-work changes (833686c onwards) were pushed while Vercel had paused the site and reach
Vercel with the first deploy after it is back (expected 31 Dec 2026): push to main, check the deploy is READY and its
`Database update:` line (one change to apply, the server-time guard), then CI and Template sync. Then remind the user to sign in once on the real site, so the inactivity
alert's clock restarts, and remove this note.

## The server-time guard

The site counts the processor time it uses on Vercel and holds its own background work back at three levels (alert, slow, stop;
`docs/HANDOVER.md` 5.11, migration `20261207000200_server_time_guard`). Every number is in **Settings → Connections → Server time**,
none in code. Keep these true when changing it: pages, sign-in and buttons are never blocked; a guard that cannot be read holds
nothing back; the tables `cpu_guard_settings` and `cpu_guard_usage` carry no data-version trigger (adding time must not empty
the pages' cache); the GitHub jobs and the Codespace are never counted or paused.

## The Codespaces viewer

`.devcontainer` runs this app in the user's own GitHub Codespace (private to their GitHub login) for when the site on Vercel is
down; `.devcontainer/README.md` says how to open it. It can stay: Vercel ignores it, and it is not in the template's `INCLUDE`. It
sets `SERVER_ACTIONS_ALLOWED_ORIGINS` (read in `apps/web/next.config.ts`) so a form posted at `*.app.github.dev` is accepted; never
set that variable on Vercel. It never runs the database update or the scheduled jobs.

