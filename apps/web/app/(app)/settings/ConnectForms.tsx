'use client';

import Link from '@/components/Link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { syncBank, type BankSyncResult } from '../rates/sync/actions';
import {
  addRateSource,
  checkRatePage,
  readPastedRatePage,
  saveDigestSettings,
  saveInboxLabel,
  setDigestPause,
} from './actions';
import { PAUSE_PERIODS } from '@/lib/digest-pause';
import { DOC_KIND_LABEL, DOC_KINDS } from '@fwos/core';
import type { RateCheck } from '@fwos/ingest';
import { Field, SaveRow, Tick, useForm } from './fields';

export function DigestForm({
  enabled,
  includeRetirement,
  includeGoals,
  extra,
  previewHref,
  members = null,
  usersHref = '/users',
}: {
  enabled: boolean;
  includeRetirement: boolean;
  includeGoals: boolean;
  extra: string[];
  previewHref: string;
  /** the users who sign in as admin or member (they always get it); null when their addresses cannot be read */
  members?: { email: string; role: string }[] | null;
  usersHref?: string;
}) {
  const { res, act, pending } = useForm(saveDigestSettings);
  return (
    <form action={act} className="form" aria-busy={pending}>
      <Tick
        name="enabled"
        label="Send the daily summary by e-mail"
        hint="At about 4:00 AM Singapore time, once the day’s fund prices are out, to everyone who can sign in to this household."
        defaultChecked={enabled}
      />
      <Tick
        name="include_goals"
        label="Include the goals view"
        hint="Each goal with how far it is and whether the current pace reaches it."
        defaultChecked={includeGoals}
      />
      <Tick
        name="include_retirement"
        label="Include the retirement view"
        hint="Added only when you have saved retirement assumptions."
        defaultChecked={includeRetirement}
      />
      <Recipients members={members} extra={extra} usersHref={usersHref} />
      <SaveRow label="Save e-mail settings" pending={pending} res={res} />
      <p className="muted small">
        <Link href={previewHref}>Preview today’s e-mail</Link> shows it as it would arrive, on a
        phone and on a laptop.
      </p>
    </form>
  );
}

const MAX_EXTRA = 5;
const looksLikeEmail = (e: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);

/**
 * Who the summary goes to: the users (from the Users page, not changed here) and the extra addresses, which are added and removed
 * here and kept when the form is saved.
 */
function Recipients({
  members,
  extra,
  usersHref,
}: {
  members: { email: string; role: string }[] | null;
  extra: string[];
  usersHref: string;
}) {
  const [list, setList] = useState(extra);
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState('');
  const mine = new Set((members ?? []).map((m) => m.email.toLowerCase()));
  const changed = list.join(',') !== extra.join(',');
  const add = () => {
    const e = typed.trim().toLowerCase();
    if (!e) return;
    if (!looksLikeEmail(e)) return setProblem(`“${e}” is not an e-mail address.`);
    if (list.includes(e)) return setProblem(`${e} is already in the list.`);
    if (mine.has(e)) return setProblem(`${e} signs in, so already gets the summary.`);
    if (list.length >= MAX_EXTRA) return setProblem(`At most ${MAX_EXTRA} extra addresses.`);
    setList([...list, e]);
    setTyped('');
    setProblem('');
  };
  const total = new Set([...mine, ...list]).size;
  return (
    <div className="recipients" data-testid="digest-recipients">
      <input type="hidden" name="extra" value={list.join(', ')} />
      <p className="fld-label">
        Goes to {total} {total === 1 ? 'address' : 'addresses'}
      </p>
      <ul className="reciplist" aria-label="Who gets the summary">
        {members === null ? (
          <li className="muted small">
            Everyone who signs in as admin or member (their addresses cannot be shown here).
          </li>
        ) : (
          members.map((m) => (
            <li key={m.email}>
              <span className="recipmail">{m.email}</span>
              <span className="pill">{m.role === 'admin' ? 'Admin' : 'Member'}</span>
            </li>
          ))
        )}
        {list.map((e) => (
          <li key={e}>
            <span className="recipmail">{e}</span>
            <span className="pill info">Extra</span>
            <button
              type="button"
              className="linkbtn"
              aria-label={`Remove ${e}`}
              onClick={() => setList(list.filter((x) => x !== e))}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      <div className="recipadd">
        <input
          type="email"
          value={typed}
          onChange={(ev) => setTyped(ev.target.value)}
          onKeyDown={(ev) => {
            if (ev.key === 'Enter') {
              ev.preventDefault();
              add();
            }
          }}
          placeholder="parent@example.com"
          aria-label="Add an extra recipient"
          disabled={list.length >= MAX_EXTRA}
        />
        <button type="button" className="btn" onClick={add} disabled={list.length >= MAX_EXTRA}>
          Add
        </button>
      </div>
      {problem && (
        <p className="fail small" role="alert">
          {problem}
        </p>
      )}
      <p className="fld-hint">
        Extra addresses (up to {MAX_EXTRA}) get the same summary but cannot sign in.
        {changed && <strong> Press “Save e-mail settings” to keep the change.</strong>} To add or
        remove people who sign in, open <Link href={usersHref}>Users and admins</Link>.
      </p>
    </div>
  );
}

/**
 * Pause the daily summary for a while (e-mail and Telegram), or end the pause. Each choice is its own small form, so the button
 * pressed says which.
 */
export function DigestPauseForm({
  pausedUntil,
  resumesOn,
}: {
  /** the last day with no summary (shown as text), when a pause holds */
  pausedUntil: string | null;
  resumesOn: string | null;
}) {
  const { res, act, pending } = useForm(setDigestPause);
  return (
    <div className="form" aria-busy={pending}>
      {pausedUntil ? (
        <p className="pausednote" data-testid="digest-paused">
          <strong>Paused.</strong> No daily summary through {pausedUntil}. It starts again on{' '}
          {resumesOn}.
        </p>
      ) : (
        <p className="muted small">
          Going away, or just need a break? Pause the summary; it starts again by itself.
        </p>
      )}
      <div className="row pausebtns">
        {PAUSE_PERIODS.map((p) => (
          <form key={p.key} action={act}>
            <input type="hidden" name="period" value={p.key} />
            <button type="submit" className="btn compact" disabled={pending}>
              Pause {p.label}
            </button>
          </form>
        ))}
        {pausedUntil && (
          <form action={act}>
            <input type="hidden" name="period" value="resume" />
            <button type="submit" className="btn compact primary" disabled={pending}>
              Resume now
            </button>
          </form>
        )}
      </div>
      {res && (
        <p className={`small ${res.ok ? 'ok' : 'fail'}`} role="status">
          {res.message}
        </p>
      )}
    </div>
  );
}

/** The Gmail label the reader looks at. (The AI keys are in AiKeysCard.) */
export function InboxLabelForm({ label }: { label: string }) {
  const { res, act, pending } = useForm(saveInboxLabel);
  return (
    <form action={act} className="form" aria-busy={pending}>
      <Field
        label="Gmail label with forwarded bank e-mails"
        hint="The reader looks only at e-mails carrying this label."
      >
        <input name="label" defaultValue={label} />
      </Field>
      <SaveRow label="Save label" pending={pending} res={res} />
    </form>
  );
}

export function RateSourceForm() {
  const { res, act, pending } = useForm(addRateSource);
  return (
    <form action={act} className="form addflow" aria-busy={pending}>
      <h4>Add a rate page</h4>
      <div className="formgrid">
        <Field label="Bank name" hint="As you want it shown on the Rates page.">
          <input name="bank" required />
        </Field>
        <Field
          label="Address of the bank’s own rate page"
          hint="The full address, starting with https://, of the bank’s own page (or PDF) that lists its rates. Rates are read only from the bank’s own pages."
        >
          <input name="url" inputMode="url" placeholder="https://" required />
        </Field>
        <Field
          label="Which rates are on it"
          hint="Some banks publish savings and deposit rates on different pages: add each page and say which."
        >
          <select name="kind" defaultValue="both">
            {DOC_KINDS.map((k) => (
              <option key={k} value={k}>
                {DOC_KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <SaveRow label="Add page" pending={pending} res={res} />
    </form>
  );
}

/**
 * Tests one bank's rate page now (page read, AI reading) and shows each step; the test saves nothing. When it finds rates, Sync now
 * reads the bank again and saves them, the same way the monthly job does, and the date beside the bank moves to today.
 */
export function RateCheckButton({ id, bank }: { id: string; bank: string }) {
  const router = useRouter();
  const [res, setRes] = useState<RateCheck | null>(null);
  const [synced, setSynced] = useState<BankSyncResult | null>(null);
  const [pending, start] = useTransition();
  const [syncing, startSync] = useTransition();
  return (
    <div className="ratecheck">
      <button
        type="button"
        className="btn compact"
        disabled={pending}
        aria-label={`Check whether ${bank} can be synced`}
        onClick={() =>
          start(async () => {
            setRes(null);
            setSynced(null);
            setRes(await checkRatePage(id));
          })
        }
      >
        {pending ? 'Checking…' : 'Check sync'}
      </button>
      <div role="status" aria-live="polite">
        {res && (
          <details open className="ratecheck-out">
            <summary className={res.ok ? 'ok' : 'bad'}>
              <span aria-hidden="true">{res.ok ? '✓ ' : '✗ '}</span>
              {res.verdict}
            </summary>
            <ul className="small muted">
              {res.steps.map((s, i) => (
                <li key={i}>
                  <span aria-hidden="true">{s.ok ? '✓ ' : '✗ '}</span>
                  {s.text}
                </li>
              ))}
            </ul>
          </details>
        )}
        {res?.ok && !synced && (
          <p className="small">
            This was a test: nothing is saved yet.{' '}
            <button
              type="button"
              className="btn compact primary"
              disabled={syncing}
              aria-label={`Sync ${bank} now and save its rates`}
              onClick={() =>
                startSync(async () => {
                  setSynced(await syncBank(bank));
                  router.refresh();
                })
              }
            >
              {syncing ? 'Syncing…' : 'Sync now'}
            </button>
          </p>
        )}
        {synced && (
          <p
            className={`small ${synced.status === 'synced' || synced.status === 'unchanged' ? 'ok' : 'fail'}`}
          >
            {synced.status === 'synced' || synced.status === 'unchanged' ? '✓ ' : '✗ '}
            {synced.message}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * For a bank whose page a program cannot open: open it in your own browser, copy all the text, paste it here. The rates are read from the
 * text and saved like a refresh. Nothing is sent from the bank's site by this program.
 */
export function PastePageBox({ id, bank }: { id: string; bank: string }) {
  const [text, setText] = useState('');
  const [res, setRes] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <details className="pastepage">
      <summary>Paste the page instead</summary>
      <p className="small muted">
        Open {bank}&apos;s rate page in your own browser, expand every section (collapsed sections
        are not copied), press Ctrl+A (Cmd+A on a Mac), Ctrl+C, and paste below. The rates are read
        from the text and saved, marked as pasted by you; a rate you typed is never overwritten.
      </p>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={5}
        aria-label={`Text copied from the ${bank} rate page`}
        placeholder="Paste the whole page here"
      />
      <button
        type="button"
        className="btn compact"
        disabled={pending || text.trim().length === 0}
        onClick={() =>
          start(async () => {
            setRes(null);
            const r = await readPastedRatePage(id, text);
            setRes(r);
            if (r.ok) setText('');
          })
        }
      >
        {pending ? 'Reading…' : 'Read the rates'}
      </button>
      <div role="status" aria-live="polite">
        {res && <p className={`small ${res.ok ? 'ok' : 'bad'}`}>{res.message}</p>}
      </div>
    </details>
  );
}
