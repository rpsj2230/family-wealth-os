import Link from 'next/link';
import { PageHead } from '@/components/PageHead';
import type { statementPasswordGrid } from '@/lib/statement-password-grid';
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
  remove,
}: {
  people: { id: string; name: string }[];
  banks: { id: string; name: string }[];
  grid: ReturnType<typeof statementPasswordGrid>;
  owner?: string | undefined;
  bank?: string | undefined;
  /** '/settings' or '/demo/settings' */
  base: string;
  /** absent on the public sample */
  remove?: ((f: FormData) => Promise<void>) | undefined;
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
        subtitle="The password each bank gives each person’s e-mailed statement. Save one per bank per person and every statement the bank e-mails is opened and imported by itself. Passwords are never shown again, only whether one is saved."
        pills={[
          { label: `${grid.saved} saved`, tone: 'ok' },
          ...(grid.missing > 0
            ? [{ label: `${grid.missing} missing`, tone: 'warn' as const }]
            : [{ label: 'none missing', tone: 'ok' as const }]),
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
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small">
          A password for a statement not from a bank (a fund statement whose password is not the
          PAN) is saved under{' '}
          <Link href={`${base === '/settings' ? '' : '/demo'}/import?tab=cas#statement-passwords`}>
            Import → Fund statement
          </Link>
          .
        </p>
      </section>
    </>
  );
}
