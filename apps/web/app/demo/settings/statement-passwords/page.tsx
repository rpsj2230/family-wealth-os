import type { Metadata } from 'next';
import Link from 'next/link';
import { StatementPasswordsView } from '@/app/(app)/settings/statement-passwords/View';
import { statementPasswordGrid } from '@/lib/statement-password-grid';
import { bankStatementRows, fundStatementRows, statementReport } from '@/lib/statement-report';
import { BUILT_IN_STATEMENT_FORMATS, effectiveStatementFormats } from '@fwos/ingest';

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

/** An invented statement layout with every digit masked, as one that could not be read is kept. */
const SAMPLE_LAYOUT = [
  'Sample Equity Bank Ltd',
  'Statement of account for the period 99/99/9999 to 99/99/9999',
  'Account No: XXXXXX9999',
  'Opening Balance 99,999.99',
  'Txn Date Description Debit Credit Balance',
  '99/99/9999 UPI/SHOP 999.99 9,999.99',
  'Page 9 of 9',
  '99/99/9999 NEFT IN 9,999.99 99,999.99',
  'Closing Balance 99,999.99',
].join('\n');

const FORMATS = [
  {
    id: '00000000-0000-0000-0000-00000000dd01',
    bank: 'Sample Jan Bank',
    name: 'Sample Jan Bank savings',
    identify: ['Sample Jan Bank'],
    tableStart: 'Date Particulars Withdrawals Deposits Balance',
    tableEnd: 'Closing Balance',
    skip: ['Page'],
    dateOrder: 'dmy' as const,
    wrap: 'after' as const,
    enabled: true,
    sample: '',
  },
];

/** Public preview of Settings > Statement passwords with invented banks and people. Nothing is stored and no password exists. */
export default async function DemoStatementPasswords({
  searchParams,
}: {
  searchParams: Promise<{ owner?: string; bank?: string; layout?: string }>;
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
        formats={effectiveStatementFormats(BUILT_IN_STATEMENT_FORMATS, FORMATS)}
        formatBanks={BANKS.map((b, i) => ({
          name: b.name,
          statementsTo: i === 2 ? null : '2026-09-30',
        }))}
        newFormat={sp.layout ? { bank: 'Sample Equity Bank', sample: SAMPLE_LAYOUT } : null}
        fund={[
          { ownerId: A, panSaved: true, extra: 0 },
          { ownerId: B, panSaved: false, extra: 1 },
        ]}
        report={statementReport([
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
              reason:
                'Bank statement not read: statement.pdf: None of the saved passwords opens it.',
            },
            {
              receivedOn: '2026-10-07',
              bank: 'Sample Equity Bank',
              outcome: 'needs_review',
              reason:
                'Bank statement not read: estatement.pdf: no transaction lines were found in it.',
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
        ])}
      />
    </main>
  );
}
