import type { Metadata } from 'next';
import Link from 'next/link';
import { StatementPasswordsView } from '@/app/(app)/settings/statement-passwords/View';
import { statementPasswordGrid } from '@/lib/statement-password-grid';

export const metadata: Metadata = {
  title: 'Sample: Statement passwords',
  robots: { index: false, follow: false },
};

const PEOPLE = [
  { id: '00000000-0000-0000-0000-00000000aa01', name: 'Anil' },
  { id: '00000000-0000-0000-0000-00000000aa02', name: 'Beena' },
];
const BANKS = [
  { id: '00000000-0000-0000-0000-00000000bb01', name: 'Sample Jan Bank' },
  { id: '00000000-0000-0000-0000-00000000bb02', name: 'Sample Equity Bank' },
  { id: '00000000-0000-0000-0000-00000000bb03', name: 'Sample Coastal Bank' },
];
const [A, B] = PEOPLE.map((p) => p.id) as [string, string];
const [J, E, C] = BANKS.map((b) => b.id) as [string, string, string];

/** Public preview of Settings > Statement passwords with invented banks and people. Nothing is stored and no password exists. */
export default async function DemoStatementPasswords({
  searchParams,
}: {
  searchParams: Promise<{ owner?: string; bank?: string }>;
}) {
  const sp = await searchParams;
  const grid = statementPasswordGrid(
    BANKS,
    PEOPLE,
    [
      { ownerId: A, institutionId: J },
      { ownerId: B, institutionId: J },
      { ownerId: A, institutionId: E },
      { ownerId: B, institutionId: C },
    ],
    [
      { ownerId: A, institutionId: J, savedOn: '2026-10-20' },
      { ownerId: B, institutionId: C, savedOn: '2026-10-24' },
    ],
  );
  return (
    <main className="content">
      <p>
        <Link href="/login">← Sign in</Link>
      </p>
      <p className="notice warn" role="note">
        Invented banks and people, to show the page. Nothing here is your data, and nothing is
        saved.
      </p>
      <StatementPasswordsView
        people={PEOPLE}
        banks={BANKS}
        grid={grid}
        owner={sp.owner}
        bank={sp.bank}
        base="/demo/settings"
      />
    </main>
  );
}
