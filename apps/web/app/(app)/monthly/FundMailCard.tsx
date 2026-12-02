'use client';

import Link from '@/components/Link';
import { useActionState } from 'react';
import { storyDate, type FundStory } from '@fwos/core';
import type { FoundStatement } from '@/lib/fund-mail';
import type { FundMailState } from '@/lib/fund-mail-view';
import { applyFundStatements, checkFundStatements } from './fund-mail-actions';

const GROUPS: {
  key: keyof Pick<FundStory, 'added' | 'sold' | 'transactions' | 'corrected' | 'sips' | 'review'>;
  title: string;
}[] = [
  { key: 'added', title: 'New funds' },
  { key: 'sold', title: 'Sold' },
  { key: 'transactions', title: 'New transactions' },
  { key: 'corrected', title: 'Corrected' },
  { key: 'sips', title: 'SIP changes' },
  { key: 'review', title: 'Needs your decision (Import > Fund statement)' },
];

/** One person's part of a statement, in plain words. */
export function StoryList({ story }: { story: FundStory }) {
  return (
    <>
      {GROUPS.filter((g) => story[g.key].length > 0).map((g) => (
        <div key={g.key} className="fm-group">
          <p className="fm-group-title">{g.title}</p>
          <ul className="fm-list">
            {story[g.key].map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      ))}
      {story.unchanged > 0 && (
        <p className="muted small">
          {story.unchanged} other fund{story.unchanged === 1 ? '' : 's'} on the statement already
          match{story.unchanged === 1 ? 'es' : ''} the app.
        </p>
      )}
    </>
  );
}

function Statement({ s }: { s: FoundStatement }) {
  const changes = s.people.some((p) => p.story.headline !== 'Nothing new');
  const sipChanges = s.people.reduce((n, p) => n + p.story.sips.length, 0);
  // a stop is asked about: it is kept as it is unless you untick this
  const sipStops = s.people.reduce((n, p) => n + p.story.sipStops, 0);
  return (
    <li className="fm-statement" data-testid="fm-statement">
      <label className="fm-head">
        <input
          type="checkbox"
          name="id"
          value={s.id}
          defaultChecked={changes}
          disabled={!!s.problem}
        />
        <span>
          <strong>{s.registrar}</strong>, sent {storyDate(s.date)}
        </span>
      </label>
      {s.problem ? (
        <p className="notice warn small">
          {s.problem} <Link href="/settings/statement-passwords">Save its password</Link> (or the
          PAN under Settings &gt; People), then check again.
        </p>
      ) : (
        <>
          {s.people.map((p) => (
            <div key={p.ownerId} className="fm-person">
              <p>
                <strong>{p.name}</strong>: {p.story.headline}
              </p>
              <StoryList story={p.story} />
            </div>
          ))}
          {sipChanges > 0 && (
            <label className="fm-keep small" data-testid="fm-keepsips">
              <input type="checkbox" name="keepsips" value={s.id} defaultChecked={sipStops > 0} />{' '}
              Keep the SIPs as they are in the app (apply the transactions and units only). The SIP
              changes above are then not proposed again for this statement.
            </label>
          )}
        </>
      )}
    </li>
  );
}

/** Monthly update > Mutual funds: look in Gmail for fund statements, see what they change, then apply them. */
export function FundMailCard({ lastScan }: { lastScan: string }) {
  const [checked, check, checking] = useActionState(checkFundStatements, {
    stage: 'idle',
  } as FundMailState);
  const [applied, apply, applying] = useActionState(applyFundStatements, {
    stage: 'idle',
  } as FundMailState);
  const view = applied.stage !== 'idle' && !applying ? applied : checked;
  const waiting = checked.stage === 'checked' ? checked.statements.filter((s) => !s.applied) : [];
  const done = checked.stage === 'checked' ? checked.statements.filter((s) => s.applied) : [];

  return (
    <section className="card wide" aria-labelledby="fm-h">
      <div className="cardhead">
        <h2 id="fm-h">Fund statements from your e-mail</h2>
        <span className="small muted">{lastScan}</span>
      </div>
      <p className="muted small">
        Looks in your Gmail for the statements CAMS, KFintech, NSDL and CDSL sent, opens them with
        the saved PAN and says what they would change: new funds and when they were bought, funds
        sold, new transactions and corrected units. Nothing changes until you press Apply. A
        statement is opened with the person’s PAN or with a password saved on{' '}
        <Link href="/settings/statement-passwords">Statement passwords</Link>.
      </p>
      <form action={check} className="fm-check">
        <button
          className="btn primary"
          type="submit"
          disabled={checking || applying}
          data-testid="fm-check"
        >
          {checking ? 'Looking in your e-mail…' : 'Check e-mail for fund statements'}
        </button>
        <label className="small">
          <input type="checkbox" name="far" /> Look back a year (slower)
        </label>
      </form>

      {view.stage === 'error' && (
        <p className="notice bad" role="alert">
          {view.message}
        </p>
      )}

      {view.stage === 'applied' && (
        <div className="notice ok" role="status" data-testid="fm-applied">
          <p>
            <strong>Applied.</strong> Your funds now include these statements.
          </p>
          <ul className="fm-list">
            {view.results.map((r) => (
              <li key={r.id}>
                {r.date ? `${storyDate(r.date)}: ` : ''}
                {r.outcome === 'failed' || r.outcome === 'gone' ? `Not applied: ${r.text}` : r.text}
              </li>
            ))}
          </ul>
        </div>
      )}

      {view.stage === 'checked' && (
        <>
          {waiting.length === 0 ? (
            <p className="notice ok" role="status" data-testid="fm-none">
              No new fund statement in the last {checked.stage === 'checked' ? checked.days : ''}{' '}
              days
              {done.length > 0
                ? `: the ${done.length} found ${done.length === 1 ? 'is' : 'are'} already in the app.`
                : '.'}{' '}
              To get a fresh one, ask CAMS or KFintech for a statement on{' '}
              <Link href="/import?tab=cas">Import &gt; Fund statement</Link>.
            </p>
          ) : (
            <form action={apply}>
              <input
                type="hidden"
                name="days"
                value={checked.stage === 'checked' ? checked.days : 35}
              />
              <ul className="fm-statements">
                {waiting.map((s) => (
                  <Statement key={s.id} s={s} />
                ))}
              </ul>
              <p className="muted small">
                Each statement is compared with what is on file today; when two overlap, the later
                one has the last word.
              </p>
              <button
                className="btn primary"
                type="submit"
                disabled={applying}
                data-testid="fm-apply"
              >
                {applying ? 'Applying…' : 'Apply the ticked statements'}
              </button>
            </form>
          )}
          {done.length > 0 && waiting.length > 0 && (
            <p className="muted small">
              Already in the app:{' '}
              {done.map((s) => `${s.registrar} ${storyDate(s.date)}`).join(', ')}.
            </p>
          )}
        </>
      )}
    </section>
  );
}
