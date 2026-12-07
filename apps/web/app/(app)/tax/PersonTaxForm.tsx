'use client';

import { useActionState } from 'react';
import type { PersonTaxSettings } from '@fwos/core';

export interface PersonTaxResult {
  ok: boolean;
  message: string;
}
export type PersonTaxSave = (prev: PersonTaxResult | null, f: FormData) => Promise<PersonTaxResult>;

/** One person's own tax details for a year. What is typed here changes that person's figures only. */
export function PersonTaxForm({
  fy,
  ownerId,
  v,
  save,
}: {
  fy: string;
  ownerId: string;
  v: PersonTaxSettings;
  save: PersonTaxSave;
}) {
  const [res, act, pending] = useActionState(save, null);
  return (
    <form action={act} className="form tn-form" aria-busy={pending}>
      <input type="hidden" name="fy" value={fy} />
      <input type="hidden" name="owner" value={ownerId} />
      <div className="formgrid g3">
        <label className="fld">
          <span>Tax regime</span>
          <select name="regime" defaultValue={v.regime}>
            <option value="new">New regime (no deductions)</option>
            <option value="old">Old regime (with deductions)</option>
          </select>
        </label>
        <label className="fld">
          <span>Other income in India this year (₹)</span>
          <input name="otherIncome" inputMode="numeric" defaultValue={v.otherIncome || ''} />
          <small className="muted">Rent, salary, dividends: anything the app does not track.</small>
        </label>
        <label className="fld">
          <span>Deductions, old regime only (₹)</span>
          <input name="deductions" inputMode="numeric" defaultValue={v.deductions || ''} />
        </label>
        <label className="fld">
          <span>Advance tax already paid (₹)</span>
          <input name="advancePaid" inputMode="numeric" defaultValue={v.advancePaid || ''} />
        </label>
        <label className="fld">
          <span>Tax deducted at source, from Form 26AS (₹)</span>
          <input name="tdsActual" inputMode="numeric" defaultValue={v.tdsActual ?? ''} />
          <small className="muted">Leave empty to estimate it from the usual rates.</small>
        </label>
        <label className="fld">
          <span>Short-term losses brought forward (₹)</span>
          <input name="carryStcl" inputMode="numeric" defaultValue={v.carryStcl || ''} />
        </label>
        <label className="fld">
          <span>Long-term losses brought forward (₹)</span>
          <input name="carryLtcl" inputMode="numeric" defaultValue={v.carryLtcl || ''} />
        </label>
      </div>
      <div className="row">
        <button className="btn primary" disabled={pending}>
          {pending ? 'Saving…' : 'Save details'}
        </button>
        {res && (
          <span role="status" className={res.ok ? 'ok' : 'fail'}>
            {res.message}
          </span>
        )}
      </div>
    </form>
  );
}
