# Family Wealth OS

A private wealth portal for one household: bank accounts, deposits, mutual funds, goals, loans and the daily summary e-mail,
in one place. Each household runs its own copy, with its own database.

This repository is the **template**: the full application and an empty database, with no household's data. It is made
automatically from the main project on every change. Do not edit it here; changes made here are overwritten. A site built
from it changes only when its owner deploys a new version (DEPLOY.md, Step 7).

**To set up a new household, follow [DEPLOY.md](DEPLOY.md).**

## What is inside

| Path                            | What it is                                                                               |
| ------------------------------- | ---------------------------------------------------------------------------------------- |
| `apps/web`                      | The website (Next.js), deployed on Vercel                                                |
| `packages/core`                 | The calculations: values, goals, tax and the daily summary                               |
| `packages/data`, `packages/ingest` | Reading and writing the database; reading bank e-mails, statements and spreadsheets   |
| `workers`                       | Jobs that GitHub Actions can run by hand                                                 |
| `supabase/empty-database.sql`   | The empty database in one file, for the Supabase SQL Editor; each deploy can do it instead (DEPLOY.md, Steps 3 and 4) |
| `supabase/migrations`           | The same database, one change per file: each production deploy applies the new ones     |
| `docs`                          | Guides to the settings and to each part of the app                                       |

## For developers

Node.js (the version in `.nvmrc`) and pnpm are needed.

```bash
pnpm install
cp .env.example apps/web/.env.local   # then fill in the Supabase values
pnpm --filter @fwos/web dev           # http://localhost:3000; /demo shows sample data without a database
pnpm test                             # unit tests
pnpm typecheck
```
