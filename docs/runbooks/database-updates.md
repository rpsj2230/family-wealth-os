# Database updates on every deploy

Each production deploy on Vercel brings the site's database up to date before it builds the site. It applies the database
changes in `supabase/migrations` that the database does not have yet. A new, empty database gets all of them on its first
deploy. Nothing has to be pasted into the SQL Editor, and no GitHub job is needed.

## Turning it on

In Vercel, open the project → **Settings → Environment Variables** and add:

| Name                   | Value                                  | Environments   | Type      |
| ---------------------- | -------------------------------------- | -------------- | --------- |
| `SUPABASE_DB_PASSWORD` | the Supabase project's database password | **Production** | Sensitive |

Then redeploy (**Deployments → ⋯ → Redeploy**). The project is found from `NEXT_PUBLIC_SUPABASE_URL`, and the database through
Supabase's pooler in whichever region the project is in.

If the database password is unknown, set a new one in Supabase → **Project Settings → Database → Reset database password**.
Then update it here and anywhere else it is kept (the `SUPABASE_DB_PASSWORD` GitHub secret).

Instead of the password, `SUPABASE_DB_URL` may hold a full connection string: Supabase → **Connect → Session pooler**, with
the password filled in. It is needed only when the Supabase address is a custom domain.

## What it does on each deploy

`apps/web/scripts/db-update.mjs` runs before `next build` (the `build` script of `apps/web/package.json`):

1. It runs only for a **production** build. A preview build never touches the database, because its branch may hold changes
   that are not on main yet.
2. It connects, takes a lock so two deploys cannot update at once, and reads which changes the database already has. It reads
   them from `supabase_migrations.schema_migrations`, the table the Supabase command line and the GitHub job **Apply
   database migrations** use too, so all three agree.
3. It applies the missing changes **in one transaction**. If any of them fails, none is kept, the build stops, and the site
   stays on the version it had. The build log names the change that failed.

The build log shows one of these lines (search it for `Database update:`):

| Line                                           | Meaning                                                           |
| ---------------------------------------------- | ----------------------------------------------------------------- |
| `up to date (77 changes, through the ap-southeast-2 pooler, …)` | nothing to do                                     |
| `2 of 79 changes to apply …` then `done: …`    | it applied those, listed one per line                             |
| `off: set SUPABASE_DB_PASSWORD …`              | not turned on for this project                                    |
| `skipped: not a production build …`            | a preview build                                                   |
| `the database password was refused …`          | fix `SUPABASE_DB_PASSWORD`, then redeploy                         |
| `<file> failed: … Nothing was changed …`       | that change does not fit this database: fix it on main, redeploy |

It prints counts, file names and the pooler's region, never a password.

## When to switch it off

Set `DB_UPDATE` to `off` in Vercel to build without it, for example while the database is being restored. Set it back, or
delete it, afterwards. Outside Vercel, `DB_UPDATE=on` runs it by hand against `SUPABASE_DB_URL`:

```bash
DB_UPDATE=on SUPABASE_DB_URL='postgresql://…' node apps/web/scripts/db-update.mjs
```

## Without it

The same changes can still be applied in other ways, and every way records them in the same table:

- run `supabase/empty-database.sql` from the template in the SQL Editor;
- run the GitHub job **Apply database migrations**;
- run `supabase db push` from a computer.
