import Link from '@/components/Link';

/**
 * The server-time guard's line above every page while it holds background work back (its slow and stop levels): what is paused,
 * until when, and that pages and buttons work as usual. The words come from `guardWords` (packages/core/src/cpu-guard.ts).
 */
export function GuardBanner({
  text,
  href = '/settings?tab=connections#server-time',
}: {
  text: string;
  /** where "See the numbers" goes (the public sample passes its own Settings) */
  href?: string;
}) {
  return (
    <p className="notice warn noprint" role="status" data-testid="guard-banner">
      {text} <Link href={href}>See the numbers</Link>
    </p>
  );
}
