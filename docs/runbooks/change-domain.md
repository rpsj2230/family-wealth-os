# Moving the app to a new domain

The app keeps its own web address in **one place**: Settings → Connections → **This app's web address**. The database's scheduler
(bank e-mails every 4 hours, the morning job) and the links in the daily e-mail all read it from there. Pages, sign-in and invitation
e-mails follow whichever address the app is opened on, so they need nothing. Nothing in the code or in GitHub changes with the domain.

The project's Vercel address, `family-wealth-os-nine.vercel.app`, always keeps working and is the fall-back when the custom domain does
not answer.

## Steps

1. **Where the domain is bought** — add the DNS record Vercel shows in step 2 (for a sub-domain, usually a CNAME to
   `cname.vercel-dns.com`).
2. **Vercel** → Project → Settings → Domains — add the new domain and wait for *Valid Configuration*. Set the old domain to redirect
   to the new one for a few weeks, so links in old e-mails still work.
3. **Supabase** → Authentication → URL Configuration — set the Site URL to the new address and add `https://<new-domain>/**` to the
   Redirect URLs (password-reset and invitation e-mails).
4. **The app** — open it at the new address, go to Settings → Connections → This app's web address, press **Use the address I am on**
   and **Save**. The address is saved only once the app answers there, so a mistake cannot stop the jobs.

Everyone signs in once more on the new domain (sign-ins are kept per address).

## Check

- Settings → Connections → **Check bank mail now** starts the job; the card shows it was answered.
- The next morning's e-mail arrives and its links open the new domain.
