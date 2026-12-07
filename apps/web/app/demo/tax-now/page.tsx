import type { Metadata } from 'next';
import {
  buildTaxEstimate,
  DEFAULT_CONFIG,
  personStyles,
  personTaxFor,
  RULES,
  type TaxInterestInput,
  type TaxSaleInput,
} from '@fwos/core';
import { DemoShell } from '@/components/DemoShell';
import { PageHead } from '@/components/PageHead';
import { PersonFilter } from '@/components/Person';
import { Tabs } from '@/components/Tabs';
import { HouseholdTax, PersonTaxCard } from '@/app/(app)/tax/TaxNow';
import { treatyChoices } from '@/lib/tax-now';

export const metadata: Metadata = {
  title: 'Sample tax so far',
  robots: { index: false, follow: false },
};

async function sampleSave() {
  'use server';
  return { ok: true, message: 'Sample only: nothing is saved.' };
}

const TODAY = '2026-12-07';
const FY = '2026-27';

const sale = (o: Partial<TaxSaleInput>): TaxSaleInput => ({
  ownerId: 'p1',
  fund: 'Sample Flexi Cap Fund',
  category: 'Equity Scheme - Flexi Cap Fund',
  isin: 'INF000A01AB1',
  soldOn: '2026-08-12',
  acquiredOn: '2024-02-10',
  units: 1000,
  proceeds: 250_000,
  cost: 160_000,
  ...o,
});
const interest = (o: Partial<TaxInterestInput>): TaxInterestInput => ({
  ownerId: 'p1',
  kind: 'deposit',
  bank: 'Sample Bank',
  label: 'Deposit',
  accountKind: 'NRO',
  soFar: 0,
  year: 0,
  ...o,
});

/** Invented people and figures: two non-resident adults and a child, so every part of the view has something to show. */
function sample() {
  const rule = RULES.find((r) => r.fy === FY)!;
  return {
    rule,
    estimate: buildTaxEstimate({
      fy: FY,
      today: TODAY,
      rule,
      people: [
        {
          id: 'p1',
          name: 'Asha',
          dob: '1984-03-02',
          isMinor: false,
          guardianId: null,
          residency: 'NRI',
          role: 'primary',
        },
        {
          id: 'p2',
          name: 'Ravi',
          dob: '1982-11-19',
          isMinor: false,
          guardianId: null,
          residency: 'NRI',
          role: 'spouse',
        },
        {
          id: 'p3',
          name: 'Mira',
          dob: '2011-08-20',
          isMinor: true,
          guardianId: 'p1',
          residency: 'NRI',
          role: 'child',
        },
      ],
      sales: [
        sale({}),
        sale({
          fund: 'Sample Small Cap Fund',
          isin: 'INF000A01CD2',
          acquiredOn: '2026-01-15',
          soldOn: '2026-09-03',
          units: 400,
          proceeds: 200_000,
          cost: 120_000,
        }),
        sale({
          ownerId: 'p2',
          fund: 'Sample Liquid Fund',
          category: 'Debt Scheme - Liquid Fund',
          isin: 'INF000A01EF3',
          acquiredOn: '2025-05-05',
          soldOn: '2026-10-21',
          units: 90,
          proceeds: 325_000,
          cost: 300_000,
        }),
      ],
      interest: [
        interest({ label: 'NRO deposit 4411', soFar: 520_000, year: 780_000 }),
        interest({ label: 'NRE deposit 9027', accountKind: 'NRE', soFar: 300_000, year: 450_000 }),
        interest({ kind: 'savings', label: 'NRO savings 1183', soFar: 9_000, year: 13_000 }),
        interest({ ownerId: 'p3', label: 'NRO deposit 5520', soFar: 20_000, year: 30_000 }),
        interest({
          ownerId: 'p2',
          bank: 'Other Bank',
          label: 'NRO deposit 7306',
          soFar: 150_000,
          year: 220_000,
        }),
        interest({
          ownerId: 'p2',
          bank: 'Other Bank',
          kind: 'savings',
          label: 'Savings 2204',
          accountKind: null,
          soFar: 2_000,
          year: 3_000,
        }),
      ],
      // Asha has answered this year's question and named the country she lives in; Ravi has not been asked yet
      settings: (id) =>
        personTaxFor(
          {
            [`${FY}:p1`]: {
              residency: 'nri',
              treaty: 'SG',
              treatyTds: false,
              treatyGains: false,
              regime: 'new',
              otherIncome: 0,
              deductions: 0,
              advancePaid: 0,
              tdsActual: null,
              carryStcl: 0,
              carryLtcl: 0,
            },
          },
          FY,
          id,
        ),
      treaties: DEFAULT_CONFIG.incomeTax.treaties,
      tdsRates: {
        nriInterest: DEFAULT_CONFIG.rates.nroTaxRate,
        nriStcg: DEFAULT_CONFIG.incomeTax.nriStcgTds,
        nriLtcg: DEFAULT_CONFIG.incomeTax.nriLtcgTds,
        nriOtherGains: DEFAULT_CONFIG.incomeTax.nriOtherGainsTds,
        residentInterest: DEFAULT_CONFIG.incomeTax.residentInterestTds,
        residentInterestFloor: DEFAULT_CONFIG.incomeTax.residentInterestTdsFloor,
      },
      advanceFloor: DEFAULT_CONFIG.incomeTax.advanceTaxFloor,
      harvest: {
        p1: { unbookedLongGain: 200_000, standingLoss: 60_000 },
        p2: { unbookedLongGain: 90_000, standingLoss: 0 },
      },
    }),
  };
}

export default async function TaxNowDemo({
  searchParams,
}: {
  searchParams: Promise<{ p?: string }>;
}) {
  const sp = await searchParams;
  const { estimate, rule } = sample();
  const names = { p1: 'Asha', p2: 'Ravi', p3: 'Mira' };
  const styles = personStyles(Object.entries(names).map(([id, name]) => ({ id, name })));
  const person = estimate.people.some((p) => p.ownerId === sp.p) ? sp.p! : null;
  return (
    <DemoShell>
      <PageHead
        title="Tax"
        subtitle="The tax each person owes so far this year and where it comes from, and which funds to sell to use each person’s free allowance. Worked out from your funds, deposits and accounts."
        pills={[{ label: `FY ${FY}`, tone: 'info' }]}
      />
      <Tabs
        base="/demo/tax-now"
        current="now"
        tabs={[
          { key: 'now', label: 'Tax so far' },
          { key: 'harvest', label: 'What to sell' },
          { key: 'refunds', label: 'Refunds' },
          { key: 'more', label: 'How it works' },
        ]}
      />
      <div className="tn-bar">
        <PersonFilter
          people={estimate.people.map((p) => styles[p.ownerId]!)}
          basePath="/demo/tax-now"
          current={person}
        />
      </div>
      {!person && (
        <HouseholdTax e={estimate} styles={styles} href={(id) => `/demo/tax-now?p=${id}`} />
      )}
      {estimate.people
        .filter((p) => !person || p.ownerId === person)
        .map((p) => (
          <PersonTaxCard
            key={p.ownerId}
            p={p}
            e={estimate}
            rule={rule}
            style={styles[p.ownerId]}
            names={names}
            save={sampleSave}
            csvHref={null}
            treaties={treatyChoices(DEFAULT_CONFIG.incomeTax.treaties)}
          />
        ))}
    </DemoShell>
  );
}
