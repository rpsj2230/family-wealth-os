'use client';

import { useEffect, useState } from 'react';
import { Field, SaveRow, useForm } from './fields';
import { saveSiteAddress } from './site-address';

/**
 * Settings → Connections: the site's web address in one place. The scheduler (bank e-mails every 4 hours, the morning job) and the
 * daily e-mail's links all use it, so a new domain is changed here once. What has to happen outside the app (the domain itself, Vercel,
 * Supabase's sign-in addresses) is listed under it.
 */
export function SiteAddressCard({
  current,
  canEdit,
}: {
  /** the address on file; null when none is set */
  current: string | null;
  /** absent on the public sample */
  canEdit: boolean;
}) {
  const { res, act, pending } = useForm(saveSiteAddress);
  const [here, setHere] = useState<string | null>(null);
  const [value, setValue] = useState(current ?? '');
  useEffect(() => setHere(window.location.origin), []);
  const elsewhere =
    here !== null && current !== null && here !== current && here.startsWith('https://');
  const target = (value.trim() || current || 'https://your-new-address').replace(/\/+$/, '');
  return (
    <section className="card" id="site-address" aria-labelledby="site-address-h">
      <div className="sectionhead">
        <h3 id="site-address-h">This app’s web address</h3>
        <span className={`statuspill ${current ? 'ok' : 'warn'}`}>
          {current ? 'Set' : 'Not set'}
        </span>
      </div>
      <p className="muted small">
        One place for the address: the bank e-mails job (every 4 hours), the morning job and the
        links in the daily e-mail all use it. Pages, sign-in and invitation e-mails follow whichever
        address you open the app on, so they need nothing.
      </p>
      <p className="small" data-testid="site-address-now">
        Now: <b className="mono">{current ?? 'not set'}</b>
      </p>
      {elsewhere && (
        <p className="notice warn small" role="status">
          You are using the app at <b className="mono">{here}</b>, which is not the address on file.
          If that is the new domain, use it below.
        </p>
      )}
      {canEdit && (
        <form action={act} aria-busy={pending}>
          <div className="formgrid">
            <Field
              label="New address"
              hint="Saved only once the app answers there, so a mistake cannot stop the jobs."
              wide
            >
              <input
                name="url"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder="https://wealth.example.com"
                autoComplete="off"
                inputMode="url"
                spellCheck={false}
              />
            </Field>
          </div>
          <SaveRow
            label="Save the address"
            pending={pending}
            res={res}
            extra={
              here && here !== value ? (
                <button type="button" className="btn ghost" onClick={() => setValue(here)}>
                  Use the address I am on
                </button>
              ) : null
            }
          />
        </form>
      )}
      <details className="disclose">
        <summary>Moving to a new domain: the steps outside the app</summary>
        <ol className="stepper small">
          <li>
            <b>Where you bought the domain:</b> add the DNS record Vercel shows in the next step
            (for a sub-domain, a CNAME to <span className="mono">cname.vercel-dns.com</span>).
          </li>
          <li>
            <b>Vercel</b> → Project → Settings → Domains: add the new domain and wait for{' '}
            <i>Valid Configuration</i>. Set the old domain to redirect to the new one for a few
            weeks, so old e-mail links still work.
          </li>
          <li>
            <b>Supabase</b> → Authentication → URL Configuration: set the Site URL to the new
            address and add <span className="mono">{target}/**</span> to the Redirect URLs, so
            password-reset and invitation e-mails work there.
          </li>
          <li>
            <b>Here:</b> open the app at the new address and save it above. Nothing in GitHub or in
            the code needs to change.
          </li>
        </ol>
      </details>
    </section>
  );
}
