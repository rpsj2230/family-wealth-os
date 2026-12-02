# Family Wealth OS on your own Codespace

Whenever the site on Vercel is down (as in December 2026, when Vercel paused it until its free allowance reset), you can still
open the app here. It is the same app, reading the same database, signed in with your own e-mail and password. Only your GitHub
login can open its address. It does not change anything on Vercel, and the site works as before once it is back.

## Open it

1. On GitHub, open this repository → the green **Code** button → **Codespaces**.
2. The first time: **Create codespace on main**. It takes about 5 minutes (it installs and builds the app).
   Every later time: open the same codespace from the list (or from github.com/codespaces). It starts in about a minute.
3. The app opens in a new browser tab when it is ready. If it does not: the **Ports** tab at the bottom → **Family Wealth OS** →
   the globe icon.
4. Sign in as usual.

## Good to know

- **It stops by itself** after 30 minutes without use, and it costs nothing within GitHub's free monthly allowance for Codespaces
  (about 60 hours a month on this machine size). Stop it sooner from github.com/codespaces → ⋯ → **Stop codespace**.
- **On a phone**: open github.com/codespaces in the browser (signed in to GitHub), start the codespace, then open the app's
  address from the Ports tab.
- **What it does not do**: the scheduled jobs (bank e-mails, fund statements, prices, the summary e-mail) run on GitHub while the
  site is down (Actions → _Jobs while the site is down_), not here. Signing in here does count as someone using the app, so
  the inactivity alert's clock restarts.
- **The newest version**: each start takes the newest `main` and builds it again when it changed.
- **Not shared**: the address is private to you. Family members who need the app would need their own way in; do not make the
  port public.
