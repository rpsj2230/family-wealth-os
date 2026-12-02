import Link from '@/components/Link';
import { formatInr } from '@fwos/core';
import type { AccountLine } from '@fwos/data';
import { niceDate } from '@/lib/dates';
import { workedBalances, type PrintedBalance, type StatementPeriod } from '@/lib/worked-balance';
import { TransactionsTable } from './TransactionsTable';

/**
 * Every line of the account's bank statements as a working table (components/TransactionsTable.tsx): search, periods, filters,
 * sort, pages and export. A line opens its own page: what it is, why, and where its money came from (its trail).
 */
export function StatementLines({
  assetId,
  lines,
  hrefTemplate = `/asset/${assetId}/line/{id}`,
  answerHref = '/transactions?tab=statements',
  fileName = 'transactions',
  heldBy = null,
  printed = [],
  periods = [],
}: {
  assetId: string;
  lines: AccountLine[];
  /** a line's page, with {id} for the line; null: the lines open no page */
  hrefTemplate?: string | null;
  answerHref?: string;
  fileName?: string;
  /**
   * the account is in this person's name, not the family's: its lines are the account's own record, shown here only. They are not
   * sorted or answered and count in no figure (the transfers with the family's accounts are on those accounts' lines).
   */
  heldBy?: string | null;
  /** the opening and closing balances its statements print (statementAnchors): a line that lost its balance is worked out from them */
  printed?: readonly PrintedBalance[];
  /** the statements' periods with both balances (statementPeriods): inside one that adds up, every line gets its balance */
  periods?: readonly StatementPeriod[];
}) {
  if (lines.length === 0) return null;
  // a line with no balance (an alert, a list pasted from the bank's app) takes the balance before it plus its amount, marked ≈
  // the lines come newest first: worked out oldest first, in the bank's order within a day
  const worked = workedBalances([...lines].reverse(), () => assetId, 35, printed, periods);
  const rows = lines.map((l) =>
    l.balance === null && worked.has(l.id)
      ? { ...l, balance: worked.get(l.id)!, balanceWorked: true }
      : l,
  );
  const open = lines.filter((l) => l.toAnswer).length;
  const first = lines.reduce((a, l) => (l.date < a ? l.date : a), lines[0]!.date);
  const last = lines.reduce((a, l) => (l.date > a ? l.date : a), lines[0]!.date);
  return (
    <section className="detailsection" aria-labelledby="sl-h" data-testid="statement-lines">
      <h2 id="sl-h">Transactions</h2>
      <p className="muted small">
        {heldBy ? `From ${heldBy}'s account download` : 'From the bank statements'},{' '}
        {niceDate(first)} to {niceDate(last)}:{' '}
        {formatInr(lines.filter((l) => l.amount > 0).reduce((s, l) => s + l.amount, 0))} in,{' '}
        {formatInr(lines.filter((l) => l.amount < 0).reduce((s, l) => s - l.amount, 0))} out.
        {heldBy ? (
          <>
            {' '}
            The account is in {heldBy}&apos;s name, so most of this is {heldBy}&apos;s own money:
            these lines are shown here only and count in no figure. The transfers with your own
            accounts are on those accounts&apos; lines, where Explain movements and the Money trail
            count them.
          </>
        ) : null}
        {!heldBy && open > 0 && (
          <>
            {' '}
            {open} still to answer in <Link href={answerHref}>Explain movements</Link>.
          </>
        )}
        {hrefTemplate && <> Open a line to see what it was and where its money came from.</>}
      </p>
      <TransactionsTable rows={rows} hrefTemplate={hrefTemplate} fileName={fileName} />
    </section>
  );
}
