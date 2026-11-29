# Family Wealth OS

This household's private wealth portal: accounts, deposits, funds, goals, loans and the daily summary e-mail. The site runs on
Vercel, with its data in Supabase. Every push to `main` deploys it, and the deploy brings the database up to date first
([database updates](docs/runbooks/database-updates.md)).

## Other households

Everything flows one way: this project → the template (blank) → each household. The full guide is in the app: **More tools →
Deployment guide**, with **More tools → Technical overview** for the architecture and the technology (both in this app
only).

- **The template:** the `template` branch is a clean copy of this app, with an empty database and none of this household's
  data. It follows `main` by itself ([how it works](docs/runbooks/template.md)).
- **A new household:** follow [DEPLOY.md on the template branch](../../blob/template/DEPLOY.md).
- **Updating a household:** [Actions → Update a household](../../actions/workflows/update-household.yml). Run it with
  **Preview** first to see how far the household is behind the template, then again without Preview to send the update.
- **Adding a household to that button:** [the steps](docs/runbooks/template.md#each-households-accounts-and-token). Each
  household has its own GitHub account; a token made there goes into this repository as a secret.

## Runbooks

- [The template and households](docs/runbooks/template.md)
- [Database updates on every deploy](docs/runbooks/database-updates.md)
- [Backup and restore](docs/runbooks/backup-and-restore.md)
- [Changing the domain](docs/runbooks/change-domain.md)
