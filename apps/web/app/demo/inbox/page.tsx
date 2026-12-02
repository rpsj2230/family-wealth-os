import type { Metadata } from 'next';
import Link from '@/components/Link';
import { EMAIL_KINDS, type EmailKind, type SkipGroup } from '@fwos/core';
import { BottomNav, Sidebar } from '@/components/AppNav';
import { PageHead } from '@/components/PageHead';
import { DEMO_ACCOUNTS, demoAutomation, demoInbox } from '@/lib/demo-datain';
import { INBOX_TABS, InboxBoard, type InboxTab } from '@/app/(app)/inbox/Board';
import { bankStatementRows, fundStatementRows, statementReport } from '@/lib/statement-report';

export const metadata: Metadata = {
  title: 'Sample bank emails',
  robots: { index: false, follow: false },
};

/** Invented statements that came by e-mail: one read, one waiting for its password, one in a layout not known yet, one fund statement. */
const DEMO_REPORT = statementReport([
  ...bankStatementRows([
    {
      receivedOn: '2026-10-05',
      bank: 'Sample Jan Bank',
      outcome: 'applied',
      reason: 'Bank statement: 1 account, 23 new lines',
    },
    {
      receivedOn: '2026-10-06',
      bank: 'Sample Jan Bank',
      outcome: 'needs_review',
      reason: 'Bank statement not read: statement.pdf: None of the saved passwords opens it.',
    },
    {
      receivedOn: '2026-10-07',
      bank: 'Sample Equity Bank',
      outcome: 'needs_review',
      reason: 'Bank statement not read: estatement.pdf: no transaction lines were found in it.',
      layoutId: '00000000-0000-0000-0000-00000000cc01',
    },
  ]),
  ...fundStatementRows([
    {
      items: [
        {
          date: '2026-10-12',
          registrar: 'CAMS',
          person: 'Anil',
          outcome: 'imported',
          text: 'Imported: 6 funds, 14 new transactions',
        },
      ],
    },
  ]),
]);

async function noSignOut() {
  'use server';
}

const FILTERS = ['all', 'notbalance', 'older', 'dismissed', 'problem'] as const;

/** Public preview of the bank-email inbox with invented messages: nothing is read or saved. */
export default async function DemoInbox({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; f?: string; k?: string }>;
}) {
  const sp = await searchParams;
  const tab: InboxTab = (INBOX_TABS as readonly string[]).includes(sp.tab ?? '')
    ? (sp.tab as InboxTab)
    : 'overview';
  const filter = ((FILTERS as readonly string[]).includes(sp.f ?? '') ? sp.f : 'all') as
    SkipGroup | 'all';
  const kind = ((EMAIL_KINDS as readonly string[]).includes(sp.k ?? '') ? sp.k : 'all') as
    EmailKind | 'all';
  const cards = demoAutomation();
  const entries = demoInbox();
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
            Sample with invented messages: nothing here is read from a real mailbox.{' '}
            <Link href="/login">Sign in</Link>
          </p>
          <PageHead
            title="Bank emails"
            subtitle="Every bank e-mail under your Gmail label: alerts, balances and statements, how many came of each kind and what became of them. Safe ones are recorded by themselves; anything uncertain waits here for you."
            pills={[
              { label: '3 to review', tone: 'warn' },
              { label: 'Reader: Some emails failed', tone: 'warn' },
            ]}
          />
          <InboxBoard
            base="/demo/inbox"
            tab={tab}
            filter={filter}
            kind={kind}
            entries={entries}
            accounts={DEMO_ACCOUNTS}
            automation={cards}
            label="FWOS/Inbox"
            aiReady={false}
            report={DEMO_REPORT}
            demo
          />
        </main>
      </div>
      <BottomNav />
    </div>
  );
}
