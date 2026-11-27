'use client';

import { useLinkStatus } from 'next/link';

/** Inside a tab link: while its view is being prepared, the tab shows a moving bar at once, so a click never looks ignored. */
export function TabPending() {
  const { pending } = useLinkStatus();
  return <span className={`tab2-pending${pending ? ' on' : ''}`} aria-hidden="true" />;
}
