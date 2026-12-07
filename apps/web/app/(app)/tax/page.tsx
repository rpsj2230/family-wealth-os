import Link from '@/components/Link';
import {
  effectiveRules,
  formatInr,
  fyBounds,
  fyOf,
  harvestDueOn,
  harvestTable,
  harvestView,
  personStyles,
  planLossHarvest,
} from '@fwos/core';
import {
  ensureInterestRefundRecords,
  ensureRefundRecords,
  loadHarvestPositions,
  loadSettings,
  loadTaxEstimate,
  planHarvest,
  planInterestRefunds,
} from '@fwos/data';
import type { SupabaseClient } from '@supabase/supabase-js';
import { PageHead } from '@/components/PageHead';
import { PersonBadge, PersonFilter } from '@/components/Person';
import { Tabs } from '@/components/Tabs';
import { TaxSimulator } from '@/components/TaxSimulator';
import { WhyHead } from '@/components/Why';
import { loadContext } from '@/lib/data';
import { taxExplain } from '@/lib/explain-tax';
import { loadPortfolio } from '@/lib/portfolio-data';
import { treatyChoices } from '@/lib/tax-now';
import { savePersonTax, updateRefund } from './actions';
import { HarvestPlanTable } from './HarvestPlanTable';
import { Checklist, CostsNote, niceDate, PersonHarvest } from './Parts';
import { HouseholdTax, PersonTaxCard } from './TaxNow';

export const dynamic = 'force-dynamic';

const TABS = ['now', 'harvest', 'refunds', 'more'] as const;

export default async function TaxPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; p?: string; fy?: string }>;
}) {
  const sp = await searchParams;
  // the loss section sits on the harvest tab; old links to ?tab=losses land there
  const tab = (TABS as readonly string[]).includes(sp.tab ?? '')
    ? (sp.tab as (typeof TABS)[number])
    : sp.tab === 'losses'
      ? 'harvest'
      : 'now';
  const { supabase, householdId } = await loadContext();
  if (!householdId) return <p>Create your household on the dashboard first.</p>;
  const db = supabase as unknown as SupabaseClient;
  // one read of the portfolio serves the harvest planner and the tax figures
  const loaded = await loadPortfolio(supabase);
  const { positions, ownerName, today, ytdRealised, ytd } = await loadHarvestPositions(db, {
    loaded,
  });
  const iso = today.toISOString().slice(0, 10);
  const settings = await loadSettings(db);
  const plan = planHarvest(positions, iso, {
    ytdRealised,
    rules: settings.rules,
    config: settings.config.harvest,
  });
  const losses = planLossHarvest(positions, iso, {
    ytd,
    plannedGain: Object.fromEntries(plan.plans.map((p) => [p.ownerId, p.totalGain])),
    rules: settings.rules,
    config: settings.config.harvest,
  });
  try {
    await ensureRefundRecords(db, householdId, plan);
    await ensureInterestRefundRecords(
      db,
      householdId,
      await planInterestRefunds(db, settings.config, settings.rules, iso),
    );
  } catch {
    /* the tracker below shows what is stored */
  }
  const refunds = (
    await supabase
      .from('tds_refunds')
      .select(
        'id, owner_id, fy, description, expected_gain, expected_tds, expected_refund, actual_gain, actual_tds, refund_received, status, notes',
      )
      .order('fy', { ascending: false })
  ).data as
    | {
        id: string;
        owner_id: string;
        fy: string;
        description: string | null;
        expected_gain: number;
        expected_tds: number;
        expected_refund: number;
        actual_gain: number | null;
        actual_tds: number | null;
        refund_received: number | null;
        status: 'planned' | 'withheld' | 'claimed' | 'received';
        notes: string | null;
      }[]
    | null;
  const styles = personStyles([...ownerName.entries()].map(([id, name]) => ({ id, name })));
  // tax so far: this year, or the one before it while its return is still to be filed
  const thisFy = fyOf(iso);
  const lastFy = fyOf(`${Number(thisFy.slice(0, 4)) - 1}-12-31`);
  const fy = sp.fy === lastFy ? lastFy : thisFy;
  const taxNow =
    tab === 'now'
      ? await loadTaxEstimate(db, {
          loaded,
          config: settings.config,
          rules: settings.rules,
          fy,
          // what could still be booked or set off only matters for the year that is running
          harvest:
            fy === thisFy
              ? Object.fromEntries(
                  [...ownerName.keys()].map((id) => {
                    const l = losses.plans.find((x) => x.ownerId === id);
                    return [
                      id,
                      {
                        unbookedLongGain: plan.plans.find((x) => x.ownerId === id)?.totalGain ?? 0,
                        standingLoss: (l?.totalShortLoss ?? 0) + (l?.totalLongLoss ?? 0),
                      },
                    ];
                  }),
                )
              : {},
        })
      : null;
  const taxRule = effectiveRules(iso < fyBounds(fy).end ? iso : fyBounds(fy).end, settings.rules);
  const person = taxNow?.estimate.people.some((p) => p.ownerId === sp.p) ? sp.p! : null;
  const view = harvestView({
    plan,
    losses,
    today: iso,
    names: Object.fromEntries(ownerName),
    rules: settings.rules,
    config: settings.config.harvest,
  });
  const reminderDue =
    harvestDueOn(plan, iso, {
      month: settings.config.reminders.harvestMonth,
      day: settings.config.reminders.harvestDay,
    }) === iso;
  const refundsOpen = (refunds ?? []).filter((r) => r.status !== 'received').length;
  const ex = taxExplain({
    view,
    plan,
    today: iso,
    refunds: refunds ?? [],
    incomeLimit: settings.config.refunds.incomeLimit,
    sample: false,
  });

  return (
    <>
      <PageHead
        title="Tax"
        subtitle="The tax each person owes so far this year and where it comes from, and which funds to sell to use each person’s free allowance. Worked out from your funds, deposits and accounts."
        pills={[
          { label: `FY ${plan.fy}`, tone: 'info' },
          {
            label: `${view.daysLeft} days to ${niceDate(plan.deadline)}`,
            // amber once the harvest reminder date chosen in Settings has come
            tone: reminderDue ? 'warn' : 'ok',
          },
          ...(plan.rulesCarriedForward
            ? [{ label: 'last year’s rules assumed', tone: 'warn' as const }]
            : !plan.rulesVerified
              ? [{ label: 'rates not yet verified', tone: 'warn' as const }]
              : []),
        ]}
        actions={
          <>
            <Link className="btn" href="/tax/filing">
              Filing papers
            </Link>
            <Link className="btn ghost" href="/settings#tax">
              Tax rules
            </Link>
          </>
        }
      />

      <Tabs
        base="/tax"
        current={tab}
        tabs={[
          { key: 'now', label: 'Tax so far' },
          {
            key: 'harvest',
            label: 'What to sell',
            badge: view.people.reduce((a, p) => a + p.sell.length, 0),
          },
          { key: 'refunds', label: 'Refunds', badge: refundsOpen },
          { key: 'more', label: 'How it works' },
        ]}
      />

      {tab === 'now' && taxNow && (
        <>
          <div className="tn-bar">
            <div className="row" role="group" aria-label="Financial year">
              {[thisFy, lastFy].map((y) => (
                <Link
                  key={y}
                  className={`btn compact ${y === fy ? 'primary' : ''}`}
                  href={y === thisFy ? '/tax' : `/tax?fy=${y}`}
                >
                  FY {y}
                </Link>
              ))}
            </div>
            <PersonFilter
              people={taxNow.estimate.people.map((p) => styles[p.ownerId]!).filter(Boolean)}
              basePath="/tax"
              current={person}
              keep={fy === thisFy ? {} : { fy }}
            />
          </div>
          {taxNow.estimate.rulesMissing || !taxRule ? (
            <p className="notice warn">
              The income-tax slabs for FY {fy} are not entered yet. Add them in{' '}
              <Link href="/settings#tax">Settings</Link>.
            </p>
          ) : (
            <>
              {taxRule.carriedForward && (
                <p className="notice warn">
                  No rules are entered for FY {fy}: last year’s rates and slabs are assumed. Check
                  them in <Link href="/settings#tax">Settings</Link>.
                </p>
              )}
              {!person && taxNow.estimate.people.length > 1 && (
                <HouseholdTax
                  e={taxNow.estimate}
                  styles={styles}
                  href={(id) => `/tax?${fy === thisFy ? '' : `fy=${fy}&`}p=${id}`}
                />
              )}
              {taxNow.estimate.people
                .filter((p) => !person || p.ownerId === person)
                .map((p) => (
                  <PersonTaxCard
                    key={p.ownerId}
                    p={p}
                    e={taxNow.estimate}
                    rule={taxRule.rules}
                    style={styles[p.ownerId]}
                    names={Object.fromEntries(ownerName)}
                    save={savePersonTax}
                    csvHref={`/tax/now/csv?fy=${fy}&owner=${p.ownerId}`}
                    treaties={treatyChoices(settings.config.incomeTax.treaties)}
                  />
                ))}
              {taxNow.estimate.people.length === 0 && (
                <p className="empty">Add the people of the household in Settings first.</p>
              )}
            </>
          )}
        </>
      )}

      {tab === 'harvest' && (
        <>
          {plan.status === 'rules_missing' && (
            <p className="notice warn">
              The tax rules for this year are not entered yet. Add them in{' '}
              <Link href="/settings#tax">Settings</Link>.
            </p>
          )}
          {plan.status === 'ok' && plan.plans.length === 0 && (
            <p className="notice warn">No fund holdings found yet.</p>
          )}
          {view.people.length > 0 && (
            <HarvestPlanTable
              t={harvestTable(view, {
                today: iso,
                rules: settings.rules,
                config: settings.config.harvest,
              })}
            />
          )}
          {view.people.map((pv) => (
            <PersonHarvest key={pv.ownerId} pv={pv} person={styles[pv.ownerId]} ex={ex} />
          ))}
          {view.people.length > 0 && (
            <>
              <Checklist view={view} />
              <CostsNote view={view} why={ex['tax.costs']} />
            </>
          )}
        </>
      )}

      {tab === 'refunds' && (
        <section className="card" id="refunds">
          <WhyHead why={ex['tax.refunds']}>
            <h2>Tax refunds to claim</h2>
          </WhyHead>
          <p className="muted small">
            As a non-resident, tax is withheld when funds are sold. Each harvest creates a record
            here by itself. After you sell, enter what was actually withheld (it is on the contract
            note); when you file, mark it claimed; when the money arrives, enter it.{' '}
            <Link href="/tax/refunds/csv">Download as CSV</Link>
          </p>
          {(refunds ?? []).length === 0 ? (
            <p className="empty">
              Nothing to claim yet. A record appears when a harvest is planned.
            </p>
          ) : (
            <table className="tbl lines responsive">
              <thead>
                <tr>
                  <th>Person · year</th>
                  <th className="num">Expected gain</th>
                  <th className="num">Expected refund</th>
                  <th>Progress</th>
                </tr>
              </thead>
              <tbody>
                {(refunds ?? []).map((r) => (
                  <tr key={r.id}>
                    <td data-label="Person · year">
                      <PersonBadge p={styles[r.owner_id]} name size={20} /> · FY {r.fy}
                      <div className="muted small">{r.description}</div>
                    </td>
                    <td className="num" data-label="Expected gain">
                      {formatInr(r.expected_gain)}
                    </td>
                    <td className="num" data-label="Expected refund">
                      {formatInr(r.expected_refund)}
                      {r.refund_received !== null && (
                        <div className="small gain">received {formatInr(r.refund_received)}</div>
                      )}
                    </td>
                    <td data-label="Progress">
                      <form action={updateRefund} className="row small">
                        <input type="hidden" name="id" value={r.id} />
                        <select name="status" defaultValue={r.status} aria-label="Status">
                          <option value="planned">Planned</option>
                          <option value="withheld">Sold, tax withheld</option>
                          <option value="claimed">Claimed in return</option>
                          <option value="received">Refund received</option>
                        </select>
                        <input
                          className="mini"
                          name="actualGain"
                          placeholder="Actual gain"
                          defaultValue={r.actual_gain ?? ''}
                          aria-label="Actual gain"
                        />
                        <input
                          className="mini"
                          name="actualTds"
                          placeholder="Tax withheld"
                          defaultValue={r.actual_tds ?? ''}
                          aria-label="Tax withheld"
                        />
                        <input
                          className="mini"
                          name="refundReceived"
                          placeholder="Refund received"
                          defaultValue={r.refund_received ?? ''}
                          aria-label="Refund received"
                        />
                        <button className="btn compact">Save</button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="muted small">
            Tax withheld on NRO deposit interest is listed here too. It is refunded in full while
            each person&apos;s total taxable Indian income stays under the limit set in{' '}
            <Link href="/settings#limits">Settings</Link> (
            {formatInr(settings.config.refunds.incomeLimit)}
            {settings.config.refunds.otherIncome > 0
              ? `, with ${formatInr(settings.config.refunds.otherIncome)} of other income counted`
              : ''}
            ). Over the limit the refund depends on the tax actually due, so none is expected until
            you check with an adviser.
          </p>
        </section>
      )}

      {tab === 'more' && (
        <>
          <section className="card">
            <h2>How “Tax so far” is worked out</h2>
            <ul className="list small">
              <li>
                Each person is one taxpayer. A child’s income is added to a parent’s until the 18th
                birthday (the parent named as guardian, otherwise the first adult); from that day
                the child has a card and allowances of their own.
              </li>
              <li>
                “So far” counts every fund sale of the year and the interest earned up to today.
                “Whole year” keeps the same sales and runs the interest on to 31 March; nothing is
                assumed about sales you have not made.
              </li>
              <li>
                Fund gains go into four groups: equity funds held up to the long-term period (a flat
                rate), equity funds held longer (a flat rate above the yearly allowance), other
                funds held long enough (a flat rate, no allowance), and debt funds and other
                short-term gains (taxed with your income at slab rates). A loss is set against the
                gains taxed highest first.
              </li>
              <li>
                Interest on deposits and savings accounts is taxed at slab rates, together with the
                other income you type into a person’s details. Interest on NRE and FCNR accounts is
                not taxed for a non-resident. A joint account’s interest is shared equally between
                its holders.
              </li>
              <li>
                Slab tax is shared between its sources in proportion, so each line shows its own
                part. A resident’s unused tax-free band is set against fund gains, and the rebate
                applies to residents only; a non-resident gets neither.
              </li>
              <li>
                Tax deducted at source is estimated from the rates in Settings → Tax rules, until
                you type the Form 26AS figure into the person’s details. Slabs, the rebate,
                surcharge and advance-tax dates of each year are in Settings → Tax rules too.
              </li>
              <li>
                Non-resident or resident is each person’s own answer for the year (the card asks
                once a year; until then last year’s answer or the People page is used). A
                non-resident keeps the slabs but gets no rebate, and banks and fund houses deduct
                tax at flat rates whatever the person’s own tax is; “Tax deducted at source and what
                comes back” sets the two side by side, source by source.
              </li>
              <li>
                A non-resident who names the country they live in (Your details) uses its treaty
                with India. Interest is worked out both ways, the slabs and the treaty’s flat rate
                on the gross amount, and the cheaper is used, as the law allows. With the papers at
                the bank, tax at source on interest is taken at the treaty rate. The treaty’s
                reading that gains on fund units are taxed only abroad is applied only when you tick
                that claim; it rests on a tribunal ruling and should be confirmed with a tax
                adviser. The treaty rates are in Settings → Tax rules.
              </li>
              <li>
                Not counted: salary and business income unless typed in as other income, and the
                interest deductions for residents (80TTA and 80TTB) unless typed in as deductions.
                These are estimates for planning, not a tax return.
              </li>
            </ul>
          </section>
          <section className="card">
            <h2>How this is worked out, and its limits</h2>
            <ul className="list small">
              {plan.assumptions.map((a) => (
                <li key={a}>{a}</li>
              ))}
              <li>
                Units bought on a monthly SIP are separate lots, each with its own one-year clock,
                exit-load window and (for ELSS) lock-in. With a fund statement the lots are exact;
                without one they are estimated from the SIP start date and marked so.
              </li>
              <li>
                Units bought before 1 February 2018 use the higher of what was paid and the lower of
                the 31 January 2018 price and the sale price, when that price is available.
              </li>
              <li>
                Only equity-oriented funds are harvested. International, gold and debt funds, and
                hybrids whose equity share is unclear, are left out and named.
              </li>
            </ul>
          </section>
          <details className="card">
            <summary>Try a specific sale (simulator)</summary>
            <TaxSimulator rules={settings.rules} why={ex['tax.simulator']} />
          </details>
        </>
      )}
    </>
  );
}
