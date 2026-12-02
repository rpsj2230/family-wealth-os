import { describe, expect, it } from 'vitest';
import { opensAnotherPage, type ClickLike, type LinkLike } from './nav-progress';

const here = 'https://wealth.example.com/settings?tab=rules';
const click = (over: Partial<ClickLike> = {}): ClickLike => ({
  button: 0,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  defaultPrevented: false,
  ...over,
});
const link = (href: string, over: Partial<LinkLike> = {}): LinkLike => ({
  href,
  target: '',
  download: false,
  ...over,
});

describe('opensAnotherPage', () => {
  it('shows the bar for a plain click to another page of the site', () => {
    expect(opensAnotherPage(click(), link('https://wealth.example.com/reports'), here)).toBe(true);
    expect(opensAnotherPage(click(), link('/reports'), here)).toBe(true);
    // the same page with another tab or filter is another view
    expect(opensAnotherPage(click(), link('/settings?tab=tax'), here)).toBe(true);
    expect(opensAnotherPage(click(), link('/settings?tab=connections#email'), here)).toBe(true);
    expect(opensAnotherPage(click(), link('/reports', { target: '_self' }), here)).toBe(true);
  });

  it('leaves alone a click that opens a new tab or window, or another button', () => {
    for (const k of ['metaKey', 'ctrlKey', 'shiftKey', 'altKey'] as const)
      expect(opensAnotherPage(click({ [k]: true }), link('/reports'), here)).toBe(false);
    expect(opensAnotherPage(click({ button: 1 }), link('/reports'), here)).toBe(false);
    expect(opensAnotherPage(click(), link('/reports', { target: '_blank' }), here)).toBe(false);
  });

  it('leaves alone a download, another site, a place on the same page and a cancelled click', () => {
    expect(opensAnotherPage(click(), link('/reports/export', { download: true }), here)).toBe(
      false,
    );
    expect(opensAnotherPage(click(), link('https://www.amfiindia.com/'), here)).toBe(false);
    expect(opensAnotherPage(click(), link('/settings?tab=rules#ai'), here)).toBe(false);
    expect(opensAnotherPage(click({ defaultPrevented: true }), link('/reports'), here)).toBe(false);
  });
});
