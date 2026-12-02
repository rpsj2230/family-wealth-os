'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';

/**
 * A thin moving bar along the top of the window from the moment a link to another page of the app is clicked until that page is
 * shown. Links do not fetch pages ahead of the click (components/Link.tsx), so a click waits for the server; the bar answers it at
 * once. Clicks that open a new tab or window, download a file, leave the site or stay on the same page are left alone.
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
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.defaultPrevented)
        return;
      const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
      if (!(a instanceof HTMLAnchorElement)) return;
      if ((a.target && a.target !== '_self') || a.hasAttribute('download')) return;
      const to = new URL(a.href, window.location.href);
      if (to.origin !== window.location.origin) return;
      if (to.pathname === window.location.pathname && to.search === window.location.search) return;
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
