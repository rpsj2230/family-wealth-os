import Link from 'next/link';
import {
  EMAIL_KINDS,
  EMAIL_KIND_LABEL,
  emailKind,
  explainEntry,
  longDate,
  queueOf,
  skipGroup,
  type AccountChoice,
  type AutomationCard,
  type EmailKind,
  type InboxEntry,
  type SkipGroup,
} from '@fwos/core';
import { AutomationCards } from '@/components/AutomationCards';
import { ListingTools } from '@/components/ListingTools';
import { Tabs } from '@/components/Tabs';
import { EntryTools } from './EntryTools';
import { ReviewCard, RestoreButton } from './Parts';
import '@/components/datain.css';

export const INBOX_TABS = ['review', 'all', 'recorded', 'skipped', 'automation'] as const;
export type InboxTab = (typeof INBOX_TABS)[number];

const SKIP_LABEL: Record<SkipGroup | 'all', string> = {
  all: 'All skipped',
  notbalance: 'Not a balance email',
  older: 'Older than what you have',
  dismissed: 'Ignored by you',
  problem: 'Reader problems',
};

/** The inbox as a review queue: what waits for you, what was recorded, what was set aside and why, and how the reader is doing. */
export function InboxBoard({
  base,
  tab,
  filter,
  entries,
  accounts,
  automation,
  label,
  aiReady,
  kind = 'all',
  demo = false,
}: {
  base: string;
  tab: InboxTab;
  filter: SkipGroup | 'all';
  /** the kind of e-mail shown (deposit alerts, statements, …); 'all' for every kind */
  kind?: EmailKind | 'all';
  entries: InboxEntry[];
  accounts: AccountChoice[];
  automation: AutomationCard[];
  label: string;
  aiReady: boolean;
  demo?: boolean;
}) {
  const review = entries.filter((m) => queueOf(m) === 'review');
  const recorded = entries.filter((m) => queueOf(m) === 'recorded');
  const skipped = entries.filter((m) => skipGroup(m) !== null);
  const counts: Record<SkipGroup | 'all', number> = {
    all: skipped.length,
    notbalance: 0,
    older: 0,
    dismissed: 0,
    problem: 0,
  };
  for (const m of skipped) counts[skipGroup(m)!]++;
  const shownSkipped = filter === 'all' ? skipped : skipped.filter((m) => skipGroup(m) === filter);
  const ofKind = (list: InboxEntry[]) =>
    kind === 'all' ? list : list.filter((m) => emailKind(m) === kind);
  const kindBar = (list: InboxEntry[]) => (
    <KindBar base={base} tab={tab} kind={kind} entries={list} />
  );

  return (
    <>
      <Tabs
        base={base}
        current={tab}
        tabs={[
          { key: 'review', label: 'Needs your review', badge: review.length },
          { key: 'all', label: 'All fetched', badge: entries.length || null },
          { key: 'recorded', label: 'Recorded' },
          { key: 'skipped', label: 'Skipped', badge: counts.problem || null },
          { key: 'automation', label: 'Automation' },
        ]}
      />

      {tab === 'review' && (
        <section aria-label="Needs your review">
          {review.length === 0 ? (
            <div className="empty card">
              <p>
                <strong>Nothing is waiting for you.</strong>
              </p>
              <p className="small">
                Balance alerts that come from your bank’s own address and match one account are
                recorded by themselves. Anything uncertain appears here with the reason.
              </p>
              <p>
                <Link className="btn" href={demo ? '/demo/monthly' : '/monthly'}>
                  Go to the Monthly update
                </Link>
              </p>
            </div>
          ) : (
            <>
              <p className="muted small">
                Each message below could not be recorded safely by itself. Apply it to an account,
                or ignore it. Applying counts as this month’s value for that account.
              </p>
              {kindBar(review)}
              {ofKind(review).map((m) => (
                <ReviewCard key={m.id} entry={m} accounts={accounts} demo={demo} />
              ))}
            </>
          )}
        </section>
      )}

      {tab === 'all' && (
        <section aria-label="All fetched">
          <p className="muted small">
            Every email the reader fetched from the label <strong>{label}</strong>, newest first,
            whatever its format: what was read from it and what happened. One that waits for you can
            be recorded under <Link href={`${base}?tab=review`}>Needs your review</Link>, typing the
            number when nothing could be read.
          </p>
          {kindBar(entries)}
          <MessageList
            entries={ofKind(entries)}
            demo={demo}
            empty={kind === 'all' ? 'No email has been fetched yet.' : emptyKind(kind)}
          />
        </section>
      )}

      {tab === 'recorded' && (
        <section aria-label="Recorded">
          <p className="muted small">
            Balances and statements that were taken in, by the reader or by you.
          </p>
          {kindBar(recorded)}
          <MessageList
            entries={ofKind(recorded)}
            demo={demo}
            empty={
              kind === 'all'
                ? 'Nothing has been recorded from email yet.'
                : 'No email of this kind.'
            }
          />
        </section>
      )}

      {tab === 'skipped' && (
        <section aria-label="Skipped">
          <p className="muted small">
            Nothing was recorded from these. Each line says why, so you can tell a harmless skip
            from something to fix.
          </p>
          <nav className="outcomebar" aria-label="Filter by reason">
            {(Object.keys(SKIP_LABEL) as (SkipGroup | 'all')[]).map((k) => (
              <Link
                key={k}
                href={`${base}?tab=skipped${k === 'all' ? '' : `&f=${k}`}`}
                className={`fchip ${filter === k ? 'on' : ''}`}
                aria-current={filter === k ? 'true' : undefined}
                scroll={false}
              >
                {SKIP_LABEL[k]} <span className="muted small">{counts[k]}</span>
              </Link>
            ))}
          </nav>
          <MessageList entries={shownSkipped} demo={demo} empty="Nothing here." />
        </section>
      )}

      {tab === 'automation' && (
        <section aria-label="Automation">
          <AutomationCards cards={automation} />
          <div className="card">
            <h2>How emails get in</h2>
            <ol className="howto small">
              <li>
                In Gmail, make a filter for your banks’ alert addresses (and the fund registrars)
                that applies the label <strong>{label}</strong>.
              </li>
              <li>
                The reader opens that label every hour. A balance from the bank’s own address that
                matches exactly one account is recorded at once.
              </li>
              <li>
                Anything else waits under <Link href={`${base}?tab=review`}>Needs your review</Link>{' '}
                with the reason.
              </li>
              <li>
                Fund statements (CAS) and Form 26AS or AIS files sent to the same label are imported
                by themselves; see <Link href="/import">Import</Link>.
              </li>
            </ol>
            {!aiReady && (
              <p className="small">
                PDF bank statements need an AI key that is switched on: add a free one in{' '}
                <Link href="/settings#email">Settings, Connections</Link>.
              </p>
            )}
          </div>
        </section>
      )}
    </>
  );
}

function MessageList({
  entries,
  demo,
  empty,
}: {
  entries: InboxEntry[];
  demo: boolean;
  empty: string;
}) {
  if (entries.length === 0) return <p className="empty card">{empty}</p>;
  return (
    <ListingTools
      name="inbox"
      listCols={[
        { key: 'date', label: 'Date' },
        { key: 'from', label: 'From' },
        { key: 'kind', label: 'Kind' },
        { key: 'outcome', label: 'Result' },
      ]}
    >
      <ul className="list nobullet" style={{ margin: 0 }}>
        {entries.map((m) => {
          const e = explainEntry(m);
          const q = queueOf(m);
          return (
            <li
              key={m.id}
              data-item
              data-f-date={m.receivedOn ?? ''}
              data-f-from={m.fromDomain ?? ''}
              data-f-kind={EMAIL_KIND_LABEL[emailKind(m)]}
              data-f-outcome={e.headline}
              className={`inbox-card ${q}`}
            >
              <h3>{m.subject || '(no subject)'}</h3>
              <p className="muted small meta">
                <span className="chip tiny">{EMAIL_KIND_LABEL[emailKind(m)]}</span> From{' '}
                {m.fromDomain || 'unknown sender'}
                {m.receivedOn ? ` · ${longDate(m.receivedOn)}` : ''}
              </p>
              <p>
                <strong>{e.headline}</strong>
              </p>
              <p className="why small">{e.why}</p>
              {q === 'dismissed' && <RestoreButton id={m.id} demo={demo} />}
              {q === 'problem' && <p className="next small">{e.next}</p>}
              <EntryTools entry={m} demo={demo} />
            </li>
          );
        })}
      </ul>
    </ListingTools>
  );
}

/** Chips to show one kind of e-mail (deposit alerts, credit and debit alerts, statements, …), each with how many there are. */
function KindBar({
  base,
  tab,
  kind,
  entries,
}: {
  base: string;
  tab: InboxTab;
  kind: EmailKind | 'all';
  entries: InboxEntry[];
}) {
  const count = new Map<EmailKind, number>();
  for (const m of entries) count.set(emailKind(m), (count.get(emailKind(m)) ?? 0) + 1);
  // every kind is offered, with 0 where none came, so it is plain what has and has not arrived
  const kinds = EMAIL_KINDS;
  return (
    <nav className="outcomebar" aria-label="Show one kind of e-mail">
      <Link
        href={`${base}?tab=${tab}`}
        className={`fchip ${kind === 'all' ? 'on' : ''}`}
        aria-current={kind === 'all' ? 'true' : undefined}
        scroll={false}
      >
        All kinds <span className="muted small">{entries.length}</span>
      </Link>
      {kinds.map((k) => (
        <Link
          key={k}
          href={`${base}?tab=${tab}&k=${k}`}
          className={`fchip ${kind === k ? 'on' : ''} ${(count.get(k) ?? 0) === 0 ? 'none' : ''}`}
          aria-current={kind === k ? 'true' : undefined}
          scroll={false}
        >
          {EMAIL_KIND_LABEL[k]} <span className="muted small">{count.get(k) ?? 0}</span>
        </Link>
      ))}
    </nav>
  );
}

/** What an empty kind means, and where to look instead. */
function emptyKind(kind: EmailKind): string {
  if (kind === 'cas')
    return 'No fund statement came under the label. Fund statements are also read straight from your mailbox: every one, read or not, is listed under Settings → Statement passwords → Statements received by e-mail.';
  if (kind === 'statement')
    return 'No bank statement came under the label yet. Make sure your banks’ e-statements get the label (Automation tab); every one, read or not, is also listed under Settings → Statement passwords.';
  if (kind === 'tax') return 'No Form 26AS or AIS came under the label.';
  return 'No email of this kind.';
}
