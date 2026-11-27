import { expect, test } from '@playwright/test';

test('Home: the "need you" pill jumps to the list of what needs you', async ({ page }) => {
  await page.goto('/demo/dashboard');
  const pill = page.locator('.pagehead2 a.pill-link');
  await expect(pill).toHaveText(/needs? you/);
  await expect(pill).toHaveAttribute('href', '#hm-needs');
  await pill.click();
  await expect(page).toHaveURL(/#hm-needs$/);
  await expect(page.getByRole('heading', { name: 'Needs you' })).toBeInViewport();
});
