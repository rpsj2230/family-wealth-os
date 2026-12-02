import Link from '@/components/Link';
import { STATUS_LABEL, statementsBySender, type StatementReportRow } from '@/lib/statement-report';
import './statement-report.css';

const day = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

/**
 * The statements that came by e-mail (Bank emails > Statements): by bank or registrar, how many came, were read and were not; then
 * the ones not read with what to do, and the ones read.
 */
export function StatementReport({
  report,
  settingsBase = '/settings',
}: {
  report: { problems: StatementReportRow[]; read: StatementReportRow[] };
  /** where Settings is (the public sample has its own) */
  settingsBase?: string;
}) {
  const all = [...report.problems, ...report.read];
  const senders = statementsBySender(all);
  if (all.length === 0)
    return (
      <p className="empty card">
        No statement came by e-mail in the last six months. Make sure your banks’ e-statements get
        the label (Automation tab).
      </p>
    );
  return (
    <>
      <div className="sr-wrap">
        <table className="tbl sr-senders">
          <caption className="sr-only">Statements by bank</caption>
          <thead>
            <tr>
              <th scope="col">From</th>
              <th scope="col" className="num">
                Came
              </th>
              <th scope="col" className="num">
                Read
              </th>
              <th scope="col" className="num">
                Not read
              </th>
              <th scope="col">Latest</th>
            </tr>
          </thead>
          <tbody>
            {senders.map((s) => (
              <tr key={`${s.kind}-${s.from}`} className={s.notRead ? 'sr-bad' : ''}>
                <th scope="row">
                  {s.from}
                  <span className="muted small sr-sub">
                    {s.kind === 'fund' ? 'Fund statements' : 'Bank statements'}
                  </span>
                </th>
                <td className="num" data-label="Came">
                  {s.came}
                </td>
                <td className="num" data-label="Read">
                  {s.read}
                </td>
                <td className="num" data-label="Not read">
                  {s.notRead}
                  {s.waitsFor && (
                    <span className="muted small sr-sub">{STATUS_LABEL[s.waitsFor]}</span>
                  )}
                </td>
                <td data-label="Latest">{day(s.last)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {report.problems.length === 0 ? (
        <p className="notice ok">Every statement that came by e-mail was read.</p>
      ) : (
        <>
          <h3 className="sr-h">Not read: what to do</h3>
          <ReportTable rows={report.problems} caption="Not read: what to do" base={settingsBase} />
        </>
      )}
      {report.read.length > 0 && (
        <details className="disclose">
          <summary>Read ({report.read.length})</summary>
          <ReportTable rows={report.read} caption="Read" base={settingsBase} />
        </details>
      )}
    </>
  );
}

function ReportTable({
  rows,
  caption,
  base,
}: {
  rows: StatementReportRow[];
  caption: string;
  base: string;
}) {
  return (
    <div className="sr-wrap">
      <table className="tbl sp-report">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Came on</th>
            <th scope="col">From</th>
            <th scope="col">What happened</th>
            {rows.some((r) => r.todo) && <th scope="col">What to do</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={`${r.date}-${r.from}-${i}`} className={`sp-r-${r.status}`}>
              <td data-label="Came on">{day(r.date)}</td>
              <td data-label="From">
                {r.from}
                <span className="muted small sr-sub">
                  {r.kind === 'fund' ? 'Fund statement' : 'Bank statement'}
                  {r.person ? ` · ${r.person}` : ''}
                </span>
              </td>
              <td data-label="What happened">
                <span className="sp-state">{STATUS_LABEL[r.status]}</span>
                <span className="muted small">{r.what}</span>
              </td>
              {rows.some((x) => x.todo) && (
                <td data-label="What to do">
                  {r.todo ?? ''}
                  {r.layoutId && (
                    <>
                      {' '}
                      <Link href={`${base}/statement-passwords?layout=${r.layoutId}#formats`}>
                        Make a format from its layout
                      </Link>
                    </>
                  )}
                  {(r.status === 'password' || r.status === 'account') && (
                    <>
                      {' '}
                      <Link
                        href={
                          r.status === 'password'
                            ? `${base}/statement-passwords`
                            : base.startsWith('/demo')
                              ? '/demo/accounts'
                              : '/accounts?tab=banks'
                        }
                      >
                        {r.status === 'password' ? 'Open Statement passwords' : 'Open Accounts'}
                      </Link>
                    </>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
