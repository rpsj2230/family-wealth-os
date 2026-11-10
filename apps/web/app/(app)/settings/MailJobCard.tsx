'use client';

import { mailJobWords, type MailJobStatus } from '@/lib/mail-job';
import { Field, Msg, SaveRow, Tick, useForm } from './fields';
import { checkBankMailNow, saveMailJobToken } from './mail-job';

const NEW_TOKEN = 'https://github.com/settings/personal-access-tokens/new';

/** "Check bank mail now": starts the job that reads the bank e-mails, without waiting for the next 4-hour start. */
export function CheckMailNow({ disabled }: { disabled?: boolean }) {
  const { res, act, pending } = useForm(checkBankMailNow);
  return (
    <form action={act} className="saverow" aria-busy={pending}>
      <button className="btn" disabled={pending || disabled}>
        {pending ? 'Starting…' : 'Check bank mail now'}
      </button>
      <Msg r={res} />
    </form>
  );
}

/** Settings → Connections: the database starts the bank-mail job every 4 hours with one GitHub token. */
export function MailJobCard({
  status,
  canEdit,
  repo,
}: {
  status: MailJobStatus;
  canEdit: boolean;
  repo: string;
}) {
  const w = mailJobWords(status);
  const { res, act, pending } = useForm(saveMailJobToken);
  return (
    <section className="card" id="mail-job" aria-labelledby="mail-job-h">
      <div className="sectionhead">
        <h3 id="mail-job-h">Bank e-mails on time</h3>
        <span className={`statuspill ${w.tone}`}>{w.pill}</span>
      </div>
      <p className="muted small">
        {status.viaSite
          ? 'This site reads your bank e-mails itself. The database starts it every 4 hours, so it does not depend on GitHub.'
          : 'The job that reads your bank e-mails runs on GitHub. GitHub’s own schedule often starts it hours late, so the database starts it instead, every 4 hours. It needs one GitHub token that can only start jobs in this app’s repository.'}
      </p>
      <p className="small" role="status">
        {w.line}
      </p>
      <CheckMailNow disabled={!status.tokenSaved} />
      {status.viaSite ? null : canEdit ? (
        <details className="disclose" open={!status.tokenSaved}>
          <summary>
            {status.tokenSaved ? 'Replace or remove the token' : 'Set it up (2 minutes)'}
          </summary>
          <ol className="stepper small">
            <li>
              Open{' '}
              <a href={NEW_TOKEN} target="_blank" rel="noreferrer">
                GitHub → Fine-grained token
              </a>{' '}
              (signed in as the owner of <span className="mono">{repo}</span>).
            </li>
            <li>
              Name it <em>Bank mail timer</em>; under <em>Expiration</em> choose the longest
              offered.
            </li>
            <li>
              <em>Repository access</em>: <em>Only select repositories</em> →{' '}
              <span className="mono">{repo}</span>.
            </li>
            <li>
              <em>Permissions</em> → <em>Repository permissions</em> → <em>Actions</em>:{' '}
              <em>Read and write</em>. Nothing else.
            </li>
            <li>
              <em>Generate token</em>, copy it, paste it below and save. It is never shown again;
              when it expires, this card says so and you save a new one.
            </li>
          </ol>
          <form action={act} className="form" aria-busy={pending}>
            <Field
              label="GitHub token"
              hint={
                status.tokenSaved
                  ? 'One is saved. Paste a new one to replace it.'
                  : 'Starts with github_pat_.'
              }
            >
              <input
                name="token"
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder={status.tokenSaved ? '••••••••' : 'github_pat_…'}
              />
            </Field>
            {status.tokenSaved && (
              <Tick
                name="remove"
                label="Remove the saved token"
                hint="GitHub’s own schedule then runs the job again, late at times."
              />
            )}
            <SaveRow label="Save token" pending={pending} res={res} />
          </form>
        </details>
      ) : (
        !status.tokenSaved && (
          <p className="muted small">A member of the household can set this up here.</p>
        )
      )}
    </section>
  );
}
