# Handover: Family Wealth OS

**Last updated: 1 January 2027.** For any new Claude session on this repository: read this file first, then `CLAUDE.md` (the
standing rules). Check the current state with the commands in section 3 before acting, do the pending work in section 2, and
update this file (date, state, pending list) whenever something changes, so the next session can continue from here.

This file is for this app only: it is not in the template's `INCLUDE`, so no household's copy gets it.

---

## 1. Where things stand

**1 Jan 2027: Vercel has restored the site** (the fallback's runs of 31 Dec 16:31 UTC and later log "The site is up"). The commit that
adds this note is the push that deploys everything waiting since `833686c`, with the database change
`20261207000200_server_time_guard`. Until the checks in 2.1 step 3 are confirmed, the table below describes the state before it.


| Area | State |
|---|---|
| **The site on Vercel** | **Paused by Vercel** since about 1 Dec 2026: the free Hobby plan's monthly allowance was used up (the account's three projects, `family-wealth-os`, `career-agent` and `creator-engine`, share it). The site's health check answers `402`. The user expects it back when the allowance resets, **31 Dec 2026**. |
| **What Vercel runs** | The deploy of `6e1d746` (29 Nov). Everything pushed since (from `833686c`, 2 Dec) has **not** reached Vercel: pushes made while the site is paused never build. See 2.1. |
| **Scheduled jobs** | Running on GitHub through the fallback **Jobs while the site is down** (`.github/workflows/while-site-down.yml`): bank e-mails and fund statements every 4 hours, fund prices and the daily summary e-mail each morning. Every run since 3 Dec succeeded; GitHub's own timer often starts them hours late (the morning job of 8 Dec started almost 11 hours late, and on 9 Dec it had not started 6½ hours after its time and was started by hand; see "A punctual fallback" in 2.2). |
| **The app for the user** | The **Codespaces viewer** (`.devcontainer`, `.devcontainer/README.md`): the user opens the app in their own GitHub Codespace while the site is down. |
| **Google Sheet** | The tab **Dec 2026** was created and filled on 4 Dec from GitHub, and its notes corrected (see 5.4). A preview afterwards showed all 91 rows matching the app. |
| **GitHub Actions** | Working. The repository is **public** (the user's decision of 31 Dec 2026), so nothing personal may go into a commit, a log or a pull request. The jobs were refused from 23 to 25 Dec 2026 (billing) and have run since. The weekly CI run fails since 14 Dec: `pnpm audit` (`unzipper`, `domutils`), and two tablet tests in `tax-now.spec.ts`. |
| **Database** | Supabase (free plan), up to date with every migration on `main` (78, newest `20261207000100_fund_entry_keeps_estimates`, applied on 7 Dec from GitHub; see 5.9). **One migration is waiting:** `20261207000200_server_time_guard` (the 79th, see 5.11) reaches the database with the first deploy after Vercel is back (2.1). |

## 2. To do

### 2.0 Waiting for the user: one IDFC alert in Inbox → To review

One IDFC debit alert of 7 Dec waits in the app under **Inbox → To review** (no single account matched its last four digits): the
user chooses the account there. Each bank-mail run reads it again and reports `to review 1` until then; that is expected, not an
error. Remove this section once the run's line says `to review 0`.

### 2.1 When Vercel is back (expected 31 Dec 2026): deploy the waiting changes

The user asked for this to happen as soon as the site is back. A reminder was scheduled for **31 Dec 2026, 10:00 Singapore time**
in the session where this was built (scheduled task `trig_018eDWeFw2FvDZMNST3A5aBA`); if that session no longer exists, do it
from any session on this repository.

1. **Is the site back?** Read the latest run of *Jobs while the site is down*
   (`gh run list --repo rpsj2230/family-wealth-os --workflow while-site-down.yml`; its first step logs the health check's
   answer: `200` = up, `402` = still paused), or the Vercel MCP `get_project` / `list_deployments` for the project below.
   - Still paused although the allowance has reset: resume it with the Vercel MCP `unpause_project` (project
     `prj_uAixHqUVvPSKmR45PNAbYL76lAuP`, team `team_iFcsqo1kw2Wgc7471vi3ZQHJ`, slug `rupash`); the user expects it back. If
     Vercel refuses, tell the user (the choices are Vercel Pro, about US$20 a month, or waiting) and check again the next day.
2. **Deploy `main`:** push a commit to `main` (for example removing the "Pending since 2 Dec 2026" paragraph from `CLAUDE.md` and
   updating this file). That push deploys everything since `833686c`.
3. **Check:** the Vercel deployment of that commit is READY; its build log's `Database update:` line says the database is up to
   date after applying **one** change, `20261207000200_server_time_guard` (79 in all; if it says `Database update: off`, see `CLAUDE.md`); the health check answers `200`; CI and Template sync pass (`CLAUDE.md`: run
   `scripts/template/sync.sh` by hand if Template sync did not run). The fallback's next run should log that the site is up and
   do nothing.
4. **The server-time guard** (5.11) starts counting with this deploy. Ask the user to open **Settings → Connections → Server
   time** once and set **This site's part of it** (the account's 4 hours a month are shared by three projects, so 100% is too
   much; 50% is a sensible start), and to type in the figure from Vercel's Usage page when they look at it. Check that the
   health check now answers `"background":"on"`.
5. **Tell the user:** the site is back with the 2 Dec changes; **sign in once on the real site**, so the inactivity alert's 30-day
   clock restarts (nobody could sign in while it was paused); the GitHub fallback and the Codespaces viewer stay as backups; the
   codespace itself can be deleted at github.com/codespaces.

**Do not remove** `while-site-down.yml` or `.devcontainer`: the user wants both kept permanently as the fallback.

### 2.2 Waiting for the user's decision (do not start without it)

- **A punctual fallback.** GitHub's timer runs the fallback hours late. The fix: let the database's own scheduler (pg_cron, on
  time) start the fallback through GitHub's "Run workflow" API, as it started the bank-mail job before November. It needs one
  GitHub fine-grained token (this repository only, *Actions: Read and write*), saved by the user in the app: Settings →
  Connections → **Bank e-mails on time** (in the Codespace while the site is down). Then: a migration that dispatches
  `while-site-down.yml` (inputs `job`) right after the scheduler's own calls to the site (`start_mail_job_for`, `start_daily_job`,
  migration `20261110000100`), applied without the user running SQL. The workflow already does nothing while the site answers.
- **Older month tabs of the Google Sheet.** Tabs synced by the app before 4 Dec (Nov 2026 and earlier) may still have the sync's
  notes written one column too far right (column N; see 5.4). The sync never changes another month's tab, so cleaning them needs a
  one-off run that the user agrees to.
- **The Vercel plan.** Hobby is for personal, non-commercial use and its allowance is shared by the account's three projects.
  Pro is the robust choice, and needed for paid client work.

### 2.3 Open items from earlier work

- **#140, the rules editor** (not started): bank-line classification rules as a table, a classifier step that applies them, seeded
  from the user's answers, and an editor in the app.
- **#152, an investigation** (paused): a repayment from a family member in the 2025–26 year has not been found in the bank lines
  yet. Ask the user for the details before resuming; never write names or amounts into the repository or a log.
- **The daily summary's own check** logs `net worth agrees with the summary's own reading: NO`: the e-mail uses the Home page's
  figures, and an older calculation in the summary disagrees with them. Not caused by the December work; look into it only if
  asked.

## 3. How to check the state

- **Site and deploys:** the Vercel MCP (`get_project`, `list_deployments`, `get_deployment`, build events) with the IDs in 2.1.
  On the Hobby plan the usage figures are not available through the API: the user sees them on Vercel's **Usage** page.
  `vercel.com` itself is not reachable from a Claude cloud session; Vercel's documentation is reachable through the Vercel MCP.
- **Jobs and their results:** `gh run list --repo rpsj2230/family-wealth-os` and `gh run view <id> --log`. The jobs log counts,
  dates and row numbers only, never names or amounts.
- **The template:** `git fetch origin template && git log -1 origin/template` (its message names the `main` commit it follows).
- **The data:** a Claude session has no direct access to the database: the service-role key and the database password live only
  in Vercel and in GitHub's secrets. To read or write data, run a GitHub workflow that has them: *Jobs while the site is down*
  (the jobs; and, by hand, **Google Sheet: preview / write this month**, with **find** to locate a holding in the sheet), or
  *Daily summary email* (a test e-mail). Supabase's own API host is reachable from the session, but nothing here holds a key
  for it except the public one in `.devcontainer/devcontainer.json`.

## 4. How the system runs

- **The app:** Next.js 16 on Vercel (functions in `syd1`), Supabase Postgres 17 (Sydney) with row-level security; a pnpm monorepo
  (`apps/web`, `packages/core`, `packages/data`, `packages/ingest`, `workers`, `supabase/migrations`). The in-app **Technical
  overview** (More tools → This system) draws it; `docs/runbooks/` explain each part.
- **Schedules (UTC):**

  | What | When | Started by |
  |---|---|---|
  | Bank e-mails, then fund statements | 00:20, then every 4 hours | the database (pg_cron `fwos-mail-job`) calling the site |
  | Prices, values, then the summary e-mail | 19:53 (03:53 Singapore) | the database (`fwos-daily-job`) calling the site |
  | The same, while the site does not answer or says its background work is paused (server-time guard, 80%) | every 4 hours at :23, and 19:53 | GitHub (*Jobs while the site is down*) |
  | Nightly backup | 18:30 | GitHub (*Daily database backup*) |
  | Restore drill | 03:00 on the 5th | GitHub |
  | CI | every push; Sundays 21:23 | GitHub |
  | Database update | every production deploy | the Vercel build (`apps/web/scripts/db-update.mjs`) |

- **GitHub workflows (eight; `CLAUDE.md`):** `ci`, `backup`, `restore-drill`, `template-sync`, `update-household`, `digest`,
  `rates`, `while-site-down`. Secrets by name: `SUPABASE_SERVICE_ROLE_KEY`, `SMTP_USER`, `SMTP_APP_PASSWORD`,
  `SUPABASE_DB_PASSWORD`, `HOUSEHOLD_TOKEN_<NAME>` per household (optional `HOUSEHOLDS_TOKEN`, `TEMPLATE_TOKEN`). Variables:
  `HOUSEHOLDS`, `SUPABASE_PROJECT_REF`, `BACKUP_AGE_PUBLIC_KEY`, optional `TEMPLATE_REPO`.
- **Vercel environment variables (names):** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
  `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_PASSWORD`, `SMTP_USER`, `SMTP_APP_PASSWORD`. No `CRON_SECRET`, so Vercel's own cron
  calls are refused at once (they are a fallback only). Never set `SERVER_ACTIONS_ALLOWED_ORIGINS` on Vercel (Codespaces only).
- **Template and households:** `main` → the `template` branch (Template sync, privacy-checked) → each household's own
  repository, only through the **Update a household** button (`CLAUDE.md`, `docs/runbooks/template.md`, `DEPLOY.md` in the
  template). At the last check (27 Nov) no household was set up yet (`HOUSEHOLDS` was empty); the variable cannot be read from a
  Claude session, so ask the user.

## 5. What was done recently (27 Nov to 7 Dec 2026)

1. **The template and households** (27 Nov): the `template` branch rebuilt on every push, `empty-database.sql`, the one-way flow,
   the **Update a household** button with a token per household in its own account, the in-app **Deployment guide**; database
   updates on every production deploy; 45 retired workflows removed. **Technical overview** page (29 Nov, `6e1d746`).
2. **Less server work on Vercel** (2 Dec, `833686c`, `eaadadd`), after the pause: links no longer prefetch
   (`apps/web/components/Link.tsx`, with a lint rule, and a progress bar, `NavProgress`); the bank-mail job reads envelopes first
   and downloads only new mail (`apps/web/lib/jobs/inbox-seen.ts`); unread statements are retried once a day or on *Check bank
   mail now*; the fund follow-ups run only after something new came in; smaller per-request costs. **Not yet on Vercel** (2.1).
3. **The fallback and the viewer** (2 to 4 Dec): *Jobs while the site is down* (`24cde08`, kept permanently at `6bdbd4e`, 45-minute
   limit for slow Gmail days at `187b21a`); the Codespaces viewer (`f8b8d69`, sign-in through Codespaces tested locally).
4. **The Google Sheet from GitHub** (4 Dec): the app's own sync runs from GitHub (`5d4aa16`; the figures are built by
   `apps/web/lib/sheet-sync-build.ts`, shared with the app's button), with **find** to locate a holding (`663ba1c`, `919bb4a`).
   The sync used to write its notes in column N, but in this household's sheet **Notes is column M** (a column was taken out): it
   now finds the column headed *Notes*, and clears notes it had written in N in its own wording (`61edfab`; the log counts cells
   by column, `62569ac`). The Dec 2026 tab was corrected: 2 notes updated in M, 22 stray notes cleared in N.

5. **A deposit's number** (7 Dec): at the user's request, the deposit linked to the joint account …5714 (booked 8 Sep 2026,
   maturing 11 Sep 2028) now has its number on record, ending …1765. Two deposits share those exact terms; the sheet had shown the
   other one's number on both lines. Done with the one-off `workers/src/set-fd-number.ts` (the deposit is found by the account's
   digits, its dates and principal; the number is typed when it is run); its temporary workflow was removed afterwards. To do the
   same again while the site is down, restore that workflow from the git history (`5454321`), run it, and remove it again; with
   the site up, use Accounts → Edit in the app.

6. **A deposit matured and paid out** (7 Dec): at the user's request, the Jana Bank NRO deposit linked to the account …1454 (booked
   2 Dec 2024, matured 2 Dec 2026, number ending …7162) is recorded as matured, with its payout on 2 Dec 2026 into that account as
   a confirmed movement (the app's own answer: kind `fd_proceeds`, key `proceeds:<deposit>`). The account's estimated balance
   includes it until the bank's next balance replaces the estimate. Done with the one-off `workers/src/deposit-matured.ts`; its
   temporary workflow was removed afterwards (restore it from `7720593`, which also takes several deposits by their terms and rate,
   or only marks them matured when where the money went is not given; with the site up, use Reconcile → where the proceeds went,
   or Confirm matured). The user had already taken the line out of the Dec 2026 tab. The same day the user asked to close the two
   deposits of 16 Nov 2024 to 16 Nov 2026 (the same principal each): both were already matured in the app, so nothing changed; the
   user took their lines out of the Dec 2026 tab.

7. **Add a transaction's price** (7 Dec): with only a date and an amount, the form always answered "No published price is on file":
   it looked for the fund's AMFI code on the holding (`assets`), but the code is on its position (`mf_positions`). The lookup and
   the units after stamp duty are now in `packages/data/src/fund-price.ts` and `packages/core/src/fund-purchase.ts` (tested),
   used by the form and by the by-hand job in 8. It works in a Codespaces viewer started from this commit, and on Vercel from the
   next deploy.

8. **Three lump-sum fund purchases recorded before their price was out** (7 Dec): the user reported two purchases for one holder
   and one for another in the same index fund, paid on 7 Dec from each holder's IDFC account and allotted at the price of 8 Dec,
   and asked that such purchases be written at once and corrected when the price comes. They were recorded the same day with
   `workers/src/fund-purchase.ts` (a by-hand job: fund, payment day, price day, `Name: amount + amount; Name: amount`, preview
   then apply; it checks that the holding's value rose by exactly the units bought, else it undoes what it wrote). Both orders
   passed that check; one assumed SIP instalment was kept on each fund; the units are counted on 7 Dec. The names and amounts are
   in that session's chat, not here. Its temporary workflow was removed afterwards (restore it from `1d1beca` if such a job is
   needed while the site is down; with the site up, use Investments → Add a transaction). The bank e-mails were taken in by hand
   the same morning: 4 of 5 IDFC alerts applied; see 2.0 for the one waiting.
   **Priced on 9 Dec:** the morning job, started by hand because GitHub's timer had not run it yet, logged
   `Purchases waiting for their day's price: 3 of 3 priced now`; the three lines now carry the units at the price of 8 Dec.
   The user then sent the fund house's own figures, and a read-only check on GitHub showed the three lines carry the same price and
   the same units to three decimals. That check ran on a temporary branch, which the user deleted on GitHub afterwards (a session
   cannot delete a branch; the user does it under Branches).

9. **Purchases are recorded now and priced later, by default; Add a transaction keeps what the fund held** (7 Dec, at the user's
   request and with their go-ahead for the database change).
   - *Record now, price later.* A purchase typed in with no units and no price takes the price of its **price day** (the payment
     day, or a later day named on the form). While that price is not out, the line is written at the latest price on file and
     marked "Entered by hand; units estimated until the price of <day> is out" (`pendingPriceNote`); `purchasePrice` in
     `packages/data/src/fund-price.ts` decides. Each morning, after the prices are loaded, `pricePendingPurchases` (called from
     `apps/web/lib/jobs/market.ts`, so by the site and by the GitHub fallback alike) sets the units at that price, clears the
     mark and moves the fund's unit count by the difference. The log line is
     `Purchases waiting for their day's price: N of M priced now`.
   - *The database function.* Migration `20261207000100_fund_entry_keeps_estimates` replaces `add_fund_transaction`,
     `edit_fund_transaction` and `delete_fund_transaction`. A line typed in no longer drops the SIP instalments assumed up to
     its date (they are kept, source `bank`, as the estimated bank sale keeps them); the units held on the day are the count on
     file plus the lines since; a fund's first line carries the units held before it (`balance_units`), so a fund with no
     statement yet is not valued on that line alone; a correction or deletion counts a line once, whether it is dated before or
     after the unit count. Tested in `supabase/tests/99_fund_entry.test.sql`.
   - *Applied to the database on 7 Dec.* With Vercel paused, the user asked for it at once: the site's own database update
     (`apps/web/scripts/db-update.mjs`, `DB_UPDATE=on`) was run from a one-off GitHub job with the database password GitHub holds
     for the nightly backup. Its log: `1 of 78 changes to apply`, then `up to date (78 changes)`. The job was removed afterwards
     (restore `.github/workflows/db-update-once.yml` from `dec4a2c` if a migration must be applied again while the site is down).
     The app still copes with a database that has the earlier function (`markPendingPurchase`), which a household's own database
     has until its next deploy.
   - *The SQL tests now fail the build when one fails.* `supabase/tests/run.sh` reported success unless the last test file
     failed; it now runs every file and fails if any does.

10. **Tax so far, per person** (7 Dec, at the user's request; no database change):
   - *What the user sees.* **Tax** opens on a new first tab, **Tax so far**: a household table, then a card per adult with the
     tax so far this year, the tax already deducted or paid, what is still to pay or the refund due, and the whole-year figure;
     a row per source (equity funds short-term and long-term, other funds, debt funds, deposit interest, savings interest,
     other income, exempt NRE/FCNR interest) with the tax of each; advice on paying less, the largest saving first; the
     advance-tax dates; and the papers for the return. A child's income is taxed with a parent until the 18th birthday, then
     the child gets a card. The earlier tabs moved one place: *What to sell* is `/tax?tab=harvest` (links from the summary
     e-mail, Home, a fund's page and tasks point there).
   - *The code.* The engine is `packages/core/src/income-tax.ts` (slabs, rebate, surcharge, cess, tax at source, advance tax,
     advice) and `packages/core/src/tax-estimate.ts` (the household: people, minors, sales, interest); the loader is
     `packages/data/src/tax-estimate.ts`; the page parts are `apps/web/app/(app)/tax/TaxNow.tsx` and `apps/web/lib/tax-now.ts`.
     The public sample is `/demo/tax-now`.
   - *No hard-coded numbers.* Slabs, rebate, surcharge and advance-tax dates are rule data per financial year
     (`INCOME_FROM_2025` in `packages/core/src/tax.ts`, built in for 2025-26 and 2026-27), changed per year in **Settings → Tax
     rules** (stored in `household_config.config.incomeTax.years`); the tax-at-source rates and the advance-tax limit are there
     too. A person's details for a year (regime, other income, deductions, advance tax paid, Form 26AS tax at source, losses
     brought forward) are stored in `config.incomeTax.people["<fy>:<owner id>"]` and carry over to later years.
   - *For the income-tax website.* **Download Excel** is a working paper laid out by schedule (computation, capital gains with
     the five date windows, special-rate income, interest, tax deducted, every sale). The **CSV** (`/tax/now/csv`, and the
     existing `/tax/filing/gains`) is the utility's template shared by Schedule 112A (resident) and Schedule 115AD(1)(b)(iii)
     (non-resident): units bought before 1 Feb 2018 are itemised with the 31 Jan 2018 price, later units are one consolidated
     row from 2025-26 (`schedule112aCsv` in `packages/core/src/capital-gains.ts`). The website cannot merge a part-filled
     return file, so there is no full-return export.
   - *Refund, residency and the Singapore treaty* (added later on 7 Dec at the user's request). Each card has **Tax deducted at
     source (TDS) and what comes back**: deducted, tax due and the difference per source, so far and for the whole year. A
     person answers **non-resident or resident** once per financial year (a question at the top of the card until answered;
     before that, last year's answer, then the People page, where an empty box counts as non-resident). A non-resident can
     name **Singapore** under *Your details*: interest is taxed the cheaper of the slabs and the treaty's 15% of gross
     (`computeIncomeTax`, `TaxResult.treaty`); with "my banks have the papers" ticked, tax at source on interest is estimated
     at the treaty rate; the reading that gains on fund units are taxed only in Singapore (Article 13, Mumbai tribunal 2025)
     is applied **only** when the person ticks that claim, and the advice tells them to confirm it with a tax adviser. The
     treaty is data: `config.incomeTax.treaties` (built in: `SG`), its rate editable in Settings → Tax rules; the person's
     answers are in `config.incomeTax.people["<fy>:<owner id>"]` (`residency`, `treaty`, `treatyTds`, `treatyGains`).
   - *Not verified, tell the user if asked.* The return forms and the utility for tax year 2026-27 are not published yet (the
     template may change; the column list is the 2025-26 one, checked against an open-source reader of the same template, not
     against the live site, which this environment could not open). Budget 2026 left the rates unchanged as far as could be
     researched; the user should confirm the slabs in Settings once the year's forms are out. The treaty's form number under
     the new Act could not be confirmed (sources differ), so the app says "Form 10F" with a note that the number changed.

11. **The server-time guard** (7 Dec, the user's proposal; migration `20261207000200_server_time_guard`, **not applied yet**):
   - *Why.* Vercel paused the site in December when the account's monthly processor time (4 hours on the free plan) ran out.
     The site now counts the processor time it really uses and holds its own background work back before that happens.
   - *How it counts.* On Vercel only, the site adds `process.cpuUsage()` since its last report to a monthly total in the
     database (`apps/web/lib/cpu-meter.ts` → `cpu_guard_add`; after a page or button has answered, and at the end of each
     scheduled run). The month is Vercel's billing cycle (default: from the 31st, 07:30 UTC = 13:00 IST; a setting).
   - *The levels* (settings, default 60 / 70 / 80% of this site's part of the allowance): **alert** = a line in Needs you and
     one Telegram message, sent by the database itself; **slow** = bank e-mails at most every 12 hours and AI reading paused
     on the site; **stop** = the database no longer wakes the site (`start_mail_job_for`, `start_daily_job`), Vercel's own
     cron is refused, and a line above every page says so. Pages, sign-in and buttons keep working at every level, **Check
     bank mail now** included. A new cycle starts a new total, so everything resumes by itself. A guard that cannot be read
     holds nothing back.
   - *At the stop level the work moves to GitHub.* `/api/health` now also answers `background: on | slow | paused`, and *Jobs
     while the site is down* runs the jobs when it reads `"background":"paused"` (the inactivity alert then runs for real,
     because people can sign in). A household without that workflow simply has no mail reading until the reset.
   - *Where the numbers are.* **Settings → Connections → Server time** (`ServerTimeCard.tsx`): the allowance, this site's part
     of it, the three levels, the cycle's day and time, and the figure read on Vercel's Usage page (the level is the higher of
     the site's own count against its part, and that figure plus the site's time since against the whole). The tables are
     `cpu_guard_settings` and `cpu_guard_usage` (not household data: no data-version trigger, named in
     `supabase/tests/99_data_version.test.sql`); `mail_job_status` gained `guard_stage` and `guard_until`.
   - *Limits, as told to the user.* Vercel gives no usage figure through its API on the free plan, and the three projects of
     the account share one allowance while each site can only count itself: the guard makes a pause unlikely, not impossible.
     Page views and button presses are never blocked, and the site's own count can sit a little below Vercel's.
   - *Until the migration is applied* the card says "Not counting yet" and nothing is held back.

## 6. Rules the user has set (with `CLAUDE.md`)

- Answers formal and structured; practical; complete working code; tests and validation with every change.
- **Privacy:** never commit the workbook, keys, passwords, PANs or real data; identifiers by their last four digits (deposit numbers
  in full); logs and diagnostics carry counts, dates and totals only; never print a secret; the user's e-mail address is private.
- Never ask the user to paste a password, token or key in the chat, or to upload a file; use GitHub's or Vercel's own settings, or
  the session's secure credential form.
- Stop a process by its exact process number; never `pkill -f`.
- Destructive or live database changes need the user's approval first.
- Work on `main` and push; after every push to `main` check Template sync (and CI).
- In the app: no hard-coded numbers (Settings hold them), rupees with Indian digit grouping, works at 390 px wide and in dark mode.
- Never push to a household's repository unless the user asks for that household; never give a household access to this one.
- No model names in commits or pull requests.
- The user does not want to depend on Claude for routine work: prefer buttons and automatic jobs, and say how to do things
  without Claude.

## 7. If this repository moves to another account

- Vercel: reconnect the project to the new repository (Project → Settings → Git) and push once.
- GitHub: recreate the secrets and variables of section 4 in the new repository if they did not come along.
- The fallback workflow names the site's address and the Supabase project in its `env:`; the Deployment guide falls back to
  `rpsj2230/family-wealth-os` when Vercel does not tell it the repository; `TEMPLATE_REPO` and the households' tokens are per
  repository; codespaces belong to the GitHub account that opens them.
