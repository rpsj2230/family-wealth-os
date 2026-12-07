import { expect, test, type Page } from '@playwright/test';

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** The sample Settings with the guard at each level: ?guard=… (invented numbers). */
const LEVELS = [
  ['', 'Normal', '41%', false],
  ['alert', 'Getting high', '63%', false],
  ['slow', 'Slow mode', '72%', true],
  ['stop', 'Background work paused', '84%', true],
] as const;

test.describe('Server-time guard (public sample)', () => {
  test('the Settings card shows the level, the share used and when it starts again', async ({
    page,
  }) => {
    for (const [key, pill, pct, banner] of LEVELS) {
      await page.goto(`/demo/settings?tab=connections${key ? `&guard=${key}` : ''}`);
      const card = page.locator('#server-time');
      await expect(card.getByRole('heading', { name: 'Server time', level: 3 })).toBeVisible();
      await expect(card.getByTestId('server-time-pill')).toHaveText(pill);
      await expect(card.getByTestId('server-time-pct')).toHaveText(pct);
      await expect(card.getByTestId('server-time-line')).toContainText('31 Dec 2026, 07:30 UTC');
      await expect(card.getByRole('meter', { name: 'Server time used this month' })).toBeVisible();
      // the sample cannot change the numbers
      await expect(card.getByText('Change the numbers')).toHaveCount(0);
      await expect(page.getByTestId('guard-banner')).toHaveCount(banner ? 1 : 0);
      expect(await overflow(page), `${key || 'normal'} overflows`).toBeLessThanOrEqual(0);
    }
  });

  test('the card says honestly what each level does', async ({ page }) => {
    await page.goto('/demo/settings?tab=connections&guard=slow');
    const card = page.locator('#server-time');
    await card.getByText('What each level does, and its limits').click();
    await expect(card.getByText('no pages that refresh by themselves')).toBeVisible();
    await expect(card.getByText('unlikely, not impossible')).toBeVisible();
    await expect(card.getByText('nothing is held back')).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });

  test('while background work is paused, every page says so and Home lists it first', async ({
    page,
  }) => {
    await page.goto('/demo/dashboard?guard=stop');
    const banner = page.getByTestId('guard-banner');
    await expect(banner).toContainText('background work is paused until 31 Dec 2026, 07:30 UTC');
    await expect(banner).toContainText('Pages, sign-in and buttons work as usual');
    const first = page.locator('ul.hm-needs > li').first();
    await expect(first).toContainText('Server time is at 84%');
    await expect(first).toHaveClass(/bad/);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    // the banner leads to the numbers
    await banner.getByRole('link', { name: 'See the numbers' }).click();
    await expect(page).toHaveURL(/\/demo\/settings\?tab=connections&guard=stop/);
    await expect(page.getByTestId('server-time-pill')).toHaveText('Background work paused');
  });

  test('at the alert level Home has the line and there is no banner', async ({ page }) => {
    await page.goto('/demo/dashboard?guard=alert');
    await expect(page.getByTestId('guard-banner')).toHaveCount(0);
    await expect(page.locator('ul.hm-needs > li').first()).toContainText('Server time is at 63%');
    await page.goto('/demo/dashboard');
    await expect(page.locator('ul.hm-needs')).not.toContainText('Server time');
  });
});
