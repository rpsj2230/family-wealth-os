import { expect, test, type Page } from '@playwright/test';

const noOverflow = async (page: Page) => {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
};

test.describe('Statement passwords (public sample)', () => {
  test('one password per bank per person: the grid says which are saved and which are missing', async ({
    page,
  }) => {
    await page.goto('/demo/settings/statement-passwords');
    await expect(
      page.getByRole('heading', { name: 'Statement passwords', level: 1 }),
    ).toBeVisible();
    await expect(page.getByText('2 missing')).toBeVisible();
    const grid = page.getByRole('table');
    const jan = grid.getByRole('row', { name: /Sample Jan Bank/ });
    await expect(jan.getByRole('cell').nth(0)).toContainText('Saved 20 Oct 2026');
    await expect(jan.getByRole('cell').nth(1)).toContainText('Missing');
    await expect(
      grid
        .getByRole('row', { name: /Sample Equity Bank/ })
        .getByRole('cell')
        .nth(1),
    ).toContainText('No account');
    // passwords are never shown: the box is a password field and the page holds no saved password
    await expect(page.getByLabel(/The password this bank gives/)).toHaveAttribute(
      'type',
      'password',
    );
    await noOverflow(page);
  });

  test('Add on a missing cell picks that bank and person in the form', async ({ page }) => {
    await page.goto('/demo/settings/statement-passwords');
    await page.getByRole('link', { name: 'Add the Sample Jan Bank password for Beena' }).click();
    await expect(page).toHaveURL(/owner=.*&bank=/);
    await expect(page.getByRole('combobox', { name: 'Person', exact: true })).toHaveValue(
      '00000000-0000-0000-0000-00000000aa02',
    );
    await expect(page.getByRole('combobox', { name: 'Bank', exact: true })).toHaveValue(
      '00000000-0000-0000-0000-00000000bb01',
    );
    await noOverflow(page);
  });
});
