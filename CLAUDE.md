# Notes for Claude sessions on this repository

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
