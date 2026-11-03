'use client';

import { startTransition, useActionState, useRef } from 'react';
import type { StatementFormat } from '@fwos/ingest';
import type { FormResult } from '../actions';
import type { FormatTestResult } from './actions';

type SaveAction = (p: FormResult | null, f: FormData) => Promise<FormResult>;
type TestAction = (p: FormatTestResult | null, f: FormData) => Promise<FormatTestResult>;

const money = (n: number) =>
  `${n < 0 ? '−' : '+'}${Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/**
 * One statement format: the words that mark the bank's statement, where its table starts and ends, the lines to leave out, where each
 * account's part starts (a PDF of several accounts), the date order and how a narration is printed, with a sample to test it on. Test
 * reads the sample with the format as it stands in the boxes (nothing saved); Save keeps it. A built-in format is saved as your copy,
 * which takes its place. On the public sample both are off.
 */
export function FormatEditor({
  format,
  save,
  test,
}: {
  format: StatementFormat;
  /** absent on the public sample */
  save?: SaveAction | undefined;
  test?: TestAction | undefined;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const noSave: SaveAction = async () => ({
    ok: true,
    message: 'This is a sample: nothing is saved.',
  });
  const noTest: TestAction = async () => ({
    ok: true,
    message: 'This is a sample: testing works once you sign in.',
  });
  const [saved, saveAct, saving] = useActionState(save ?? noSave, null);
  const [tested, testAct, testing] = useActionState(test ?? noTest, null);
  const id = format.id || 'new';
  const runTest = () => {
    if (!formRef.current) return;
    const fd = new FormData(formRef.current);
    startTransition(() => testAct(fd));
  };
  const t = tested?.test;
  return (
    <form
      ref={formRef}
      action={saveAct}
      className="sf-form"
      aria-label={`Format ${format.name || 'new'}`}
    >
      {/* a built-in format is saved as your copy of it */}
      <input type="hidden" name="id" value={format.builtIn ? '' : format.id} />
      <input
        type="hidden"
        name="replaces"
        value={format.builtIn ? format.id : (format.replaces ?? '')}
      />
      <div className="sf-grid">
        <label>
          <span>Bank</span>
          <input name="bank" defaultValue={format.bank} required maxLength={60} />
        </label>
        <label>
          <span>Name of the format</span>
          <input
            name="name"
            defaultValue={format.name}
            required
            maxLength={120}
            placeholder="For example: HDFC savings, 2026 layout"
          />
        </label>
        <label className="sf-wide">
          <span>Phrases the statement always prints (all must be there; comma between them)</span>
          <input
            name="identify"
            defaultValue={format.identify.join(', ')}
            placeholder="For example: IDFC FIRST Bank, Statement of Account"
          />
        </label>
        <label>
          <span>The table starts after the line with</span>
          <input
            name="tableStart"
            defaultValue={format.tableStart ?? ''}
            placeholder="For example: Transaction Date Value Date Particulars"
          />
        </label>
        <label>
          <span>The table ends at the line with (several: comma between them)</span>
          <input
            name="tableEnd"
            defaultValue={format.tableEnd ?? ''}
            placeholder="For example: Page * of, Closing Balance"
          />
        </label>
        <p className="muted small sf-wide sf-hint">
          In any phrase, # stands for one digit and * for any text: “Page * of” fits every page
          footer. The table goes on after the next line with its heading, so a statement of many
          pages is read whole.
        </p>
        <label className="sf-wide">
          <span>Leave out lines with (comma between them)</span>
          <input
            name="skip"
            defaultValue={format.skip.join(', ')}
            placeholder="For example: Page, This is a computer generated statement"
          />
        </label>
        <label className="sf-wide">
          <span>
            One PDF of several accounts: each account’s part starts at the line with (empty for one
            account)
          </span>
          <input
            name="accountStart"
            defaultValue={format.accountStart ?? ''}
            placeholder="For example: account no.: #"
          />
        </label>
        <label>
          <span>Dates are written</span>
          <select name="dateOrder" defaultValue={format.dateOrder}>
            <option value="dmy">Day, month, year (31/10/2026)</option>
            <option value="mdy">Month, day, year (10/31/2026)</option>
          </select>
        </label>
        <label>
          <span>A long narration</span>
          <select name="wrap" defaultValue={format.wrap}>
            <option value="after">Runs on below the date line</option>
            <option value="before">Starts above the date line</option>
            <option value="around">Is printed around the date line (above and below)</option>
          </select>
        </label>
        <label className="sf-wide">
          <span>Sample: the statement’s text, to test on (digits may be masked)</span>
          <textarea name="sample" rows={8} defaultValue={format.sample} spellCheck={false} />
        </label>
        <label className="sf-check sf-wide">
          <input type="checkbox" name="enabled" defaultChecked={format.enabled} /> In use
        </label>
      </div>
      <div className="sf-actions">
        <button type="button" className="btn" onClick={runTest} disabled={testing}>
          {testing ? 'Testing…' : 'Test on the sample'}
        </button>
        <button className="btn primary" disabled={saving}>
          {saving ? 'Saving…' : format.builtIn ? 'Save as my copy' : 'Save format'}
        </button>
      </div>
      {tested && (
        <div
          className={`notice ${tested.ok ? 'ok' : 'warn'} sf-test`}
          role="status"
          data-testid={`sf-test-${id}`}
        >
          <p>
            {tested.message}
            {t &&
              !t.fits &&
              ' The phrases above are not all in the sample, so this format would not be picked for it.'}
            {t?.period && ` Statement period ${t.period}.`}
          </p>
          {t && t.first.length > 0 && (
            <table className="tbl small">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Narration</th>
                  <th scope="col" className="num">
                    Moved
                  </th>
                  <th scope="col" className="num">
                    Balance
                  </th>
                </tr>
              </thead>
              <tbody>
                {t.first.map((l, i) => (
                  <tr key={i}>
                    <td>{l.date}</td>
                    <td>{l.narration}</td>
                    <td className="num">{money(l.amount)}</td>
                    <td className="num">
                      {l.balance === null ? '—' : l.balance.toLocaleString('en-IN')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {t && t.first.length === 0 && t.firstRows.length > 0 && (
            <pre className="sf-rows">{t.firstRows.join('\n')}</pre>
          )}
          {t?.warnings.map((w) => (
            <p key={w} className="small">
              {w}
            </p>
          ))}
        </div>
      )}
      {saved && (
        <p className={`notice ${saved.ok ? 'ok' : 'warn'}`} role={saved.ok ? 'status' : 'alert'}>
          {saved.message}
        </p>
      )}
    </form>
  );
}
