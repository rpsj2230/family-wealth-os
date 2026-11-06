import { expect, test } from '@playwright/test';

test.describe('users and the summary recipients (public samples)', () => {
  test('lists users with roles, admin controls and the add form', async ({ page }) => {
    await page.goto('/demo/users');
    await expect(page.getByRole('heading', { name: 'Users and admins' })).toBeVisible();
    const rows = page.getByTestId('user-row');
    await expect(rows).toHaveCount(3);
    await expect(rows.first()).toContainText('asha@example.com');
    await expect(rows.first()).toContainText('Admin');
    await expect(rows.first()).toContainText('You');
    await expect(rows.nth(2)).toContainText('has not signed in yet');
    // you cannot remove yourself; others can be removed
    await rows.first().getByText('Change').click();
    await expect(rows.first().getByRole('button', { name: 'Remove' })).toHaveCount(0);
    await rows.nth(1).getByText('Change').click();
    await expect(rows.nth(1).getByRole('button', { name: 'Remove' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Add a user' })).toBeVisible();
    await expect(page.getByLabel('E-mail address')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(
      false,
    );
  });

  test('the daily summary shows who it goes to, and extras can be added and removed', async ({
    page,
  }) => {
    await page.goto('/demo/settings?tab=notifications');
    const box = page.getByTestId('digest-recipients');
    await expect(box).toContainText('Goes to 3 addresses');
    await expect(box).toContainText('asha@example.com');
    await expect(box).toContainText('family@example.com');
    const add = box.getByLabel('Add an extra recipient');
    await add.fill('ravi@example.com');
    await box.getByRole('button', { name: 'Add' }).click();
    await expect(box.getByRole('alert')).toContainText('already gets the summary');
    await add.fill('grandma@example.com');
    await add.press('Enter');
    await expect(box).toContainText('Goes to 4 addresses');
    await expect(box).toContainText('Save e-mail settings');
    await box.getByRole('button', { name: 'Remove family@example.com' }).click();
    await expect(box).toContainText('Goes to 3 addresses');
    await expect(box.locator('input[name="extra"]')).toHaveValue('grandma@example.com');
    await expect(box.getByRole('link', { name: 'Users and admins' })).toHaveAttribute(
      'href',
      '/demo/users',
    );
  });

  test('easy to reach on a phone: first on More, and in the Settings list', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/demo/more');
    const first = page.locator('main section.menugroup').first();
    await expect(first.getByRole('heading', { name: 'Household' })).toBeVisible();
    const link = first.getByRole('link', { name: /Users and admins/ });
    // first group on the page: only the setup checklist (when items are open) sits above it
    expect((await link.boundingBox())!.y).toBeLessThan(1000);
    await page.goto('/demo/settings?tab=notifications');
    await page.getByTestId('nav-users').click();
    await expect(page).toHaveURL(/\/demo\/users$/);
    await expect(page.getByRole('heading', { name: 'Users and admins', level: 1 })).toBeVisible();
  });
});
