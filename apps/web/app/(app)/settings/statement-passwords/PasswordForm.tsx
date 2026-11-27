'use client';

import { useActionState, useEffect, useRef } from 'react';
import { saveBankPassword } from './actions';
import type { FormResult } from '../actions';

/**
 * Save the password one bank uses for one person's statements. Write-only: the box is emptied after saving and the password is never
 * shown again; saving again for the same bank and person replaces it.
 */
export function PasswordForm({
  people,
  banks,
  owner,
  bank,
  disabled = false,
}: {
  people: { id: string; name: string }[];
  banks: { id: string; name: string }[];
  /** chosen from a cell of the grid */
  owner?: string | undefined;
  bank?: string | undefined;
  disabled?: boolean;
}) {
  const [res, act, pending] = useActionState<FormResult | null, FormData>(saveBankPassword, null);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (res?.ok && box.current) box.current.value = '';
  }, [res]);
  useEffect(() => {
    if (owner && bank) box.current?.focus();
  }, [owner, bank]);
  return (
    <form action={act} className="sp-form" id="pw-form" key={`${owner ?? ''}-${bank ?? ''}`}>
      <label>
        <span>Person</span>
        <select name="owner" defaultValue={owner ?? people[0]?.id ?? ''} disabled={disabled}>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>Bank or statement</span>
        <select name="bank" defaultValue={bank ?? ''} required disabled={disabled}>
          <option value="" disabled>
            Choose…
          </option>
          {banks.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
          <option value="fund">Fund statement (CAS)</option>
        </select>
      </label>
      <label className="sp-pw">
        <span>The password of this person’s statement</span>
        <input
          ref={box}
          type="password"
          name="password"
          autoComplete="new-password"
          maxLength={64}
          required
          disabled={disabled}
        />
      </label>
      <button className="btn primary" disabled={pending || disabled}>
        {pending ? 'Saving…' : 'Save password'}
      </button>
      {res && (
        <p className={`notice ${res.ok ? 'ok' : 'warn'} sp-msg`} role={res.ok ? 'status' : 'alert'}>
          {res.message}
        </p>
      )}
    </form>
  );
}
