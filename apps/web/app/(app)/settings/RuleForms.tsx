'use client';

import { KIND_LABEL, LIQUIDITY_KINDS, type AppConfig } from '@fwos/core';
import type { GroupSpec } from '@/lib/settings-fields';
import {
  resetIncomeYear,
  resetTaxRule,
  saveConfigGroup,
  saveIncomeTds,
  saveIncomeYear,
  saveLiquidity,
  saveTaxRule,
} from './actions';
import { Field, SaveRow, StatePill, Tick, useForm } from './fields';

/** One card of Money rules: its own numbers, its own Save and its own saved message. */
export function RuleGroupForm({
  group,
  values,
  confirmed,
}: {
  group: GroupSpec;
  values: Record<string, string | boolean>;
  confirmed: boolean;
}) {
  const { res, act, pending } = useForm(saveConfigGroup);
  const boxes = group.fields.filter((f) => f.kind !== 'check');
  const ticks = group.fields.filter((f) => f.kind === 'check');
  return (
    <form action={act} id={group.id} className="card form ruleform" aria-busy={pending}>
      <input type="hidden" name="group" value={group.key} />
      <header className="rulehead">
        <h3>{group.title}</h3>
        <StatePill confirmed={confirmed} />
      </header>
      <p className="muted small">{group.purpose}</p>
      <div className="formgrid">
        {boxes.map((f) => (
          <Field key={f.name} label={f.label} hint={f.hint} unit={f.unit}>
            {f.kind === 'lines' ||
            f.kind === 'senders' ||
            f.kind === 'platforms' ||
            f.kind === 'benchmarks' ? (
              <textarea
                name={f.name}
                rows={5}
                spellCheck={false}
                className="mono"
                defaultValue={String(values[f.name] ?? '')}
              />
            ) : f.kind === 'date' ? (
              // the browser's date picker, with its calendar button; empty is allowed where the field is optional
              <input
                type="date"
                name={f.name}
                defaultValue={String(values[f.name] ?? '')}
                required={!f.optional}
              />
            ) : (
              <input
                name={f.name}
                inputMode={f.kind === 'list' || f.kind === 'emails' ? 'text' : 'decimal'}
                defaultValue={String(values[f.name] ?? '')}
              />
            )}
          </Field>
        ))}
      </div>
      {ticks.length > 0 && (
        <div className="ticks stack">
          {ticks.map((f) => (
            <Tick
              key={f.name}
              name={f.name}
              label={f.label}
              hint={f.hint}
              defaultChecked={values[f.name] === true}
            />
          ))}
        </div>
      )}
      <SaveRow label={`Save ${group.title}`} pending={pending} res={res} />
    </form>
  );
}

export function LiquidityForm({ c, confirmed }: { c: AppConfig['liquidity']; confirmed: boolean }) {
  const { res, act, pending } = useForm(saveLiquidity);
  const pc = (x: number) => Math.round(x * 1e4) / 100;
  return (
    <form action={act} id="liquidity" className="card form ruleform" aria-busy={pending}>
      <header className="rulehead">
        <h3>When I need money</h3>
        <StatePill confirmed={confirmed} />
      </header>
      <p className="muted small">
        The “I need money” page uses these choices to work out where an amount can come from, by
        when, and what it costs. Untick a source to never use it.
      </p>
      <h4>Where money may come from, in your order of preference</h4>
      <table className="tbl lines responsive">
        <thead>
          <tr>
            <th>Use it</th>
            <th>Source</th>
            <th className="num">Priority (1 = first)</th>
          </tr>
        </thead>
        <tbody>
          {LIQUIDITY_KINDS.map((k, i) => {
            const at = c.order.indexOf(k);
            return (
              <tr key={k}>
                <td data-label="Use it">
                  <input
                    type="checkbox"
                    name={`on_${k}`}
                    defaultChecked={at >= 0}
                    aria-label={`Use ${KIND_LABEL[k]}`}
                  />
                </td>
                <td data-label="Source">{KIND_LABEL[k]}</td>
                <td className="num" data-label="Priority (1 = first)">
                  <input
                    className="mini"
                    name={`pri_${k}`}
                    inputMode="numeric"
                    defaultValue={at >= 0 ? at + 1 : i + 1}
                    aria-label={`Priority of ${KIND_LABEL[k]}`}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <Field
        label="How to choose between the sources"
        hint="Decides which plan the “I need money” page shows first."
      >
        <select name="mode" defaultValue={c.mode}>
          <option value="cheapest">Cheapest first (least interest, tax and charges lost)</option>
          <option value="fastest">Fastest first</option>
          <option value="order">My priority order above</option>
        </select>
      </Field>
      <h4>Costs and timing</h4>
      <div className="formgrid g3">
        <Field
          label="Leave in each savings account"
          unit="₹"
          hint="So the account stays open and above its minimum."
        >
          <input name="keepInBank" inputMode="numeric" defaultValue={c.keepInBank} />
        </Field>
        <Field
          label="Interest lost when a deposit is broken early"
          unit="points a year"
          hint="Applied to the time the deposit has run."
        >
          <input name="fdPenalty" inputMode="decimal" defaultValue={pc(c.fdPenaltyPoints)} />
        </Field>
        <Field
          label="A deposit counts as recently added for"
          unit="days"
          hint="Deposits booked within this time are listed as their own source, since breaking them loses little interest."
        >
          <input name="recentFdDays" inputMode="numeric" defaultValue={c.recentFdDays} />
        </Field>
        <Field
          label="Days for a broken deposit to reach the bank"
          unit="days"
          hint="Sets the date a deposit break shows as available."
        >
          <input name="fdBreakDays" inputMode="numeric" defaultValue={c.fdBreakDays} />
        </Field>
        <Field
          label="Working days from selling a fund to the money"
          unit="days"
          hint="Sets when fund money arrives."
        >
          <input name="mfDays" inputMode="numeric" defaultValue={c.mfSettlementDays} />
        </Field>
        <Field
          label="Working days from selling shares to the money"
          unit="days"
          hint="Sets when share money arrives."
        >
          <input name="stockDays" inputMode="numeric" defaultValue={c.stockSettlementDays} />
        </Field>
        <Field
          label="Days to convert a foreign-currency balance"
          unit="days"
          hint="Sets when SGD and other balances arrive in rupees."
        >
          <input name="foreignDays" inputMode="numeric" defaultValue={c.foreignCashDays} />
        </Field>
        <Field
          label="Exit load on a recent fund sale"
          unit="%"
          hint="Charged when a fund is sold inside its load period."
        >
          <input name="exitLoad" inputMode="decimal" defaultValue={pc(c.exitLoadPct)} />
        </Field>
        <Field
          label="Gain assumed when the cost is not recorded"
          unit="% of value"
          hint="Used to estimate tax on a sale with no recorded cost."
        >
          <input name="gainShare" inputMode="decimal" defaultValue={pc(c.assumedGainShare)} />
        </Field>
        <Field
          label="Days to sell a property"
          unit="days"
          hint="Sets when property money could arrive."
        >
          <input name="propDays" inputMode="numeric" defaultValue={c.propertySaleDays} />
        </Field>
        <Field
          label="Selling costs of a property"
          unit="%"
          hint="Brokerage, legal and other costs."
        >
          <input name="propCost" inputMode="decimal" defaultValue={pc(c.propertyCostPct)} />
        </Field>
        <Field
          label="Days to collect money lent out"
          unit="days"
          hint="Sets when money owed to you is counted as available."
        >
          <input name="recvDays" inputMode="numeric" defaultValue={c.receivableDays} />
        </Field>
        <Tick
          name="fdPartial"
          label="My banks let me break part of a deposit"
          hint="Otherwise the whole deposit is used."
          defaultChecked={c.fdPartialBreak}
        />
      </div>
      <Field
        label="Deadlines shown as separate plans"
        unit="days from today, 0 = today"
        hint="Each number becomes a column on the “I need money” page, for example 0, 3, 14, 45, 120."
      >
        <input name="scenarioDays" defaultValue={c.scenarioDays.join(', ')} />
      </Field>
      <SaveRow label="Save when I need money" pending={pending} res={res} />
    </form>
  );
}

export interface TaxValues {
  fy: string;
  months: number;
  stcg: number;
  ltcg: number;
  exemption: number;
  cess: number;
  verified: boolean;
  note: string;
}

export function TaxRuleForm({
  v,
  custom,
  isNew,
  sources,
  current,
  builtin,
}: {
  v: TaxValues;
  custom: boolean;
  isNew?: boolean;
  sources?: { title: string; url: string }[];
  current?: boolean;
  /** the app ships numbers for this year, so removing yours falls back to them */
  builtin?: boolean;
}) {
  const { res, act, pending } = useForm(saveTaxRule);
  const state = isNew
    ? null
    : custom && v.verified
      ? { tone: 'ok', text: 'Entered by you and checked' }
      : custom
        ? { tone: 'warn', text: 'Entered by you, not yet checked' }
        : { tone: 'warn', text: 'Built-in numbers, not confirmed by you' };
  return (
    <>
      <form
        action={act}
        className={`card form taxform ${current ? 'is-current' : ''}`}
        aria-busy={pending}
      >
        <header className="rulehead">
          <h3>{isNew ? 'Add a financial year' : `Financial year ${v.fy}`}</h3>
          {current && <span className="pill info">This year</span>}
          {state && <span className={`pill ${state.tone}`}>{state.text}</span>}
        </header>
        {isNew ? (
          <Field label="Financial year" hint="From 1 April to 31 March, written like 2027-28.">
            <input name="fy" placeholder="2027-28" required />
          </Field>
        ) : (
          <input type="hidden" name="fy" value={v.fy} />
        )}
        <div className="formgrid g3">
          <Field
            label="Months held to count as long-term"
            hint="A fund held for more than this is taxed at the long-term rate."
            unit="months"
          >
            <input name="months" inputMode="numeric" defaultValue={v.months} />
          </Field>
          <Field label="Short-term rate" unit="%" hint="Tax on gains from units held for less.">
            <input name="stcg" inputMode="decimal" defaultValue={v.stcg} />
          </Field>
          <Field label="Long-term rate" unit="%" hint="Tax on gains above the tax-free allowance.">
            <input name="ltcg" inputMode="decimal" defaultValue={v.ltcg} />
          </Field>
          <Field
            label="Tax-free long-term gain per person"
            unit="₹ a year"
            hint="The amount the harvest plan helps you use each year."
          >
            <input name="exemption" inputMode="numeric" defaultValue={v.exemption} />
          </Field>
          <Field label="Cess" unit="%" hint="Added on top of the tax.">
            <input name="cess" inputMode="decimal" defaultValue={v.cess} />
          </Field>
          <Field label="Where these numbers come from" hint="Shown on the Tax page.">
            <input
              name="note"
              defaultValue={v.note}
              placeholder="e.g. Finance Act 2027, section …"
            />
          </Field>
        </div>
        {sources && sources.length > 0 && (
          <p className="muted small">
            Built-in numbers come from:{' '}
            {sources.map((s, i) => (
              <span key={s.url}>
                {i > 0 && ', '}
                <a href={s.url} target="_blank" rel="noopener noreferrer">
                  {s.title}
                </a>
              </span>
            ))}
            .
          </p>
        )}
        <Tick
          name="verified"
          label="I checked these numbers on the official site"
          hint="Removes the “not yet verified” warning from the Tax page."
          defaultChecked={v.verified}
        />
        <SaveRow
          label={isNew ? 'Add year' : `Save ${v.fy}`}
          pending={pending}
          res={res}
          extra={
            !isNew && custom ? (
              <button
                className="btn ghost"
                type="submit"
                formAction={resetTaxRule}
                title={
                  builtin
                    ? 'Remove your numbers and use the built-in ones again'
                    : 'Remove this year'
                }
              >
                {builtin ? 'Use the built-in numbers again' : 'Remove this year'}
              </button>
            ) : null
          }
        />
      </form>
    </>
  );
}

export interface IncomeYearValues {
  fy: string;
  /** one slab per line: the limit in rupees and the rate in per cent; the last line starts with "above" */
  newSlabs: string;
  oldSlabs: string;
  newSurcharge: string;
  oldSurcharge: string;
  newRebateLimit: number;
  newRebateMax: number;
  oldRebateLimit: number;
  oldRebateMax: number;
  gainsSurchargeCap: number;
  otherLongMonths: number;
  otherLongRate: number;
}

/** The slabs, rebate and surcharge the "Tax so far" figures use for one financial year. */
export function IncomeYearForm({ v, custom }: { v: IncomeYearValues; custom: boolean }) {
  const { res, act, pending } = useForm(saveIncomeYear);
  const lines = (name: string, value: string, rows: number) => (
    <textarea name={name} rows={rows} spellCheck={false} className="mono" defaultValue={value} />
  );
  return (
    <form action={act} className="card form taxform" aria-busy={pending} id={`income-${v.fy}`}>
      <input type="hidden" name="fy" value={v.fy} />
      <header className="rulehead">
        <h3>Income-tax slabs, {v.fy}</h3>
        <span className={`pill ${custom ? 'ok' : 'warn'}`}>
          {custom ? 'Slabs entered by you' : 'Built-in slabs'}
        </span>
      </header>
      <p className="muted small">
        Used for the tax on interest, on debt-fund gains and on other income. One slab per line: the
        top of the slab in rupees, then the rate in per cent. The last line starts with “above”.
      </p>
      <div className="formgrid">
        <Field label="New regime: slabs" hint="For example “400000 0”, then “above 30”.">
          {lines('newSlabs', v.newSlabs, 7)}
        </Field>
        <Field label="Old regime: slabs" hint="The regime with deductions.">
          {lines('oldSlabs', v.oldSlabs, 7)}
        </Field>
        <Field
          label="New regime: surcharge"
          hint="Income above this, then the surcharge in per cent. Empty for none."
        >
          {lines('newSurcharge', v.newSurcharge, 4)}
        </Field>
        <Field label="Old regime: surcharge" hint="The same, for the old regime.">
          {lines('oldSurcharge', v.oldSurcharge, 4)}
        </Field>
      </div>
      <div className="formgrid g3">
        <Field
          label="New regime: rebate up to income of"
          unit="₹"
          hint="A resident with total income up to this pays no tax at slab rates."
        >
          <input name="newRebateLimit" inputMode="numeric" defaultValue={v.newRebateLimit} />
        </Field>
        <Field label="New regime: largest rebate" unit="₹">
          <input name="newRebateMax" inputMode="numeric" defaultValue={v.newRebateMax} />
        </Field>
        <Field label="Old regime: rebate up to income of" unit="₹">
          <input name="oldRebateLimit" inputMode="numeric" defaultValue={v.oldRebateLimit} />
        </Field>
        <Field label="Old regime: largest rebate" unit="₹">
          <input name="oldRebateMax" inputMode="numeric" defaultValue={v.oldRebateMax} />
        </Field>
        <Field
          label="Most surcharge on fund gains"
          unit="%"
          hint="Gains taxed at a flat rate never carry more surcharge than this."
        >
          <input name="gainsSurchargeCap" inputMode="decimal" defaultValue={v.gainsSurchargeCap} />
        </Field>
        <Field
          label="Other funds: months held to count as long-term"
          unit="months"
          hint="Gold, international and fund-of-funds units."
        >
          <input name="otherLongMonths" inputMode="numeric" defaultValue={v.otherLongMonths} />
        </Field>
        <Field label="Other funds: long-term rate" unit="%" hint="A flat rate with no allowance.">
          <input name="otherLongRate" inputMode="decimal" defaultValue={v.otherLongRate} />
        </Field>
      </div>
      <SaveRow
        label={`Save slabs for ${v.fy}`}
        pending={pending}
        res={res}
        extra={
          custom ? (
            <button
              className="btn ghost"
              type="submit"
              formAction={resetIncomeYear}
              title="Remove your numbers and use the built-in ones again"
            >
              Use the built-in numbers again
            </button>
          ) : null
        }
      />
    </form>
  );
}

export interface TdsValues {
  nriInterest: number;
  nriStcgTds: number;
  nriLtcgTds: number;
  nriOtherGainsTds: number;
  residentInterestTds: number;
  residentInterestTdsFloor: number;
  advanceTaxFloor: number;
  /** tax treaties: the most India may tax a non-resident's interest at, by the country they live in (per cent) */
  treaties: { code: string; name: string; interestRate: number }[];
}

/** The usual rates of tax deducted at source: used to estimate what has already been paid until Form 26AS says so. */
export function TdsForm({ v, ratesHref }: { v: TdsValues; ratesHref: string }) {
  const { res, act, pending } = useForm(saveIncomeTds);
  return (
    <form action={act} className="card form taxform" aria-busy={pending} id="tax-at-source">
      <header className="rulehead">
        <h3>Tax deducted at source, and advance tax</h3>
      </header>
      <p className="muted small">
        The Tax page estimates what banks and fund houses have already deducted from these rates,
        until you type the Form 26AS figure there. For a non-resident each rate has the cess added.
        The rate on NRO interest ({v.nriInterest}%) is with the interest-rate rules in{' '}
        <a href={ratesHref}>Money rules</a>.
      </p>
      <div className="formgrid g3">
        <Field label="Non-resident: equity funds sold within a year" unit="%">
          <input name="nriStcgTds" inputMode="decimal" defaultValue={v.nriStcgTds} />
        </Field>
        <Field label="Non-resident: funds held long" unit="%">
          <input name="nriLtcgTds" inputMode="decimal" defaultValue={v.nriLtcgTds} />
        </Field>
        <Field label="Non-resident: debt and other short-term fund gains" unit="%">
          <input name="nriOtherGainsTds" inputMode="decimal" defaultValue={v.nriOtherGainsTds} />
        </Field>
        <Field label="Resident: deposit interest" unit="%">
          <input
            name="residentInterestTds"
            inputMode="decimal"
            defaultValue={v.residentInterestTds}
          />
        </Field>
        <Field label="Resident: one bank’s interest above which it deducts" unit="₹ a year">
          <input
            name="residentInterestTdsFloor"
            inputMode="numeric"
            defaultValue={v.residentInterestTdsFloor}
          />
        </Field>
        <Field
          label="Advance tax is due from"
          unit="₹ a year"
          hint="The year’s tax after tax at source."
        >
          <input name="advanceTaxFloor" inputMode="numeric" defaultValue={v.advanceTaxFloor} />
        </Field>
        {v.treaties.map((t) => (
          <Field
            key={t.code}
            label={`Treaty with ${t.name}: interest`}
            unit="%"
            hint="Of the gross interest, no cess on top. Used for a non-resident who names this country on the Tax page."
          >
            <input
              name={`treaty_${t.code}`}
              inputMode="decimal"
              defaultValue={t.interestRate}
              aria-label={`Treaty with ${t.name}: rate on interest`}
            />
          </Field>
        ))}
      </div>
      <SaveRow label="Save" pending={pending} res={res} />
    </form>
  );
}
