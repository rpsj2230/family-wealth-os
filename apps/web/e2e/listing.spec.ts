import { expect, test } from '@playwright/test';

test.describe('search, sort, filter and export on a listing (public sample)', () => {
  test('search narrows the banks and rows, and clearing restores them', async ({ page }) => {
    await page.goto('/demo/accounts?tab=banks');
    const rows = page.locator('tr.xlrow:visible');
    const before = await rows.count();
    expect(before).toBeGreaterThan(3);
    await page.getByLabel('Search this list').fill('Esaf');
    await expect.poll(async () => rows.count()).toBeLessThan(before);
    expect(await rows.count()).toBeGreaterThan(0);
    for (const t of await page.locator('section.xlbank:visible h2').allTextContents())
      expect(t).toContain('Esaf');
    await page.getByRole('button', { name: 'Clear' }).click();
    await expect.poll(async () => rows.count()).toBe(before);
  });

  test('sorting by a column heading orders the rows and flips on a second click', async ({
    page,
  }, info) => {
    test.skip(
      info.project.name === 'phone',
      'the column headings are not shown on a phone; the Sort by list is used there',
    );
    await page.goto('/demo/accounts?tab=banks');
    const bank = page.locator('section.xlbank').first();
    const amounts = async () =>
      (await bank.locator('tbody').first().locator('tr.xlrow td.cur').allTextContents()).map((t) =>
        Number(t.replace(/[^\d]/g, '')),
      );
    const heading = bank.locator('thead th', { hasText: 'Current value' });
    await heading.click();
    await expect(heading).toHaveAttribute('aria-sort', 'ascending');
    await expect
      .poll(async () => {
        const v = await amounts();
        return v.length > 1 && v.every((n, i) => i === 0 || v[i - 1]! <= n);
      })
      .toBe(true);
    await heading.click();
    await expect(heading).toHaveAttribute('aria-sort', 'descending');
    await expect
      .poll(async () => {
        const v = await amounts();
        return v.every((n, i) => i === 0 || v[i - 1]! >= n);
      })
      .toBe(true);
  });

  test('the Sort by list works too, and column filters narrow by number', async ({ page }) => {
    await page.goto('/demo/accounts?tab=banks');
    await page.getByLabel('Sort by').selectOption({ label: 'Current value' });
    await expect(page.getByRole('button', { name: /Sorted ascending/ })).toBeVisible();
    await page.getByRole('button', { name: /^Filters/ }).click();
    await page.getByText('Filter any column by text').click();
    await page.getByLabel('Filter Current value').fill('>1000000');
    const rows = page.locator('tr.xlrow:visible');
    await expect.poll(async () => rows.count()).toBeGreaterThan(0);
    for (const t of await rows.locator('td.cur').allTextContents())
      expect(Number(t.replace(/[^\d]/g, ''))).toBeGreaterThan(1_000_000);
  });

  test('export downloads the visible rows as CSV', async ({ page }) => {
    await page.goto('/demo/accounts?tab=banks');
    await page.getByLabel('Search this list').fill('Esaf');
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export CSV' }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^accounts-\d{4}-\d{2}-\d{2}\.csv$/);
    const text = await (
      await import('node:fs/promises')
    ).readFile((await download.path())!, 'utf8');
    expect(text).toContain('Account');
    expect(text).toContain('Esaf');
    expect(text).not.toContain('Sample Jan Bank');
  });

  test('nothing scrolls sideways with the tools open', async ({ page }) => {
    await page.goto('/demo/accounts?tab=banks');
    await page.getByRole('button', { name: /^Filters/ }).click();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('Accounts filters: tick a type, NRE/NRO and a bank; pick maturity, start and rate ranges', async ({
    page,
  }) => {
    await page.goto('/demo/accounts?tab=banks');
    const rows = page.locator('tr.xlrow:visible');
    const before = await rows.count();
    await page.getByRole('button', { name: /^Filters/ }).click();
    const filters = page.getByRole('group', { name: 'Filters' });
    // the old text boxes are folded away
    await expect(page.getByLabel('Filter Current value')).toBeHidden();
    // a type
    await filters.getByRole('button', { name: /^Fixed deposit/ }).click();
    await expect(filters.getByRole('button', { name: /^Fixed deposit/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect.poll(async () => rows.count()).toBeLessThan(before);
    for (const t of await rows.evaluateAll((rs) => rs.map((r) => (r as HTMLElement).dataset.fType)))
      expect(t).toBe('Fixed deposit');
    // NRE only
    await filters.getByRole('button', { name: /^NRE\b/ }).click();
    for (const v of await rows.evaluateAll((rs) => rs.map((r) => (r as HTMLElement).dataset.fNr)))
      expect(v).toBe('NRE');
    // the chosen filters are listed under the toolbar, each with a way to remove it
    await expect(
      page.getByRole('button', { name: 'Remove the filter Type: Fixed deposit' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Remove the filter NRE / NRO: NRE' }).click();
    // rate from 7%
    await page.getByLabel('Rate from').fill('7');
    await expect.poll(async () => rows.count()).toBeGreaterThan(0);
    for (const v of await rows.evaluateAll((rs) => rs.map((r) => (r as HTMLElement).dataset.fRate)))
      expect(Number(v)).toBeGreaterThanOrEqual(7);
    await page.getByLabel('Rate from').fill('');
    // maturity in the next 12 months: every row shown matures inside it
    await filters.getByRole('button', { name: 'Next 12 months' }).click();
    const today = new Date().toISOString().slice(0, 10);
    const until = new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);
    for (const v of await rows.evaluateAll((rs) =>
      rs.map((r) => (r as HTMLElement).dataset.fMaturity),
    )) {
      expect(v! >= today && v! <= until).toBe(true);
    }
    // a start range typed by hand
    await page.getByLabel('Start from').fill('2020-01-01');
    for (const v of await rows.evaluateAll((rs) =>
      rs.map((r) => (r as HTMLElement).dataset.fStart),
    ))
      expect(v! >= '2020-01-01').toBe(true);
    // Clear puts everything back
    await page.getByRole('button', { name: 'Clear' }).click();
    await expect.poll(async () => rows.count()).toBe(before);
  });
});
