import Link from 'next/link';
import { PageHead } from '@/components/PageHead';
import type { statementPasswordGrid } from '@/lib/statement-password-grid';
import { STATUS_LABEL, type StatementReportRow } from '@/lib/statement-report';
import type { StatementFormat } from '@fwos/ingest';
import type { FormResult } from '../actions';
import type { FormatTestResult } from './actions';
import { FormatEditor } from './FormatEditor';

/**
 * The same bank, however it is written ("Equitas" on file, "Equitas Small Finance Bank" in a format): the distinctive words of the
 * shorter name (without "bank", "small finance", "ltd"...) are all in the longer one.
 */
const GENERIC = new Set([
  'bank',
  'small',
  'finance',
  'ltd',
  'limited',
  'the',
  'of',
  'co',
  'cooperative',
]);
const core = (s: string) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !GENERIC.has(w));
const sameBank = (a: string, b: string) => {
  const [x, y] = [core(a), core(b)].sort((p, q) => p.length - q.length) as [string[], string[]];
  return x.length > 0 && x.every((w) => y.includes(w));
};
import { PasswordForm } from './PasswordForm';
import '../settings.css';
import './statement-passwords.css';

const day = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

/**
 * Settings > Statement passwords, as shown: the form to save one and the grid of banks by person. Used by the signed-in page and the
 * public sample (which passes no remove action, and whose form is switched off).
 */
export function StatementPasswordsView({
  people,
  banks,
  grid,
  owner,
  bank,
  base,
  fund,
  report,
  remove,
  clearFund,
  formats,
  formatBanks,
  newFormat,
  saveFormat,
  testFormat,
  deleteFormat,
}: {
  people: { id: string; name: string }[];
  banks: { id: string; name: string }[];
  grid: ReturnType<typeof statementPasswordGrid>;
  owner?: string | undefined;
  bank?: string | undefined;
  /** '/settings' or '/demo/settings' */
  base: string;
  /** fund statements (CAS): whether the PAN is saved (it is tried first) and how many other passwords are */
  fund: { ownerId: string; panSaved: boolean; extra: number }[];
  /** every statement that came by e-mail, problems first */
  report: { problems: StatementReportRow[]; read: StatementReportRow[] };
  /** absent on the public sample */
  remove?: ((f: FormData) => Promise<void>) | undefined;
  clearFund?: ((f: FormData) => Promise<void>) | undefined;
  /** the statement formats in force (yours, then each built-in one or your copy of it), and the banks you hold with the last day
   * their statements on file cover */
  formats: StatementFormat[];
  formatBanks: { name: string; statementsTo: string | null }[];
  /** a new format started from a statement that could not be read: its bank and its masked layout */
  newFormat?: { bank: string; sample: string } | null | undefined;
  saveFormat?: ((p: FormResult | null, f: FormData) => Promise<FormResult>) | undefined;
  testFormat?: ((p: FormatTestResult | null, f: FormData) => Promise<FormatTestResult>) | undefined;
  deleteFormat?: ((f: FormData) => Promise<void>) | undefined;
}) {
  const sample = !remove;
  const cellHref = (ownerId: string, bankId: string) =>
    `${base}/statement-passwords?owner=${ownerId}&bank=${bankId}#pw-form`;
  return (
    <>
      <p>
        <Link href={base}>← Settings</Link>
      </p>
      <PageHead
        title="Statement passwords"
        subtitle="The password of each person’s e-mailed statements: one per bank per person, and for fund statements (CAS). Every statement is then opened and read by itself: by rule first, and by AI only for a layout the rules do not know yet. Passwords are never shown again, only whether one is saved. Below: every statement that came by e-mail, and what to do about any that was not read."
        pills={[
          { label: `${grid.saved} saved`, tone: 'ok' },
          ...(grid.missing > 0
            ? [{ label: `${grid.missing} missing`, tone: 'warn' as const }]
            : [{ label: 'none missing', tone: 'ok' as const }]),
          ...(report.problems.length > 0
            ? [
                {
                  label: `${report.problems.length} statement${report.problems.length === 1 ? '' : 's'} not read`,
                  tone: 'bad' as const,
                },
              ]
            : []),
        ]}
      />

      <section className="card" aria-labelledby="sp-add-h">
        <h2 id="sp-add-h">Save a password</h2>
        <p className="muted small">
          Banks often use a mix of the name and date of birth, or the customer ID; the bank’s e-mail
          says which. Your PAN, in capitals and in small letters, is always tried first, so a bank
          that uses the PAN needs nothing here.
        </p>
        <PasswordForm
          people={people}
          banks={banks}
          owner={owner}
          bank={bank}
          disabled={sample || people.length === 0 || banks.length === 0}
        />
      </section>

      <section className="card" aria-labelledby="sp-grid-h">
        <h2 id="sp-grid-h">By bank and person</h2>
        {grid.rows.length === 0 ? (
          <p className="empty">No bank account is recorded yet.</p>
        ) : (
          <div className="sp-wrap">
            <table className="tbl sp-grid">
              <thead>
                <tr>
                  <th scope="col">Bank</th>
                  {people.map((p) => (
                    <th scope="col" key={p.id}>
                      {p.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {grid.rows.map((r) => (
                  <tr key={r.bank.id}>
                    <th scope="row">{r.bank.name}</th>
                    {r.cells.map((c) => {
                      const who = people.find((p) => p.id === c.ownerId)?.name ?? '';
                      return (
                        <td
                          key={c.ownerId}
                          className={c.savedOn ? 'sp-ok' : c.holds ? 'sp-miss' : 'sp-none'}
                          data-label={who}
                        >
                          {c.savedOn ? (
                            <>
                              <span className="sp-state">✓ Saved {day(c.savedOn)}</span>
                              <span className="sp-acts">
                                <Link
                                  href={cellHref(c.ownerId, r.bank.id)}
                                  aria-label={`Change the ${r.bank.name} password for ${who}`}
                                >
                                  Change
                                </Link>
                                <form action={remove}>
                                  <input type="hidden" name="owner" value={c.ownerId} />
                                  <input type="hidden" name="bank" value={r.bank.id} />
                                  <button
                                    disabled={sample}
                                    className="linkbtn"
                                    aria-label={`Remove the ${r.bank.name} password for ${who}`}
                                  >
                                    Remove
                                  </button>
                                </form>
                              </span>
                            </>
                          ) : c.holds ? (
                            <>
                              <span className="sp-state">Missing</span>
                              <span className="sp-acts">
                                <Link
                                  href={cellHref(c.ownerId, r.bank.id)}
                                  aria-label={`Add the ${r.bank.name} password for ${who}`}
                                >
                                  Add
                                </Link>
                              </span>
                            </>
                          ) : (
                            <span className="sp-state muted">No account</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
                <tr className="sp-fund">
                  <th scope="row">
                    Fund statements (CAS)
                    <span className="muted small sp-sub">CAMS, KFintech, CDSL, NSDL</span>
                  </th>
                  {people.map((p) => {
                    const f = fund.find((x) => x.ownerId === p.id);
                    const ok = !!f?.panSaved || (f?.extra ?? 0) > 0;
                    return (
                      <td key={p.id} className={ok ? 'sp-ok' : 'sp-miss'} data-label={p.name}>
                        <span className="sp-state">
                          {f?.panSaved ? '✓ PAN saved' : 'PAN not saved'}
                          {f && f.extra > 0 ? ` · ${f.extra} other` : ''}
                        </span>
                        <span className="sp-acts">
                          {f?.panSaved ? null : (
                            <Link href={`${base}?tab=people`}>Save the PAN</Link>
                          )}
                          <Link
                            href={cellHref(p.id, 'fund')}
                            aria-label={`Add a fund statement password for ${p.name}`}
                          >
                            Add
                          </Link>
                          {f && f.extra > 0 && (
                            <form action={clearFund}>
                              <input type="hidden" name="owner" value={p.id} />
                              <button
                                disabled={sample}
                                className="linkbtn"
                                aria-label={`Remove the fund statement passwords for ${p.name}`}
                              >
                                Remove
                              </button>
                            </form>
                          )}
                        </span>
                      </td>
                    );
                  })}
                </tr>
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small">
          A fund statement opens with the PAN, in capitals or small letters; save another password
          only when the statement was asked for with a different one.
        </p>
      </section>

      <section className="card" aria-labelledby="sf-h" id="formats">
        <h2 id="sf-h">Statement formats by bank</h2>
        <p className="muted small">
          How each bank’s PDF statement is laid out, so it is read by rules and never needs the AI.
          The app comes with a format for each of your banks, written from the bank’s own e-mailed
          statement; open one to see it, test it on a sample, or change it (your copy then reads
          that bank’s statements, and removing it puts the built-in one back). A statement is read
          with the first format whose phrases it prints, and by the standard rules when none fits. A
          format that finds nothing gives way to the standard rules, so a statement is never lost to
          a stale format.
        </p>
        <div className="sp-wrap">
          <table className="tbl sf-table">
            <thead>
              <tr>
                <th scope="col">Bank</th>
                <th scope="col">Read with</th>
                <th scope="col">Statements on file up to</th>
              </tr>
            </thead>
            <tbody>
              {[
                ...formatBanks,
                ...formats
                  .filter((f) => !formatBanks.some((b) => sameBank(b.name, f.bank)))
                  .filter((f, i, all) => all.findIndex((g) => sameBank(g.bank, f.bank)) === i)
                  .map((f) => ({ name: f.bank, statementsTo: null })),
              ].map((b) => {
                const mine = formats.filter((f) => sameBank(f.bank, b.name));
                return (
                  <tr key={b.name}>
                    <th scope="row">{b.name}</th>
                    <td data-label="Read with">
                      {mine.length === 0
                        ? 'Standard rules'
                        : mine
                            .map(
                              (f) =>
                                `${f.name}${f.builtIn ? ' (built in)' : f.replaces ? ' (your copy)' : ''}${f.enabled ? '' : ' (off)'}`,
                            )
                            .join(', ')}
                    </td>
                    <td data-label="Statements on file up to">
                      {b.statementsTo ? day(b.statementsTo) : 'none yet'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {formats.map((f) => (
          <details key={f.id} className="disclose sf-item">
            <summary>
              {f.bank}: {f.name}
              {f.builtIn ? (
                <span className="sf-badge">Built in</span>
              ) : f.replaces ? (
                <span className="sf-badge mine">Your copy</span>
              ) : (
                <span className="sf-badge mine">Yours</span>
              )}
              {f.enabled ? '' : ' (off)'}
            </summary>
            <dl className="sf-facts">
              <dt>Picked when the statement prints</dt>
              <dd>{f.identify.join(' · ') || '—'}</dd>
              <dt>Transactions start after</dt>
              <dd>{f.tableStart || 'the top'}</dd>
              <dt>And end at</dt>
              <dd>
                {f.tableEnd
                  ? f.tableEnd
                      .split(',')
                      .map((w) => w.trim())
                      .join(' · ')
                  : 'the end'}
              </dd>
              {f.skip.length > 0 && (
                <>
                  <dt>Lines left out</dt>
                  <dd>{f.skip.join(' · ')}</dd>
                </>
              )}
              {f.accountStart && (
                <>
                  <dt>Each account starts at</dt>
                  <dd>{f.accountStart}</dd>
                </>
              )}
              <dt>Narration</dt>
              <dd>
                {f.wrap === 'around'
                  ? 'around the date line'
                  : f.wrap === 'before'
                    ? 'above the date line'
                    : 'below the date line'}
              </dd>
            </dl>
            <FormatEditor format={f} save={saveFormat} test={testFormat} />
            {deleteFormat && !f.builtIn && (
              <form action={deleteFormat} className="sf-delete">
                <input type="hidden" name="id" value={f.id} />
                <button className="linkbtn">
                  {f.replaces ? 'Remove my copy (put the built-in one back)' : 'Remove this format'}
                </button>
                <span className="muted small">
                  {' '}
                  {f.replaces
                    ? 'The bank’s statements are then read by the built-in format again.'
                    : 'The bank’s statements are then read by the standard rules.'}
                </span>
              </form>
            )}
          </details>
        ))}
        <details className="disclose sf-item" open={!!newFormat}>
          <summary>
            {newFormat
              ? `New format for ${newFormat.bank}, from a statement not read`
              : 'Add a format'}
          </summary>
          <FormatEditor
            format={{
              id: '',
              bank: newFormat?.bank ?? '',
              name: '',
              identify: [],
              tableStart: null,
              tableEnd: null,
              skip: [],
              dateOrder: 'dmy',
              wrap: 'after',
              enabled: true,
              sample: newFormat?.sample ?? '',
            }}
            save={saveFormat}
            test={testFormat}
          />
        </details>
      </section>

      <section className="card" aria-labelledby="sp-rep-h" id="report">
        <h2 id="sp-rep-h">Statements received by e-mail</h2>
        <p className="muted small">
          Every bank statement and fund statement the mailbox jobs found in the last six months.
          They are read by rule first; the AI is asked only for the balance of a layout the rules do
          not know yet, and that statement is listed here so its layout can be added. One that was
          not read is tried again on every run.
        </p>
        {report.problems.length === 0 ? (
          <p className="notice ok">Every statement that came by e-mail was read.</p>
        ) : (
          <ReportTable rows={report.problems} caption="Not read: what to do" base={base} />
        )}
        {report.read.length > 0 && (
          <details className="disclose">
            <summary>Read ({report.read.length})</summary>
            <ReportTable rows={report.read} caption="Read" base={base} />
          </details>
        )}
      </section>
    </>
  );
}

function ReportTable({
  rows,
  caption,
  base = '/settings',
}: {
  rows: StatementReportRow[];
  caption: string;
  base?: string;
}) {
  return (
    <div className="sp-wrap">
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
                <span className="muted small sp-sub">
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
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
