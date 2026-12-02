import Link from '@/components/Link';
import type { HiddenDeposits } from '@fwos/core';
import { hiddenSentence, hiddenToggle } from '@/lib/matured-list';

/**
 * The quiet line under a list that leaves out matured deposits: how many are hidden and a link that brings them back, dimmed
 * (or hides them again). The link is an address (`?matured=all`), so the choice survives a reload and the back button.
 * Renders nothing when there is nothing to hide and nothing is shown.
 */
export function HiddenDepositsNote({
  counts,
  showAll,
  showHref,
  hideHref,
}: {
  counts: HiddenDeposits;
  showAll: boolean;
  showHref: string;
  hideHref: string;
}) {
  if (counts.hidden === 0 && !counts.closedAccounts) return null;
  return (
    <p className="hiddennote small muted" data-testid="hidden-matured">
      {hiddenSentence(counts, showAll)}{' '}
      {showAll ? (
        <Link href={hideHref} scroll={false}>
          {hiddenToggle(counts, true)}
        </Link>
      ) : (
        <Link href={showHref} scroll={false}>
          {hiddenToggle(counts, false)}
        </Link>
      )}
    </p>
  );
}
