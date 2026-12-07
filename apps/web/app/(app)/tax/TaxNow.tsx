import Link from '@/components/Link';
import {
  formatInr,
  shortDate,
  type PersonStyle,
  type PersonTax,
  type TaxEstimate,
  type TaxLineKey,
  type TaxResult,
  type TaxRuleSet,
} from '@fwos/core';
import { XlsxButton } from '@/components/CentreTools';
import { PersonBadge } from '@/components/Person';
import { adviceWords, LINE_LABEL, lineHow, shownLines, taxReturnTables } from '@/lib/tax-now';
import {
  PersonTaxForm,
  ResidencyAsk,
  type PersonTaxSave,
  type TreatyChoice,
} from './PersonTaxForm';
import './tax.css';

const inr = (n: number) => formatInr(Math.round(n));
const signed = (n: number) => `${n < -0.5 ? '−' : ''}${inr(Math.abs(n))}`;
const pct = (r: number) => `${Math.round(r * 1000) / 10}%`;

function Tiles({ soFar, year, partial }: { soFar: TaxResult; year: TaxResult; partial: boolean }) {
  const paid = soFar.tds + soFar.advance;
  return (
    <div className="kpis tn-kpis">
      <div className="kpi main">
        <div className="kpi-label">{partial ? 'Tax so far this year' : 'Tax for the year'}</div>
        <div className="kpi-value" data-testid="tn-tax">
          {inr(soFar.tax)}
        </div>
        <div className="kpi-sub muted">on what has been earned and sold up to today</div>
      </div>
      <div className="kpi">
        <div className="kpi-label">Already deducted or paid</div>
        <div className="kpi-value">{inr(paid)}</div>
        <div className="kpi-sub muted">
          {soFar.tdsEstimated ? 'at source, estimated' : 'Form 26AS figure'}
          {soFar.advance > 0 ? `, and ${inr(soFar.advance)} advance tax` : ''}
        </div>
      </div>
      <div className="kpi">
        <div className="kpi-label">{soFar.net >= 0 ? 'Still to pay' : 'Refund due'}</div>
        <div className={`kpi-value ${soFar.net >= 0.5 ? 'tn-due' : 'gain'}`} data-testid="tn-net">
          {inr(Math.abs(soFar.net))}
        </div>
        <div className="kpi-sub muted">
          {soFar.net >= 0 ? 'tax less what is already paid' : 'comes back when you file'}
        </div>
      </div>
      {partial && (
        <div className="kpi">
          <div className="kpi-label">Whole year, if nothing else is sold</div>
          <div className="kpi-value">{inr(year.tax)}</div>
          <div className="kpi-sub muted">
            {year.net >= 0
              ? `${inr(year.net)} to pay after tax at source`
              : `${inr(-year.net)} refund after tax at source`}
          </div>
        </div>
      )}
    </div>
  );
}

function Breakdown({ p, rule, partial }: { p: PersonTax; rule: TaxRuleSet; partial: boolean }) {
  const keys = shownLines(p.soFar, p.year);
  const of = (r: TaxResult, k: TaxLineKey) => r.lines.find((l) => l.key === k)!;
  if (keys.length === 0 && p.soFar.exemptInterest < 0.5)
    return <p className="empty">No income or fund sales on record for this year yet.</p>;
  let group = '';
  return (
    <table className="tbl lines responsive tn-table">
      <thead>
        <tr>
          <th>Where it comes from</th>
          <th className="num">Earned so far</th>
          <th className="num">Taxed on</th>
          <th>How it is taxed</th>
          <th className="num">Tax so far</th>
          <th className="num">Deducted at source</th>
          {partial && <th className="num">Tax, whole year</th>}
        </tr>
      </thead>
      <tbody>
        {keys.map((k) => {
          const s = of(p.soFar, k);
          const y = of(p.year, k);
          const head = LINE_LABEL[k].group !== group ? (group = LINE_LABEL[k].group) : null;
          return (
            <tr key={k} data-testid={`tn-line-${k}`}>
              <td data-label="Where it comes from">
                {head && <div className="tn-group">{head}</div>}
                {LINE_LABEL[k].label}
              </td>
              <td className="num" data-label="Earned so far">
                {signed(s.income)}
              </td>
              <td className="num" data-label="Taxed on">
                {inr(s.taxable)}
              </td>
              <td data-label="How it is taxed" className="small">
                {lineHow(s, rule, p.treaty?.name ?? null)}
              </td>
              <td className="num" data-label="Tax so far">
                <b>{inr(s.tax)}</b>
              </td>
              <td className="num" data-label="Deducted at source">
                {inr(s.tds)}
              </td>
              {partial && (
                <td className="num" data-label="Tax, whole year">
                  {inr(y.tax)}
                </td>
              )}
            </tr>
          );
        })}
        {p.soFar.exemptInterest >= 0.5 && (
          <tr className="tn-exempt">
            <td data-label="Where it comes from">
              <div className="tn-group">Not taxed in India</div>
              Interest on NRE and FCNR accounts
            </td>
            <td className="num" data-label="Earned so far">
              {inr(p.soFar.exemptInterest)}
            </td>
            <td className="num" data-label="Taxed on">
              {inr(0)}
            </td>
            <td data-label="How it is taxed" className="small">
              exempt for a non-resident
            </td>
            <td className="num" data-label="Tax so far">
              <b>{inr(0)}</b>
            </td>
            <td className="num" data-label="Deducted at source">
              {inr(0)}
            </td>
            {partial && (
              <td className="num" data-label="Tax, whole year">
                {inr(0)}
              </td>
            )}
          </tr>
        )}
      </tbody>
      <tfoot>
        <tr className="sum">
          <th scope="row">Total, with surcharge and cess</th>
          <td className="num" data-label="Earned so far" />
          <td className="num" data-label="Taxed on">
            {inr(p.soFar.totalIncome)}
          </td>
          <td data-label="How it is taxed" />
          <td className="num" data-label="Tax so far">
            <b>{inr(p.soFar.tax)}</b>
          </td>
          <td className="num" data-label="Deducted at source">
            {inr(p.soFar.tds)}
          </td>
          {partial && (
            <td className="num" data-label="Tax, whole year">
              <b>{inr(p.year.tax)}</b>
            </td>
          )}
        </tr>
      </tfoot>
    </table>
  );
}

function Working({ r, rule }: { r: TaxResult; rule: TaxRuleSet }) {
  const rows: [string, string][] = [
    ['Income taxed at slab rates', inr(r.slabIncome)],
    ['Long-term equity gains inside the yearly allowance (not taxed)', inr(r.allowanceUsed)],
    [`Allowance left of ${inr(rule.equity.ltcgExemption)}`, inr(r.allowanceLeft)],
    ...(r.rebate > 0.5 ? ([['Rebate', `− ${inr(r.rebate)}`]] as [string, string][]) : []),
    ['Tax before surcharge and cess', inr(r.baseTax)],
    ...(r.surcharge > 0.5 ? ([['Surcharge', inr(r.surcharge)]] as [string, string][]) : []),
    [`Health and education cess (${pct(rule.cess)})`, inr(r.cess)],
    ['Tax so far', inr(r.tax)],
    [
      r.tdsEstimated
        ? 'Less: deducted at source (estimated)'
        : 'Less: deducted at source (Form 26AS)',
      `− ${inr(r.tds)}`,
    ],
    ...(r.advance > 0.5
      ? ([['Less: advance tax paid', `− ${inr(r.advance)}`]] as [string, string][])
      : []),
    [r.net >= 0 ? 'Still to pay' : 'Refund due', inr(Math.abs(r.net))],
    ...(r.lossCarried.stcl + r.lossCarried.ltcl > 0.5
      ? ([['Losses left to carry forward', inr(r.lossCarried.stcl + r.lossCarried.ltcl)]] as [
          string,
          string,
        ][])
      : []),
  ];
  return (
    <dl className="tx-facts tn-working">
      {rows.map(([k, v]) => (
        <div key={k} className="tn-wrow">
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Tax deducted at source against the tax due, source by source: what comes back with the return. A non-resident's bank and fund
 * house deduct at flat rates whatever the person's own tax is, so most of it is usually refunded.
 */
function TdsBack({ p, partial }: { p: PersonTax; partial: boolean }) {
  const s = p.soFar;
  const y = p.year;
  const back = (r: TaxResult) => r.tds + r.advance - r.tax;
  const amount = (n: number) => (n >= -0.5 ? inr(Math.max(0, n)) : `(${inr(-n)})`);
  if (s.tds < 0.5 && y.tds < 0.5 && s.advance < 0.5)
    return (
      <p className="muted small" data-testid="tn-tds-none">
        No tax has been deducted at source this year, so nothing is waiting to come back.
      </p>
    );
  const keys = shownLines(s, y).filter((k) => {
    const a = s.lines.find((l) => l.key === k)!;
    const b = y.lines.find((l) => l.key === k)!;
    return a.tds >= 0.5 || a.tax >= 0.5 || b.tds >= 0.5 || b.tax >= 0.5;
  });
  const of = (r: TaxResult, k: TaxLineKey) => r.lines.find((l) => l.key === k)!;
  const paidWords = (r: TaxResult) =>
    `${inr(r.tds)} deducted at source${r.advance > 0.5 ? ` and ${inr(r.advance)} advance tax` : ''}`;
  return (
    <div data-testid="tn-tds">
      <p className="tn-back">
        {back(s) >= 0.5 ? (
          <>
            So far {paidWords(s)}, against {inr(s.tax)} of tax due:{' '}
            <b className="gain" data-testid="tn-refund">
              {inr(back(s))} comes back
            </b>{' '}
            when you file the return.
          </>
        ) : (
          <>
            So far {paidWords(s)}, against {inr(s.tax)} of tax due:{' '}
            <b className="tn-due">{inr(-back(s))} is still to pay</b>, so nothing comes back yet.
          </>
        )}
        {partial && (
          <>
            {' '}
            By 31 March, as things stand: {paidWords(y)}, {inr(y.tax)} of tax,{' '}
            <b>
              {back(y) >= 0.5 ? `${inr(back(y))} to come back` : `${inr(-back(y))} still to pay`}
            </b>
            .
          </>
        )}
      </p>
      <table className="tbl lines responsive tn-table">
        <thead>
          <tr>
            <th>Deducted from</th>
            <th className="num">So far: deducted</th>
            <th className="num">So far: tax due on it</th>
            <th className="num">So far: comes back (to pay)</th>
            {partial && <th className="num">Whole year: deducted</th>}
            {partial && <th className="num">Whole year: comes back (to pay)</th>}
          </tr>
        </thead>
        <tbody>
          {keys.map((k) => {
            const a = of(s, k);
            const b = of(y, k);
            return (
              <tr key={k} data-testid={`tn-back-${k}`}>
                <td data-label="Deducted from">{LINE_LABEL[k].label}</td>
                <td className="num" data-label="Deducted so far">
                  {inr(a.tds)}
                </td>
                <td className="num" data-label="Tax due on it">
                  {inr(a.tax)}
                </td>
                <td className="num" data-label="Comes back (to pay)">
                  <b>{amount(a.tds - a.tax)}</b>
                </td>
                {partial && (
                  <td className="num" data-label="Whole year: deducted">
                    {inr(b.tds)}
                  </td>
                )}
                {partial && (
                  <td className="num" data-label="Whole year: comes back (to pay)">
                    {amount(b.tds - b.tax)}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="sum">
            <th scope="row">Total{s.advance > 0.5 ? ', with advance tax paid' : ''}</th>
            <td className="num" data-label="Deducted so far">
              {inr(s.tds + s.advance)}
            </td>
            <td className="num" data-label="Tax due on it">
              {inr(s.tax)}
            </td>
            <td className="num" data-label="Comes back (to pay)">
              <b>{amount(back(s))}</b>
            </td>
            {partial && (
              <td className="num" data-label="Whole year: deducted">
                {inr(y.tds + y.advance)}
              </td>
            )}
            {partial && (
              <td className="num" data-label="Whole year: comes back (to pay)">
                <b>{amount(back(y))}</b>
              </td>
            )}
          </tr>
        </tfoot>
      </table>
      <p className="muted small">
        {s.tdsEstimated
          ? 'What was deducted is estimated from the usual rates'
          : 'The total is the Form 26AS figure you typed in; the split by source is the estimate from the usual rates'}
        {p.treaty?.tdsAtTreaty ? ` (interest at the ${p.treaty.name} treaty rate)` : ''}. The refund
        is claimed in the return and is paid into your bank account after the return is processed;
        the Refunds tab keeps track of it.
      </p>
    </div>
  );
}

function AdviceList({ p, rule, fyEnd }: { p: PersonTax; rule: TaxRuleSet; fyEnd: string }) {
  if (p.advice.length === 0)
    return <p className="muted small">Nothing to suggest from this year’s figures.</p>;
  return (
    <ol className="tn-advice">
      {p.advice.map((a, i) => {
        const w = adviceWords(a, { rule, fyEnd, nri: p.residency === 'nri' });
        return (
          <li key={`${a.key}-${i}`} data-testid={`tn-advice-${a.key}`}>
            <div className="tn-adv-head">
              <b>{w.title}</b>
              {w.saving && <span className="pill ok">worth {w.saving}</span>}
            </div>
            <p className="small">
              {w.text}{' '}
              {w.href && (
                <Link href={w.href} className="small">
                  Open
                </Link>
              )}
            </p>
          </li>
        );
      })}
    </ol>
  );
}

function AdvanceTable({ p }: { p: PersonTax }) {
  const a = p.advance;
  if (!a.applies)
    return (
      <p className="muted small">
        No advance tax is due: the year’s tax after tax at source ({inr(a.liability)}) is under the
        limit, so anything left is paid with the return.
      </p>
    );
  return (
    <table className="tbl lines responsive tn-advance">
      <thead>
        <tr>
          <th>By</th>
          <th className="num">Share of the year’s tax</th>
          <th className="num">To have paid</th>
          <th className="num">Still to pay</th>
        </tr>
      </thead>
      <tbody>
        {a.steps.map((s) => (
          <tr key={s.due} className={s.past ? 'muted' : ''}>
            <td data-label="By">
              {shortDate(s.due)}
              {s.past ? ' (past)' : a.next?.due === s.due ? ' (next)' : ''}
            </td>
            <td className="num" data-label="Share of the year’s tax">
              {pct(s.share)}
            </td>
            <td className="num" data-label="To have paid">
              {inr(s.target)}
            </td>
            <td className="num" data-label="Still to pay">
              {inr(s.toPay)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Detail({ p, names }: { p: PersonTax; names: Record<string, string> }) {
  return (
    <>
      {p.sales.length > 0 && (
        <table className="tbl lines responsive">
          <thead>
            <tr>
              <th>Fund sold</th>
              <th>Bought → sold</th>
              <th className="num">Sale value</th>
              <th className="num">Cost</th>
              <th className="num">Gain</th>
              <th>Taxed as</th>
            </tr>
          </thead>
          <tbody>
            {[...p.sales]
              .sort((a, b) => a.soldOn.localeCompare(b.soldOn))
              .map((s, i) => (
                <tr key={`${s.fund}-${s.acquiredOn}-${s.soldOn}-${i}`}>
                  <td data-label="Fund sold">
                    {s.fund}
                    {s.childId && <span className="muted small"> · {names[s.childId]}</span>}
                    {!s.certain && <span className="pill warn">check the fund’s category</span>}
                  </td>
                  <td data-label="Bought → sold" className="small">
                    {shortDate(s.acquiredOn)} → {shortDate(s.soldOn)}
                  </td>
                  <td className="num" data-label="Sale value">
                    {inr(s.proceeds)}
                  </td>
                  <td className="num" data-label="Cost">
                    {inr(s.costUsed)}
                  </td>
                  <td className={`num ${s.gain < 0 ? 'fail' : ''}`} data-label="Gain">
                    {signed(s.gain)}
                  </td>
                  <td data-label="Taxed as" className="small">
                    {s.bucket === 'stEquity'
                      ? 'short-term, equity'
                      : s.bucket === 'ltEquity'
                        ? 'long-term, equity'
                        : s.bucket === 'ltOther'
                          ? 'long-term, other fund'
                          : 'slab rates'}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      )}
      {p.interest.length > 0 && (
        <table className="tbl lines responsive">
          <thead>
            <tr>
              <th>Deposit or account</th>
              <th>Type</th>
              <th className="num">Interest so far</th>
              <th className="num">Whole year</th>
              <th>Treatment</th>
            </tr>
          </thead>
          <tbody>
            {p.interest.map((x, i) => (
              <tr key={`${x.bank}-${x.label}-${i}`}>
                <td data-label="Deposit or account">
                  {x.bank} · {x.label}
                  {x.childId && <span className="muted small"> · {names[x.childId]}</span>}
                </td>
                <td data-label="Type" className="small">
                  {x.kind === 'deposit' ? 'Deposit' : 'Savings'}
                  {x.accountKind ? `, ${x.accountKind}` : ''}
                </td>
                <td className="num" data-label="Interest so far">
                  {inr(x.soFar)}
                </td>
                <td className="num" data-label="Whole year">
                  {inr(x.year)}
                </td>
                <td data-label="Treatment" className="small">
                  {x.treatment === 'exempt' ? (
                    'not taxed in India'
                  ) : x.treatment === 'check' ? (
                    <span className="pill warn">counted as taxable: set the account type</span>
                  ) : (
                    'taxable'
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

export function PersonTaxCard({
  p,
  e,
  rule,
  style,
  names,
  save,
  csvHref,
  treaties,
}: {
  p: PersonTax;
  e: TaxEstimate;
  rule: TaxRuleSet;
  style: PersonStyle | undefined;
  names: Record<string, string>;
  /** the sample page passes a stand-in that saves nothing; null hides the form */
  save: PersonTaxSave | null;
  /** address of the long-term gains file for the income-tax utility; null on the sample page */
  csvHref: string | null;
  /** the treaties a non-resident can pick (Settings) */
  treaties: TreatyChoice[];
}) {
  const longSales = p.sales.filter((s) => s.bucket === 'ltEquity').length;
  return (
    <section className="card tn-person" id={`tax-${p.ownerId}`} data-testid="tn-person">
      <header className="tx-head">
        <h2>
          <PersonBadge p={style} size={22} /> {p.name}
        </h2>
        <span className="tn-tags">
          <span className="pill info" data-testid="tn-residency">
            {p.residency === 'nri' ? 'Non-resident (NRI)' : 'Resident'}
          </span>
          {p.treaty && <span className="pill info">{p.treaty.name} treaty</span>}
          <span className="pill">{p.year.regime === 'new' ? 'New regime' : 'Old regime'}</span>
        </span>
      </header>
      {save && p.residencyFrom !== 'answer' && (
        <ResidencyAsk
          fy={e.fy}
          ownerId={p.ownerId}
          v={p.settings}
          assumed={p.residency}
          from={p.residencyFrom}
          save={save}
        />
      )}
      <Tiles soFar={p.soFar} year={p.year} partial={e.partialYear} />

      {p.children.length > 0 && (
        <p className="notice" role="note">
          Includes{' '}
          {p.children
            .map((c) => `${c.name}’s income for the year (${inr(c.income)})`)
            .join(' and ')}
          : a child’s income is taxed with a parent until the 18th birthday.
        </p>
      )}
      {(p.unknownCost > 0 || p.uncertainFunds.length > 0 || p.accountsToCheck > 0) && (
        <ul className="notice warn list small" role="note">
          {p.unknownCost > 0 && (
            <li>
              {p.unknownCost} sale{p.unknownCost === 1 ? '' : 's'} left out: the purchase is not on
              the fund statement, so the gain is not known. Import the full statement to count it.
            </li>
          )}
          {p.uncertainFunds.length > 0 && (
            <li>
              Counted as equity funds from the name only: {p.uncertainFunds.join(', ')}. Confirm the
              scheme on the fund’s page so the right rate is used.
            </li>
          )}
          {p.accountsToCheck > 0 && (
            <li>
              {p.accountsToCheck} account{p.accountsToCheck === 1 ? '' : 's'} with no type recorded
              (NRE or NRO) counted as taxable. Set the type in{' '}
              <Link href="/accounts/edit">Accounts</Link>.
            </li>
          )}
        </ul>
      )}

      <h3 className="tn-h">Where the tax comes from</h3>
      <Breakdown p={p} rule={rule} partial={e.partialYear} />
      <details className="disclose tx-working">
        <summary>How the total is reached</summary>
        <Working r={p.soFar} rule={rule} />
        <ul className="list small muted">
          {p.soFar.assumptions.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      </details>
      {(p.sales.length > 0 || p.interest.length > 0) && (
        <details className="disclose tx-working">
          <summary>
            Every sale and account behind these figures ({p.sales.length + p.interest.length})
          </summary>
          <Detail p={p} names={names} />
        </details>
      )}

      <h3 className="tn-h">Tax deducted at source (TDS) and what comes back</h3>
      <TdsBack p={p} partial={e.partialYear} />

      <h3 className="tn-h">What you can do to pay less</h3>
      <AdviceList p={p} rule={rule} fyEnd={e.to} />

      <h3 className="tn-h">Advance tax</h3>
      <AdvanceTable p={p} />

      <h3 className="tn-h">For the tax return</h3>
      <div className="row tn-exports">
        <XlsxButton
          tables={taxReturnTables(p, e, rule, names)}
          lines={[
            `${p.name}, financial year ${e.fy}`,
            'An estimate from the app’s records, laid out in the order of the return’s schedules.',
          ]}
          fileName={`tax-working-${e.fy}-${p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
        />
        {csvHref &&
          (longSales > 0 ? (
            <a className="btn compact" href={csvHref} data-testid="tn-csv">
              Long-term gains file for the income-tax website (CSV)
            </a>
          ) : (
            <span className="muted small">
              No long-term equity sale yet, so there is no gains file to upload.
            </span>
          ))}
      </div>
      <p className="muted small">
        The Excel file has the computation and each schedule’s figures (capital gains with the five
        date windows, interest, special rates, tax deducted) to copy into the return. The CSV is in
        the income-tax utility’s own template: upload it in Schedule 112A
        {p.residency === 'nri' ? ' or, as a non-resident, Schedule 115AD(1)(b)(iii)' : ''} instead
        of typing each sale.
      </p>

      {save && (
        <details className="disclose tx-working" id={`details-${p.ownerId}`}>
          <summary>
            Your details for {e.fy}
            {p.settings.entered
              ? ''
              : ' (not entered yet: the new regime and no other income are assumed)'}
          </summary>
          <PersonTaxForm
            fy={e.fy}
            ownerId={p.ownerId}
            v={p.settings}
            residency={p.residency}
            treaties={treaties}
            save={save}
          />
        </details>
      )}
    </section>
  );
}

/** Everyone at a glance: one row per taxpayer. */
export function HouseholdTax({
  e,
  styles,
  href,
}: {
  e: TaxEstimate;
  styles: Record<string, PersonStyle>;
  href: (ownerId: string) => string;
}) {
  const sum = (f: (p: PersonTax) => number) => e.people.reduce((a, p) => a + f(p), 0);
  return (
    <section className="card" data-testid="tn-household">
      <h2>Everyone, FY {e.fy}</h2>
      <table className="tbl lines responsive tn-sum">
        <thead>
          <tr>
            <th>Person</th>
            <th className="num">Tax so far</th>
            <th className="num">Deducted or paid</th>
            <th className="num">To pay (refund)</th>
            {e.partialYear && <th className="num">Tax, whole year</th>}
          </tr>
        </thead>
        <tbody>
          {e.people.map((p) => (
            <tr key={p.ownerId}>
              <td data-label="Person">
                <Link href={href(p.ownerId)}>
                  <PersonBadge p={styles[p.ownerId]} name size={20} />
                </Link>
              </td>
              <td className="num" data-label="Tax so far">
                {inr(p.soFar.tax)}
              </td>
              <td className="num" data-label="Deducted or paid">
                {inr(p.soFar.tds + p.soFar.advance)}
              </td>
              <td className="num" data-label="To pay (refund)">
                {p.soFar.net >= 0 ? inr(p.soFar.net) : `(${inr(-p.soFar.net)})`}
              </td>
              {e.partialYear && (
                <td className="num" data-label="Tax, whole year">
                  {inr(p.year.tax)}
                </td>
              )}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="sum">
            <th scope="row">Household</th>
            <td className="num" data-label="Tax so far">
              <b>{inr(sum((p) => p.soFar.tax))}</b>
            </td>
            <td className="num" data-label="Deducted or paid">
              {inr(sum((p) => p.soFar.tds + p.soFar.advance))}
            </td>
            <td className="num" data-label="To pay (refund)">
              {sum((p) => p.soFar.net) >= 0
                ? inr(sum((p) => p.soFar.net))
                : `(${inr(-sum((p) => p.soFar.net))})`}
            </td>
            {e.partialYear && (
              <td className="num" data-label="Tax, whole year">
                <b>{inr(sum((p) => p.year.tax))}</b>
              </td>
            )}
          </tr>
        </tfoot>
      </table>
      {e.minors.length > 0 && (
        <p className="muted small" data-testid="tn-minors">
          {e.minors
            .map((m) => {
              const parent = e.people.find((p) => p.ownerId === m.parentId)?.name;
              return `${m.name} is taxed with ${parent ?? 'a parent'} until ${m.adultOn ? shortDate(m.adultOn) : 'the 18th birthday (add the date of birth in Settings)'}, then gets a card here`;
            })
            .join('. ')}
          .
        </p>
      )}
      <p className="muted small">
        Each person is taxed alone: allowances, slabs and losses do not move between people. These
        are estimates for planning, not a tax return.
      </p>
    </section>
  );
}
