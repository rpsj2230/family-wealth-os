# Family Wealth OS

This household's private wealth portal: accounts, deposits, funds, goals, loans and the daily summary e-mail. The site runs on
Vercel, with its data in Supabase. Every push to `main` deploys it, and the deploy brings the database up to date first
([database updates](docs/runbooks/database-updates.md)).

## Other households

- **The template:** the `template` branch is a clean copy of this app, with an empty database and none of this household's
  data. It follows `main` by itself ([how it works](docs/runbooks/template.md)).
- **A new household:** follow [DEPLOY.md on the template branch](../../blob/template/DEPLOY.md).
- **Updating a household:** [Actions → Update a household](../../actions/workflows/update-household.yml). Run it with
  **Preview** first to see how far the household is behind the template, then again without Preview to send the update.
- **Setting up that button (once):** [the steps](docs/runbooks/template.md#set-up-the-button-once). It needs a token, a
  secret and a variable, all in GitHub.

## Runbooks

- [The template and households](docs/runbooks/template.md)
- [Database updates on every deploy](docs/runbooks/database-updates.md)
- [Backup and restore](docs/runbooks/backup-and-restore.md)
- [Changing the domain](docs/runbooks/change-domain.md)
