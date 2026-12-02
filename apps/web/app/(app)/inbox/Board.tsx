import Link from '@/components/Link';
import {
  EMAIL_KINDS,
  EMAIL_KIND_LABEL,
  emailKind,
  explainEntry,
  inboxSummary,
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
import { StatementReport } from '@/components/StatementReport';
import type { StatementReportRow } from '@/lib/statement-report';
import { ListingTools } from '@/components/ListingTools';
import { Tabs } from '@/components/Tabs';
import { EntryTools } from './EntryTools';
import { ReviewCard, RestoreButton } from './Parts';
import '@/components/datain.css';

export const INBOX_TABS = [
  'overview',
  'review',
  'all',
  'recorded',
  'skipped',
  'statements',
  'automation',
] as const;
export type InboxTab = (typeof INBOX_TABS)[number];

const SKIP_LABEL: Record<SkipGroup | 'all', string> = {
  all: 'All skipped',
  notbalance: 'Not a balance email',
  older: 'Older than what you have',
  dismissed: 'Ignored by you',
  problem: 'Reader problems',
};

/**
 * The bank e-mails: an overview of how many of each kind came and what became of them; the review queue; every e-mail fetched, recorded
 * and set aside (each with why); every statement that came by e-mail and what to do about one not read; and how the reader is doing.
 */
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
  report,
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
  /** the statements that came by e-mail (bank and fund), read or not */
  report?: { problems: StatementReportRow[]; read: StatementReportRow[] } | undefined;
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
  const ofKind = (list: InboxEntry[]) =>
    kind === 'all' ? list : list.filter((m) => emailKind(m) === kind);
  const shownSkipped = ofKind(
    filter === 'all' ? skipped : skipped.filter((m) => skipGroup(m) === filter),
  );
  const summary = inboxSummary(entries);
  const stmtCame = report ? report.problems.length + report.read.length : 0;
  const settingsBase = demo ? '/demo/settings' : '/settings';
  const kindBar = (list: InboxEntry[]) => (
    <KindBar
      base={base}
      tab={tab}
      kind={kind}
      entries={list}
      extra={tab === 'skipped' && filter !== 'all' ? `&f=${filter}` : ''}
    />
  );

  return (
    <>
      <Tabs
        base={base}
        current={tab}
        tabs={[
          { key: 'overview', label: 'Overview' },
          { key: 'review', label: 'Needs your review', badge: review.length },
          { key: 'all', label: 'All fetched', badge: entries.length || null },
          { key: 'recorded', label: 'Recorded' },
          { key: 'skipped', label: 'Skipped', badge: counts.problem || null },
          { key: 'statements', label: 'Statements', badge: report?.problems.length || null },
          { key: 'automation', label: 'Automation' },
        ]}
      />

      {tab === 'overview' && (
        <section aria-label="Overview">
          <p className="muted small">
            Every e-mail the reader fetched from the label <strong>{label}</strong>
            {summary.from && summary.to
              ? `, ${longDate(summary.from)} to ${longDate(summary.to)}`
              : ''}
            , by kind: how many came, how many were recorded, how many wait for you, how many needed
            nothing (or you ignored) and how many failed. Each number opens those e-mails.
          </p>
          <div className="ib-wrap">
            <table className="tbl ib-summary">
              <caption className="sr-only">E-mails by kind</caption>
              <thead>
                <tr>
                  <th scope="col">Kind</th>
                  <th scope="col" className="num">
                    Came
                  </th>
                  <th scope="col" className="num">
                    Recorded
                  </th>
                  <th scope="col" className="num">
                    Waiting for you
                  </th>
                  <th scope="col" className="num">
                    Nothing to record
                  </th>
                  <th scope="col" className="num">
                    Failed
                  </th>
                  <th scope="col">Latest</th>
                </tr>
              </thead>
              <tbody>
                {summary.rows.map((r) => {
                  const cell = (n: number, href: string, label: string, tone = '') =>
                    n === 0 ? (
                      <span className="muted">0</span>
                    ) : (
                      <Link
                        href={href}
                        className={tone}
                        aria-label={`${n} ${label}: ${EMAIL_KIND_LABEL[r.kind]}`}
                      >
                        {n}
                      </Link>
                    );
                  const k = `&k=${r.kind}`;
                  return (
                    <tr key={r.kind} className={r.came === 0 ? 'ib-none' : ''}>
                      <th scope="row">{EMAIL_KIND_LABEL[r.kind]}</th>
                      <td className="num" data-label="Came">
                        {cell(r.came, `${base}?tab=all${k}`, 'came')}
                      </td>
                      <td className="num" data-label="Recorded">
                        {cell(r.recorded, `${base}?tab=recorded${k}`, 'recorded', 'ib-ok')}
                      </td>
                      <td className="num" data-label="Waiting">
                        {cell(r.waiting, `${base}?tab=review${k}`, 'waiting', 'ib-warn')}
                      </td>
                      <td className="num" data-label="Nothing to do">
                        {cell(r.setAside, `${base}?tab=skipped${k}`, 'set aside')}
                      </td>
                      <td className="num" data-label="Failed">
                        {cell(r.failed, `${base}?tab=skipped&f=problem${k}`, 'failed', 'ib-bad')}
                      </td>
                      <td data-label="Latest">{r.last ? longDate(r.last) : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">All e-mails</th>
                  <td className="num" data-label="Came">
                    {summary.total.came}
                  </td>
                  <td className="num" data-label="Recorded">
                    {summary.total.recorded}
                  </td>
                  <td className="num" data-label="Waiting">
                    {summary.total.waiting}
                  </td>
                  <td className="num" data-label="Nothing to do">
                    {summary.total.setAside}
                  </td>
                  <td className="num" data-label="Failed">
                    {summary.total.failed}
                  </td>
                  <td data-label="Latest">{summary.to ? longDate(summary.to) : '—'}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          {report && (
            <p className={`notice ${report.problems.length ? 'warn' : 'ok'} ib-stmts`}>
              <strong>Statements, last six months:</strong> {stmtCame} came by e-mail
              {stmtCame > 0
                ? `, ${report.read.length} read${report.problems.length ? `, ${report.problems.length} not read` : ''}`
                : ''}
              .{' '}
              <Link href={`${base}?tab=statements`}>
                {report.problems.length ? 'See what to do' : 'See them by bank'}
              </Link>
            </p>
          )}
        </section>
      )}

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
                href={`${base}?tab=skipped${k === 'all' ? '' : `&f=${k}`}${kind === 'all' ? '' : `&k=${kind}`}`}
                className={`fchip ${filter === k ? 'on' : ''}`}
                aria-current={filter === k ? 'true' : undefined}
                scroll={false}
              >
                {SKIP_LABEL[k]} <span className="muted small">{counts[k]}</span>
              </Link>
            ))}
          </nav>
          {kindBar(filter === 'all' ? skipped : skipped.filter((m) => skipGroup(m) === filter))}
          <MessageList entries={shownSkipped} demo={demo} empty="Nothing here." />
        </section>
      )}

      {tab === 'statements' && (
        <section aria-label="Statements" id="report">
          <p className="muted small">
            Every bank statement and fund statement (CAS) that came by e-mail in the last six
            months, by bank, and what became of each. They are read by each bank’s format (
            <Link href={`${settingsBase}/statement-passwords#formats`}>Statement formats</Link>), by
            the standard rules when no format fits, and by the AI only for the balance of a layout
            the rules do not know. One that was not read is tried again once a day, and whenever you
            press Check bank mail now, so it goes in by itself once what it waits for is added.
          </p>
          {report ? (
            <StatementReport report={report} settingsBase={settingsBase} />
          ) : (
            <p className="empty card">The statements could not be loaded.</p>
          )}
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
                The reader opens that label every 4 hours. A balance from the bank’s own address
                that matches exactly one account is recorded at once.
              </li>
              <li>
                Anything else waits under <Link href={`${base}?tab=review`}>Needs your review</Link>{' '}
                with the reason.
              </li>
              <li>
                Bank statements (PDF) are opened with the passwords under{' '}
                <Link href={`${settingsBase}/statement-passwords`}>Statement passwords</Link> and
                read by each bank’s format; each goes on the account whose number it prints.
              </li>
              <li>
                Fund statements (CAS) and Form 26AS or AIS files sent to the same label are imported
                by themselves; see <Link href="/import">Import</Link>.
              </li>
            </ol>
            {!aiReady && (
              <p className="small">
                A statement whose layout no format knows has only its balance read, by the AI, and
                no AI key is switched on: add a free one in{' '}
                <Link href="/settings#email">Settings, Connections</Link>, or add the bank’s format.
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
  extra = '',
}: {
  base: string;
  tab: InboxTab;
  kind: EmailKind | 'all';
  entries: InboxEntry[];
  /** more of the address to keep (the skipped tab's reason) */
  extra?: string;
}) {
  const count = new Map<EmailKind, number>();
  for (const m of entries) count.set(emailKind(m), (count.get(emailKind(m)) ?? 0) + 1);
  // every kind is offered, with 0 where none came, so it is plain what has and has not arrived
  const kinds = EMAIL_KINDS;
  return (
    <nav className="outcomebar" aria-label="Show one kind of e-mail">
      <Link
        href={`${base}?tab=${tab}${extra}`}
        className={`fchip ${kind === 'all' ? 'on' : ''}`}
        aria-current={kind === 'all' ? 'true' : undefined}
        scroll={false}
      >
        All kinds <span className="muted small">{entries.length}</span>
      </Link>
      {kinds.map((k) => (
        <Link
          key={k}
          href={`${base}?tab=${tab}${extra}&k=${k}`}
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
    return 'No fund statement came under the label. Fund statements are also read straight from your mailbox: every one, read or not, is listed under the Statements tab.';
  if (kind === 'statement')
    return 'No bank statement came under the label yet. Make sure your banks’ e-statements get the label (Automation tab); every one, read or not, is listed under the Statements tab.';
  if (kind === 'tax') return 'No Form 26AS or AIS came under the label.';
  return 'No email of this kind.';
}
