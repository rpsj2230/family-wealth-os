'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { opensAnotherPage } from '@/lib/nav-progress';

/**
 * A thin moving bar along the top of the window from the moment a link to another page of the app is clicked until that page is
 * shown. Links do not fetch pages ahead of the click (components/Link.tsx), so a click waits for the server; the bar answers it at
 * once. Clicks that open a new tab or window, download a file, leave the site or stay on the same page are left alone
 * (lib/nav-progress.ts).
 */
export function NavProgress() {
  const pathname = usePathname();
  const search = useSearchParams();
  const [busy, setBusy] = useState(false);
  const here = `${pathname}?${search.toString()}`;

  // the new page is shown
  useEffect(() => setBusy(false), [here]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onClick = (e: MouseEvent) => {
      const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
      if (!(a instanceof HTMLAnchorElement)) return;
      const link = { href: a.href, target: a.target, download: a.hasAttribute('download') };
      if (!opensAnotherPage(e, link, window.location.href)) return;
      setBusy(true);
      // never left on: a navigation that fails or is cancelled ends it after a while
      clearTimeout(timer);
      timer = setTimeout(() => setBusy(false), 15_000);
    };
    // in the capture phase, before the link itself takes the click over
    document.addEventListener('click', onClick, true);
    return () => {
      document.removeEventListener('click', onClick, true);
      clearTimeout(timer);
    };
  }, []);

  return <div className={`navprogress${busy ? ' on' : ''}`} aria-hidden="true" />;
}
