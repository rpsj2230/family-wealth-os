import Link from '@/components/Link';
import { formatInr, type Disagreement, type StatementCoverageRow } from '@fwos/core';
import { niceDate } from '@/lib/dates';
import './statement-shelf.css';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const month = (k: string) => `${MON[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}`;
const range = (r: { from: string; to: string }) =>
  r.from === r.to ? month(r.from) : `${month(r.from)} – ${month(r.to)}`;
const expand = (rs: { from: string; to: string }[]) => {
  const out: string[] = [];
  for (const r of rs)
    for (let m = r.from; m <= r.to;) {
      out.push(m);
      const y = Number(m.slice(0, 4));
      const mo = Number(m.slice(5, 7));
      m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
    }
  return out;
};
const toRanges = (keys: string[]) => {
  const out: { from: string; to: string }[] = [];
  for (const k of [...keys].sort()) {
    const last = out[out.length - 1];
    if (last && expand([{ from: last.to, to: k }]).length === 2) last.to = k;
    else out.push({ from: k, to: k });
  }
  return out;
};
const days = (q: { from: string; to: string }) =>
  q.from === q.to ? niceDate(q.from) : `${niceDate(q.from)} – ${niceDate(q.to)}`;
const SOURCE: Record<ShelfStatement['source'], string> = {
  emailed: 'e-mailed by the bank',
  pasted: 'rows you pasted',
  uploaded: 'file you added',
};
const monthsBetween = (a: string, b: string) =>
  (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 +
  (Number(b.slice(5, 7)) - Number(a.slice(5, 7)));

export interface ShelfStatement {
  id: string;
  assetId: string;
  from: string;
  to: string;
  lines: number;
  breaks: number;
  /** the bank's alert e-mails, kept as one running file (not a statement covering a period) */
  alerts: boolean;
  uploadedAt: string;
  /** how it came: e-mailed by the bank and read by itself, rows pasted from net banking, or a file added on Import */
  source: 'emailed' | 'pasted' | 'uploaded';
}

export interface ShelfAccount {
  assetId: string;
  bank: string;
  account: string;
  person: string;
  /** its place on the Accounts page; null sorts by name after the placed ones */
  order?: number | null;
  /** no longer held (closed, matured): one with no statement is listed apart, not as missing */
  closed?: boolean;
}

type Status = 'current' | 'behind' | 'none';

/**
 * Transactions > Bank statements, at the top: is every account's bank statement here, and up to which day. Accounts are grouped by
 * bank; each says whose it is, up to which day its statements run (and its latest alert), how many months they cover, which months
 * are missing, and the statement files behind it (opened on a click). A summary at the top counts the accounts that are up to date,
 * behind and with none. "Up to date" means the statements reach the end of the last finished month (the running month's statement
 * is not out yet).
 */
export function StatementShelf({
  accounts,
  statements,
  coverage,
  lastFinished,
  bankOrder = {},
  toAnswer,
  untrusted = [],
  disagreements = [],
  remove,
  rebuild,
  sample = false,
}: {
  accounts: ShelfAccount[];
  statements: ShelfStatement[];
  coverage: StatementCoverageRow[];
  /** the last day whose statement is due (the month just ended is not, until Settings' days after it have passed) */
  lastFinished: string;
  /** each bank's place on the Accounts page, by name */
  bankOrder?: Record<string, number>;
  toAnswer: number;
  untrusted?: string[] | undefined;
  disagreements?: Disagreement[] | undefined;
  remove: (f: FormData) => Promise<void>;
  rebuild: (f: FormData) => Promise<void>;
  sample?: boolean;
}) {
  const cov = new Map(coverage.map((c) => [c.assetId, c]));
  const all = accounts.map((a) => {
    const own = statements
      .filter((s) => s.assetId === a.assetId && !s.alerts)
      .sort((x, y) => x.from.localeCompare(y.from));
    const alerts = statements.filter((s) => s.assetId === a.assetId && s.alerts);
    const c = cov.get(a.assetId);
    const upTo = own.length ? own.reduce((m, s) => (s.to > m ? s.to : m), own[0]!.to) : null;
    // the statements and the quiet days after them (no transaction: the balance stayed the closing one)
    const proven = upTo && c?.provenTo && c.provenTo > upTo ? c.provenTo : upTo;
    const alertTo = alerts.length ? alerts.reduce((m, s) => (s.to > m ? s.to : m), '') : null;
    const behind = proven
      ? Math.max(0, monthsBetween(proven.slice(0, 7), lastFinished.slice(0, 7)))
      : null;
    const status: Status = !proven ? 'none' : proven >= lastFinished ? 'current' : 'behind';
    const typed = new Set(expand(c?.typedOnly ?? []));
    const missing = expand(c?.missing ?? []);
    return {
      a,
      own,
      upTo,
      proven,
      alertTo,
      behind,
      status,
      c,
      nothing: toRanges(missing.filter((m) => !typed.has(m))),
      typedOnly: c?.typedOnly ?? [],
      // the same file read more than once is one statement: shown once, with how many times it was read
      files: [
        ...own
          .reduce((m, s) => {
            const k = `${s.from}|${s.to}|${s.lines}`;
            const f = m.get(k);
            if (f) f.copies++;
            else m.set(k, { ...s, copies: 1 });
            return m;
          }, new Map<string, ShelfStatement & { copies: number }>())
          .values(),
      ],
    };
  });
  // an account no longer held with no statement is not a missing statement: listed apart at the end
  const rows = all.filter((r) => !(r.a.closed && r.own.length === 0));
  const retired = all.filter((r) => r.a.closed && r.own.length === 0);
  const count = (s: Status) => rows.filter((r) => r.status === s).length;
  const lastImport = statements
    .filter((s) => !s.alerts)
    .reduce<string | null>((m, s) => (!m || s.uploadedAt > m ? s.uploadedAt : m), null);
  // banks and accounts in the order of the Accounts page
  const banks = [...new Set(rows.map((r) => r.a.bank))].sort(
    (x, y) => (bankOrder[x] ?? Infinity) - (bankOrder[y] ?? Infinity) || x.localeCompare(y),
  );
  const STATUS: Record<Status, string> = {
    current: 'Up to date',
    behind: 'Behind',
    none: 'No statements',
  };

  return (
    <section className="card shelf" aria-labelledby="sh-h" data-testid="rc-s-shelf">
      <h2 id="sh-h">Bank statements by bank: up to which day</h2>
      <p className="muted small">
        Every account, grouped by bank: up to which day its statements run, and the months still
        missing. A statement counts for the whole period printed on it, not only the days with a
        transaction; and days with no transaction between two statements are not missing when the
        balance did not move (the next statement opens at the last closing balance, or a balance you
        typed or a bank alert later is still that balance). A month with only a balance you typed is
        shown apart: the balance is used, but which payments made it is not known until its
        statement or pasted rows arrive. Statements the banks e-mail are read by themselves; a
        missing one can be added on <Link href={sample ? '/demo/import' : '/import'}>Import</Link>.
        Up to date means the statements reach {niceDate(lastFinished)}, the end of the last finished
        month.
      </p>

      <dl className="shelf-kpis" data-testid="sh-kpis">
        <div className={`shelf-kpi ${count('current') ? 'ok' : ''}`}>
          <dt>Up to date</dt>
          <dd>{count('current')}</dd>
        </div>
        <div className={`shelf-kpi ${count('behind') ? 'warn' : ''}`}>
          <dt>Behind</dt>
          <dd>{count('behind')}</dd>
        </div>
        <div className={`shelf-kpi ${count('none') ? 'bad' : ''}`}>
          <dt>No statements</dt>
          <dd>{count('none')}</dd>
        </div>
        <div className={`shelf-kpi ${toAnswer ? 'warn' : ''}`}>
          <dt>Lines to answer</dt>
          <dd>{toAnswer ? <a href="#rc-sa">{toAnswer}</a> : 0}</dd>
        </div>
        <div className="shelf-kpi">
          <dt>Last import</dt>
          <dd className="small">{lastImport ? niceDate(lastImport.slice(0, 10)) : '–'}</dd>
        </div>
      </dl>

      {untrusted.length > 0 && (
        <p className="notice warn small">
          The statements of {untrusted.length} account{untrusted.length === 1 ? '' : 's'} fit
          another account at the same bank better: the typed balances are used there (marked below).
        </p>
      )}

      {statements.length === 0 && (
        <p className="small" data-testid="rc-s-empty">
          No bank statement has been imported yet.
        </p>
      )}

      <div data-testid="rc-s-cover">
        {banks.map((bank) => {
          const list = rows
            .filter((r) => r.a.bank === bank)
            .sort(
              (x, y) =>
                (x.a.order ?? Infinity) - (y.a.order ?? Infinity) ||
                x.a.person.localeCompare(y.a.person) ||
                x.a.account.localeCompare(y.a.account),
            );
          const worst = list.some((r) => r.status === 'none')
            ? 'none'
            : list.some((r) => r.status === 'behind')
              ? 'behind'
              : 'current';
          return (
            <section key={bank} className="shelf-bank" aria-label={bank}>
              <h3>
                {bank}{' '}
                <span className={`chip tiny shelf-${worst}`}>
                  {list.length} account{list.length === 1 ? '' : 's'} ·{' '}
                  {list.filter((r) => r.status === 'current').length} up to date
                </span>
              </h3>
              <ul className="shelf-list">
                {list.map((r) => {
                  const pct = r.c && r.c.months.length ? r.c.full / r.c.months.length : 0;
                  return (
                    <li
                      key={r.a.assetId}
                      className={`shelf-row shelf-${r.status}`}
                      data-account={r.a.assetId}
                    >
                      <div className="shelf-name">
                        {sample ? (
                          <strong>{r.a.account}</strong>
                        ) : (
                          <Link href={`/asset/${r.a.assetId}`}>
                            <strong>{r.a.account}</strong>
                          </Link>
                        )}
                        <span className="muted small"> · {r.a.person}</span>
                        {untrusted.includes(r.a.assetId) && (
                          <span className="chip tiny warn">check: may be another account’s</span>
                        )}
                      </div>
                      <div className="shelf-upto">
                        <span className="muted small">Statements up to</span>
                        <strong>{r.upTo ? niceDate(r.upTo) : '—'}</strong>
                        <span className={`chip tiny shelf-${r.status}`}>
                          {r.status === 'behind' && r.behind
                            ? `${r.behind} month${r.behind === 1 ? '' : 's'} behind`
                            : STATUS[r.status]}
                        </span>
                        {r.proven && r.upTo && r.proven > r.upTo && (
                          <span className="small shelf-quiet-to">
                            no transaction after it, to {niceDate(r.proven)}
                          </span>
                        )}
                        {r.alertTo && (
                          <span className="muted small">latest alert {niceDate(r.alertTo)}</span>
                        )}
                      </div>
                      <div className="shelf-cover">
                        {r.c ? (
                          <>
                            <span className="small">
                              {r.c.full} of {r.c.months.length} months
                            </span>
                            <span className="shelf-bar" aria-hidden="true">
                              <span style={{ width: `${Math.round(pct * 100)}%` }} />
                            </span>
                          </>
                        ) : (
                          <span className="muted small">no records</span>
                        )}
                      </div>
                      <div className="shelf-missing small">
                        {r.nothing.length > 0 && (
                          <div>
                            <span className="muted">Missing: </span>
                            {r.nothing.map(range).join(', ')}
                          </div>
                        )}
                        {r.typedOnly.length > 0 && (
                          <div data-testid="sh-typed">
                            <span className="muted">Only a balance typed by you: </span>
                            {r.typedOnly.map(range).join(', ')}
                          </div>
                        )}
                        {r.c && r.nothing.length === 0 && r.typedOnly.length === 0 && (
                          <span className="muted">Nothing missing</span>
                        )}
                        {r.c && r.c.quiet.length > 0 && (
                          <div className="muted" data-testid="sh-quiet">
                            No transaction (balance unchanged, so not missing):{' '}
                            {r.c.quiet.slice(-3).map(days).join(', ')}
                            {r.c.quiet.length > 3 ? ` and ${r.c.quiet.length - 3} more` : ''}
                          </div>
                        )}
                        {r.c?.breaks.some((b) => b.kind === 'balance') && (
                          <div className="fail">
                            A statement does not open where the one before closed: a page or a
                            statement is missing.
                          </div>
                        )}
                      </div>
                      {r.files.length > 0 && (
                        <details className="shelf-files small">
                          <summary>
                            {r.files.length} statement{r.files.length === 1 ? '' : 's'} on file
                          </summary>
                          <ul className="list">
                            {[...r.files].reverse().map((s) => (
                              <li key={s.id}>
                                {niceDate(s.from)} – {niceDate(s.to)} ·{' '}
                                {s.lines === 0 ? 'no transaction' : `${s.lines} lines`} ·{' '}
                                <span className="muted">
                                  {SOURCE[s.source]}
                                  {s.copies > 1 ? ` (read ${s.copies} times, counted once)` : ''}
                                </span>
                                {s.breaks > 0 && (
                                  <span className="fail">
                                    {' '}
                                    · {s.breaks} not following the balance
                                  </span>
                                )}{' '}
                                <form action={remove} style={{ display: 'inline' }}>
                                  <input type="hidden" name="statement" value={s.id} />
                                  <button className="btn ghost small">Remove</button>
                                </form>
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>

      {retired.length > 0 && (
        <details className="small shelf-diff" data-testid="sh-retired">
          <summary>
            {retired.length} account{retired.length === 1 ? '' : 's'} no longer held, with no
            statement (not counted as missing)
          </summary>
          <ul className="list">
            {retired.map((r) => (
              <li key={r.a.assetId}>
                {r.a.bank} · {r.a.account} · {r.a.person}
              </li>
            ))}
          </ul>
        </details>
      )}

      {disagreements.length > 0 && (
        <details className="small shelf-diff">
          <summary>
            {disagreements.length} typed balance{disagreements.length === 1 ? '' : 's'} differ
            {disagreements.length === 1 ? 's' : ''} from the bank&rsquo;s (the bank&rsquo;s is used)
          </summary>
          <ul className="list">
            {disagreements.slice(0, 50).map((d) => {
              const a = accounts.find((x) => x.assetId === d.assetId);
              return (
                <li key={`${d.assetId}|${d.date}`}>
                  {a ? `${a.bank} ${a.account}` : 'An account'}, {niceDate(d.date)}: typed{' '}
                  {formatInr(Math.round(d.typed))}, the bank {formatInr(Math.round(d.bank))}
                </li>
              );
            })}
          </ul>
        </details>
      )}

      {statements.length > 0 && (
        <form action={rebuild} className="shelf-rebuild">
          <button className="btn ghost">Sort every line again</button>{' '}
          <span className="muted small">
            after changing a rule in Settings, or adding a deposit or a CAS
          </span>
        </form>
      )}
    </section>
  );
}
