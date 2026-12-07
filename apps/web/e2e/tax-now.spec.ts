import { expect, test, type Page } from '@playwright/test';

const noSideways = async (page: Page) => {
  const extra = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(extra).toBeLessThanOrEqual(1);
};

test.describe('Tax so far (public sample)', () => {
  test('shows each person’s tax, where it comes from and what to do about it', async ({ page }) => {
    await page.goto('/demo/tax-now');
    await expect(page.getByRole('heading', { name: 'Tax', level: 1 })).toBeVisible();
    // the household first, then a card per adult; the child is taxed with a parent
    const everyone = page.getByTestId('tn-household');
    await expect(everyone).toContainText('Household');
    await expect(page.getByTestId('tn-minors')).toContainText(/is taxed with .+ until/);
    const people = page.getByTestId('tn-person');
    await expect(people).toHaveCount(2);
    const first = people.first();
    await expect(first.getByTestId('tn-tax')).toHaveText(/^₹[\d,]+$/);
    await expect(first.getByTestId('tn-net')).toHaveText(/^₹[\d,]+$/);
    // one row per source, with the tax of each
    for (const k of ['equity_stcg', 'equity_ltcg', 'fd_interest', 'savings_interest']) {
      const row = first.getByTestId(`tn-line-${k}`);
      await expect(row).toBeVisible();
      await expect(row).toContainText(/₹[\d,]+/);
    }
    await expect(first.getByTestId('tn-line-equity_stcg')).toContainText('20% flat');
    await expect(first.getByTestId('tn-line-fd_interest')).toContainText('slab rates');
    // the working and the sales behind the figures open on request
    await first.getByText('How the total is reached').click();
    await expect(first).toContainText(/cess/i);
    await first.getByText(/Every sale and account behind these figures/).click();
    await expect(first.locator('details[open] tbody tr').first()).toContainText(/₹[\d,]+/);
    // advice, the largest saving first
    await expect(first.getByRole('heading', { name: 'What you can do to pay less' })).toBeVisible();
    await expect(first.getByTestId('tn-advice-refund')).toContainText(/worth about ₹[\d,]+/);
    await expect(first.getByTestId('tn-advice-allowance').getByRole('link')).toHaveAttribute(
      'href',
      '/tax?tab=harvest',
    );
    await expect(first.getByTestId('tn-advice-minor')).toBeVisible();
    // the person's own details
    await first.getByText(/^Your details for/).click();
    await first.getByLabel(/Other income/).fill('250000');
    await first.getByRole('button', { name: /Save/ }).click();
    await expect(first.getByRole('status')).toContainText('nothing is saved');
  });

  test('the working paper downloads as Excel', async ({ page }) => {
    await page.goto('/demo/tax-now');
    const first = page.getByTestId('tn-person').first();
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      first.getByRole('button', { name: 'Download Excel' }).click(),
    ]);
    expect(file.suggestedFilename()).toMatch(/\.xlsx$/);
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`fits a phone, ${scheme}`, async ({ browser }) => {
      const ctx = await browser.newContext({
        viewport: { width: 390, height: 844 },
        colorScheme: scheme,
      });
      const page = await ctx.newPage();
      await page.goto('/demo/tax-now');
      await expect(page.getByTestId('tn-person').first()).toBeVisible();
      await page
        .getByText(/Every sale and account behind these figures/)
        .first()
        .click();
      await noSideways(page);
      await ctx.close();
    });
  }
});

test('the tax-return CSV needs a sign-in', async ({ request }) => {
  const res = await request.get('/tax/now/csv', { maxRedirects: 0 });
  expect([307, 308, 401]).toContain(res.status());
});
