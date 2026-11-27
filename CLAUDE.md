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
