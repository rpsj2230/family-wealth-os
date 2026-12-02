import NextLink from 'next/link';
import type { ComponentProps } from 'react';

/**
 * The app's link: next/link without automatic prefetching. Next.js otherwise fetches, in the background, every link that comes into
 * view. Every page here is personal and made on the server, so each of those fetches is a call to the site that runs the app's
 * layout (the sign-in check and the menu's counts): a page with a menu and a list asked for dozens, and again half a minute later,
 * for pages that were mostly never opened. That was most of the site's server work. Now a click costs one call, and the bar at the
 * top of the page (NavProgress) answers the click at once. Pass `prefetch` to opt one link back in. Use this, not next/link
 * (eslint.config.mjs says so).
 */
export default function Link({ prefetch = false, ...props }: ComponentProps<typeof NextLink>) {
  return <NextLink prefetch={prefetch} {...props} />;
}
