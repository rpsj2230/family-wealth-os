'use client';

import { useActionState } from 'react';
import type { PersonTaxSettings } from '@fwos/core';

export interface PersonTaxResult {
  ok: boolean;
  message: string;
}
export type PersonTaxSave = (prev: PersonTaxResult | null, f: FormData) => Promise<PersonTaxResult>;

export interface TreatyChoice {
  code: string;
  name: string;
  /** the treaty's rate on interest, as a fraction */
  interestRate: number;
  fundGainsAbroad: boolean;
}

/** A person's saved details as hidden fields, so a one-question form keeps everything else as it is. */
function Kept({ v, residency }: { v: PersonTaxSettings; residency?: 'nri' | 'resident' }) {
  return (
    <>
      {residency && <input type="hidden" name="residency" value={residency} />}
      <input type="hidden" name="treaty" value={v.treaty} />
      {v.treatyTds && <input type="hidden" name="treatyTds" value="on" />}
      {v.treatyGains && <input type="hidden" name="treatyGains" value="on" />}
      <input type="hidden" name="regime" value={v.regime} />
      <input type="hidden" name="otherIncome" value={v.otherIncome || ''} />
      <input type="hidden" name="deductions" value={v.deductions || ''} />
      <input type="hidden" name="advancePaid" value={v.advancePaid || ''} />
      <input type="hidden" name="tdsActual" value={v.tdsActual ?? ''} />
      <input type="hidden" name="carryStcl" value={v.carryStcl || ''} />
      <input type="hidden" name="carryLtcl" value={v.carryLtcl || ''} />
    </>
  );
}

/**
 * The one question asked each financial year: is this person a non-resident this year? Until it is answered the figures use last
 * year's answer, or the People page. Each button saves the answer and leaves the person's other details as they are.
 */
export function ResidencyAsk({
  fy,
  ownerId,
  v,
  assumed,
  from,
  save,
}: {
  fy: string;
  ownerId: string;
  v: PersonTaxSettings;
  assumed: 'nri' | 'resident';
  from: 'earlier' | 'people';
  save: PersonTaxSave;
}) {
  const [res, act, pending] = useActionState(save, null);
  const answer = (residency: 'nri' | 'resident', label: string) => (
    <form action={act}>
      <input type="hidden" name="fy" value={fy} />
      <input type="hidden" name="owner" value={ownerId} />
      <Kept v={v} residency={residency} />
      <button
        className={`btn compact ${residency === assumed ? 'primary' : ''}`}
        disabled={pending}
      >
        {label}
      </button>
    </form>
  );
  return (
    <div
      className="notice tn-ask"
      role="group"
      aria-label={`Residency for ${fy}`}
      data-testid="tn-ask"
    >
      <p>
        <b>For {fy}, are you a non-resident (NRI)?</b> Taken as{' '}
        {assumed === 'nri' ? 'a non-resident' : 'a resident'} for now (
        {from === 'earlier' ? 'your answer for an earlier year' : 'from the People page'}). It
        decides the slabs, the rebate, which interest is taxed and what is deducted at source.
      </p>
      <div className="row">
        {answer('nri', 'Yes, a non-resident (NRI)')}
        {answer('resident', 'No, resident in India')}
        {res && (
          <span role="status" className={res.ok ? 'ok' : 'fail'}>
            {res.message}
          </span>
        )}
      </div>
    </div>
  );
}

/** One person's own tax details for a year. What is typed here changes that person's figures only. */
export function PersonTaxForm({
  fy,
  ownerId,
  v,
  residency,
  treaties,
  save,
}: {
  fy: string;
  ownerId: string;
  v: PersonTaxSettings;
  /** the residency the figures use now (the answer, or what was assumed) */
  residency: 'nri' | 'resident';
  treaties: TreatyChoice[];
  save: PersonTaxSave;
}) {
  const [res, act, pending] = useActionState(save, null);
  const pc = (r: number) => `${Math.round(r * 1000) / 10}%`;
  return (
    <form action={act} className="form tn-form" aria-busy={pending}>
      <input type="hidden" name="fy" value={fy} />
      <input type="hidden" name="owner" value={ownerId} />
      <div className="formgrid g3">
        <label className="fld">
          <span>For {fy}, are you a non-resident (NRI)?</span>
          <select name="residency" defaultValue={residency}>
            <option value="nri">Yes, a non-resident (NRI)</option>
            <option value="resident">No, resident in India</option>
          </select>
          <small className="muted">Asked each year: it follows the days you spend in India.</small>
        </label>
        <label className="fld">
          <span>Country you live in, to use its tax treaty with India</span>
          <select name="treaty" defaultValue={v.treaty}>
            <option value="">No treaty used</option>
            {treaties.map((t) => (
              <option key={t.code} value={t.code}>
                {t.name} (interest at most {pc(t.interestRate)})
              </option>
            ))}
          </select>
          <small className="muted">
            For a non-resident with a tax residency certificate from that country.
          </small>
        </label>
        <div className="fld tn-checks">
          <label className="check">
            <input type="checkbox" name="treatyTds" defaultChecked={v.treatyTds} /> My banks have my
            tax residency certificate and the treaty form, so they deduct at the treaty rate
          </label>
          <label className="check">
            <input type="checkbox" name="treatyGains" defaultChecked={v.treatyGains} /> Claim that
            gains on mutual fund units are not taxed in India under the treaty (ask a tax adviser
            first)
          </label>
        </div>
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
