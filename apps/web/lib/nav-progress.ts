/** The parts of a click that say whether it is a plain one, in this tab. */
export interface ClickLike {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
}

/** The parts of a link that say where it goes and how. */
export interface LinkLike {
  /** the link's full address (an anchor's `href` property) */
  href: string;
  target: string;
  download: boolean;
}

/**
 * Whether a click on a link opens another page of this site in this tab: only then does the bar along the top of the window show
 * (components/NavProgress.tsx). A click that opens a new tab or window, downloads a file, leaves the site, or stays on the same page
 * (a link to a place on it) is left alone.
 */
export function opensAnotherPage(click: ClickLike, link: LinkLike, here: string): boolean {
  if (click.button !== 0 || click.defaultPrevented) return false;
  if (click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return false;
  if ((link.target && link.target !== '_self') || link.download) return false;
  let to: URL;
  let now: URL;
  try {
    now = new URL(here);
    to = new URL(link.href, now);
  } catch {
    return false;
  }
  if (to.origin !== now.origin) return false;
  return to.pathname !== now.pathname || to.search !== now.search;
}
