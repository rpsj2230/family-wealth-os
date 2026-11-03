'use client';

import { useId, useState } from 'react';
import { BankStatementForm } from '@/app/(app)/import/BankStatementForm';

/** The statement files the bank-statement reader opens (PDF, Excel, CSV, a saved web page). */
export const STATEMENT_ACCEPT = '.pdf,.xlsx,.xls,.csv,.txt,.htm,.html';

/**
 * In the account's edit panel, just below "Balance now": add the account's transactions there and then, either by pasting the rows
 * copied from net banking or by choosing the statement the bank gave. The account is fixed to this one. Both go through the same
 * preview as Import > Bank statement: nothing is saved before its own Save, and that save is separate from the panel's Save. A PDF
 * password typed here is used once and never kept. Off on the public sample.
 */
export function AccountStatementBox({
  account,
  sample = false,
}: {
  account: { id: string; label: string; last4: string | null };
  /** the public sample: shown, but nothing can be read or saved */
  sample?: boolean;
}) {
  const [mode, setMode] = useState<'paste' | 'file' | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const fileId = useId();

  return (
    <details className="qe-stmt qe-wide" data-testid="qe-stmt">
      <summary>Add transactions: paste rows or upload the statement</summary>
      <p className="muted small">
        The lines are added to this account’s transactions and its balance follows the bank’s
        figures. This is saved on its own, with the button below the preview; the panel’s Save is
        only for the boxes above.
      </p>
      <div className="qe-stmt-pick" role="group" aria-label="How to add the transactions">
        <button
          type="button"
          className={`btn compact${mode === 'paste' ? ' primary' : ''}`}
          aria-pressed={mode === 'paste'}
          disabled={sample}
          onClick={() => setMode('paste')}
        >
          Paste rows
        </button>
        <button
          type="button"
          className={`btn compact${mode === 'file' ? ' primary' : ''}`}
          aria-pressed={mode === 'file'}
          disabled={sample}
          onClick={() => setMode('file')}
        >
          Upload the statement
        </button>
      </div>
      {sample && <p className="muted small">Not available in the sample.</p>}
      {mode === 'paste' && (
        <BankStatementForm accounts={[account]} file={null} defaultAsset={account.id} />
      )}
      {mode === 'file' && (
        <>
          <label className="qe-stmt-file" htmlFor={fileId}>
            <span>Statement file (PDF, Excel or CSV, up to 5.5 MB)</span>
            <input
              id={fileId}
              type="file"
              accept={STATEMENT_ACCEPT}
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </label>
          {file && (
            <BankStatementForm
              key={`${file.name}-${file.size}-${file.lastModified}`}
              accounts={[account]}
              file={file}
              defaultAsset={account.id}
            />
          )}
        </>
      )}
    </details>
  );
}
