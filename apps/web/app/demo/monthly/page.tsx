import type { Metadata } from 'next';
import Link from '@/components/Link';
import { buildMonthlyExplain, DEFAULT_CONFIG, standings, summarizeStandings } from '@fwos/core';
import { BottomNav, Sidebar } from '@/components/AppNav';
import { AutomationStrip } from '@/components/AutomationCards';
import { PageHead } from '@/components/PageHead';
import { Tabs } from '@/components/Tabs';
import { RecentStatements } from '@/app/(app)/monthly/RecentStatements';
import { DEMO_NAMES, DEMO_STATEMENTS } from '@/lib/demo-fund-mail';
import { Why } from '@/components/Why';
import { QuickEditProvider } from '@/components/QuickEdit';
import { UpdateGrid } from '@/components/UpdateGrid';
import { demoModel } from '@/lib/demo-fixture';
import { demoAutomation } from '@/lib/demo-datain';
import { DEMO_SYNC_INFO, demoSyncView } from '@/lib/demo-sheet-sync';
import { SheetSyncButton } from '@/components/SheetSync';
import { quickModel } from '@/lib/quick-edit';
import type { GridRow } from '@/lib/monthly';
import { MonthlyGrid } from '@/app/(app)/monthly/MonthlyGrid';

export const metadata: Metadata = {
  title: 'Sample monthly update',
  robots: { index: false, follow: false },
};

async function noSignOut() {
  'use server';
}

const OTHER: GridRow[] = [
  {
    id: 'o1',
    name: 'Sample Flat',
    owner: 'Anil',
    type: 'property',
    group: 'Property',
    currency: 'INR',
    mode: 'value',
    latestAmount: 8_500_000,
    latestAsOf: '2026-03-31',
    freshness: 'stale',
    estimatedToday: 8_500_000,
    fxRate: null,
    interestRate: null,
    tdsRate: null,
    status: 'active',
    origin: { label: 'You, 31 Mar', kind: 'manual' },
  },
  {
    id: 'o2',
    name: 'Sample Pension Plan',
    owner: 'Beena',
    type: 'ulip',
    group: 'ULIP / pension',
    currency: 'INR',
    mode: 'value',
    latestAmount: 640_000,
    latestAsOf: '2026-10-05',
    freshness: 'current',
    estimatedToday: 640_000,
    fxRate: null,
    interestRate: null,
    tdsRate: null,
    status: 'active',
    origin: { label: 'Imported sheet, 5 Oct', kind: 'import' },
  },
];

/** Public preview of the Monthly update with invented banks: typing works, saving needs a sign-in. */
export default async function DemoMonthly({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const sp = await searchParams;
  const tab = sp.tab === 'other' ? 'other' : sp.tab === 'funds' ? 'funds' : 'banks';
  const { blocks, styles, assets, fds, people, institutionNames } = demoModel();
  const quick = quickModel({
    blocks,
    assets,
    fds,
    ownerNames: Object.fromEntries(people.map((x) => [x.id, x.name])),
    institutions: Object.entries(institutionNames).map(([id, name]) => ({ id, name })),
  });
  const shown = blocks.slice(0, 6);
  const sum = summarizeStandings(standings(shown, '2026-10-26'));
  const waiting = sum.waiting + sum.attention;
  const exM = buildMonthlyExplain({
    today: '2026-10-26',
    month: 'October 2026',
    summary: sum,
    freshnessDays: DEFAULT_CONFIG.estimates.freshnessDays,
    links: { inbox: '/demo/inbox', accounts: '/demo/accounts' },
  });
  const tabs = [
    { key: 'banks', label: 'Banks and deposits', badge: waiting },
    { key: 'funds', label: 'Mutual funds' },
    { key: 'other', label: 'Property, loans and other' },
  ];
  return (
    <div className="shell">
      <Sidebar email="sample@example.com" signOut={noSignOut} />
      <div>
        <header className="topbar">
          <Link href="/login" className="brand">
            <span>Family Wealth OS</span>
          </Link>
        </header>
        <main className="content">
          <p className="notice warn" role="note">
            Sample with invented names and amounts: typing works, saving needs a sign-in.{' '}
            <Link href="/login">Sign in</Link>
          </p>
          <PageHead
            title="Monthly update"
            subtitle="Keep every balance current for October 2026. Type a new balance, or mark a bank as unchanged; deposits and funds look after themselves."
            pills={[
              {
                label: `${sum.current} of ${sum.banks} banks up to date`,
                tone: waiting === 0 ? 'ok' : 'warn',
                why: exM['monthly.status'],
              },
            ]}
            actions={<SheetSyncButton info={DEMO_SYNC_INFO} demoView={demoSyncView()} />}
          />
          <Tabs base="/demo/monthly" current={tab} tabs={tabs} />
          <p className="muted small">
            Each balance shows how current it is and who recorded it.{' '}
            <Why explain={exM['monthly.freshness']} />
          </p>
          {tab === 'funds' ? (
            <>
              <section className="card wide">
                <div className="cardhead">
                  <h2>Fund statements from your e-mail</h2>
                </div>
                <p className="muted small">
                  Signed in, this button looks in your Gmail for fund statements, says what they
                  would change and applies them when you press Apply.
                </p>
                <button className="btn primary" type="button" disabled data-testid="fm-check">
                  Check e-mail for fund statements
                </button>
              </section>
              <RecentStatements rows={DEMO_STATEMENTS} names={DEMO_NAMES} />
            </>
          ) : tab === 'other' ? (
            <MonthlyGrid rows={OTHER} today="2026-10-26" />
          ) : (
            <>
              <AutomationStrip
                cards={demoAutomation().filter((c) => c.key !== 'digest' && c.key !== 'rates')}
              />
              <QuickEditProvider {...quick} styles={styles} today="2026-10-26">
                <UpdateGrid
                  blocks={shown}
                  styles={styles}
                  today="2026-10-26"
                  fxHint={{}}
                  institutions
                />
              </QuickEditProvider>
            </>
          )}
        </main>
      </div>
      <BottomNav />
    </div>
  );
}
