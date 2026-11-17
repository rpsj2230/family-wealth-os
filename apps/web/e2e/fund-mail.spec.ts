import { expect, test } from '@playwright/test';

test('Monthly update has a Mutual funds tab with statements in plain words, and funds are not under Property', async ({
  page,
}) => {
  await page.goto('/demo/monthly');
  const tabs = page.getByRole('navigation').filter({ hasText: 'Banks and deposits' }).first();
  await expect(page.getByRole('link', { name: 'Mutual funds' }).first()).toBeVisible();
  await expect(tabs).toBeVisible();

  await page.goto('/demo/monthly?tab=funds');
  await expect(page.getByTestId('fm-check')).toBeVisible();
  const recent = page.getByTestId('fm-recent');
  await expect(recent).toHaveCount(2);
  await expect(recent.first()).toContainText('1 new fund, 3 new transactions in 2 funds');
  await recent.first().locator('summary').click();
  await expect(recent.first()).toContainText(
    'Sample Small Cap Fund (Asha) is new to the app: first bought on 6 Oct 2026',
  );
  await expect(recent.nth(1)).toContainText('1 sold');

  await page.goto('/demo/monthly?tab=other');
  await expect(page.getByText('Mutual funds (normally updated by their price)')).toHaveCount(0);
});

test('the signed-in Mutual funds tab is behind the sign-in', async ({ page }) => {
  await page.goto('/monthly?tab=funds');
  await expect(page).toHaveURL(/\/login/);
});
