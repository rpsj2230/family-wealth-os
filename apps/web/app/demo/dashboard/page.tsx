import type { Metadata } from 'next';
import { guardWords, parseHomeRange, parseMovementKey, sampleGuardState } from '@fwos/core';
import { GuardBanner } from '@/components/GuardBanner';
import { HomeView } from '@/app/(app)/dashboard/HomeView';
import { DemoShell } from '@/components/DemoShell';
import { PageHead } from '@/components/PageHead';
import { niceDate } from '@/lib/dates';
import { demoHomeInput } from '@/lib/demo-home';
import { buildHome } from '@/lib/home';

export const metadata: Metadata = {
  title: 'Sample dashboard',
  robots: { index: false, follow: false },
};

/** Public preview of Home with an invented household: the same view as the signed-in page, no private data is read. */
export default async function DemoDashboard({
  searchParams,
}: {
  searchParams: Promise<{
    range?: string;
    period?: string;
    from?: string;
    to?: string;
    guard?: string;
  }>;
}) {
  const { range, period, from, to, guard } = await searchParams;
  // the server-time guard at one of its levels: ?guard=alert, slow or stop (left out otherwise)
  const serverTime =
    guard === 'stop' || guard === 'slow' || guard === 'alert'
      ? sampleGuardState(guard === 'stop' ? 84 : guard === 'slow' ? 72 : 63)
      : null;
  const guardBanner = serverTime ? guardWords(serverTime).banner : null;
  const home = buildHome({
    ...demoHomeInput(parseHomeRange(range)),
    serverTime,
    movement: {
      key: parseMovementKey(period),
      custom: { ...(from ? { from } : {}), ...(to ? { to } : {}) },
    },
  });
  const late = home.attention.filter((a) => a.tone === 'bad').length;
  return (
    <DemoShell>
      {guardBanner && (
        <GuardBanner
          text={guardBanner}
          href={`/demo/settings?tab=connections&guard=${guard === 'stop' ? 'stop' : 'slow'}#server-time`}
        />
      )}
      <PageHead
        title="Family wealth"
        subtitle="Net worth, how the money is growing, and what needs you."
        pills={[
          { label: `values as of ${niceDate(home.asOf ?? home.today)}`, tone: 'info' },
          home.attention.length === 0
            ? { label: 'Nothing needs you', tone: 'ok' }
            : {
                label: `${home.attention.length} need${home.attention.length === 1 ? 's' : ''} you${late > 0 ? `, ${late} late` : ''}`,
                tone: late > 0 ? 'bad' : 'warn',
                href: '#hm-needs',
              },
        ]}
      />
      <HomeView m={home} sample />
    </DemoShell>
  );
}
