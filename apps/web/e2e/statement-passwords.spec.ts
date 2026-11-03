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
    await expect(page.getByLabel(/The password of this person/)).toHaveAttribute(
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
    await expect(
      page.getByRole('combobox', { name: 'Bank or statement', exact: true }),
    ).toHaveValue('00000000-0000-0000-0000-00000000bb01');
    await noOverflow(page);
  });

  test('fund statements (CAS) have their own row: the PAN opens them, other passwords can be added', async ({
    page,
  }) => {
    await page.goto('/demo/settings/statement-passwords');
    const row = page.getByRole('row', { name: /Fund statements \(CAS\)/ });
    await expect(row.getByRole('cell').nth(0)).toContainText('PAN saved');
    await expect(row.getByRole('cell').nth(1)).toContainText('PAN not saved · 1 other');
    await row.getByRole('link', { name: 'Add a fund statement password for Anil' }).click();
    await expect(page.getByRole('combobox', { name: 'Bank or statement' })).toHaveValue('fund');
  });

  test('every statement that came by e-mail is listed; one not read says why and what to do', async ({
    page,
  }) => {
    await page.goto('/demo/settings/statement-passwords');
    await expect(page.getByText('2 statements not read')).toBeVisible();
    const report = page.locator('#report');
    await expect(report.getByText('Password missing')).toBeVisible();
    await expect(report.getByText('Format not known yet')).toBeVisible();
    await expect(report.getByText(/tried again on every run/).first()).toBeVisible();
    await report.getByText('Read (2)').click();
    await expect(report.getByText('Fund statement · Anil')).toBeVisible();
    await noOverflow(page);
  });

  test('statement formats: each bank shows what reads it; a format is tested on a sample before saving', async ({
    page,
  }) => {
    await page.goto('/demo/settings/statement-passwords');
    const section = page.locator('#formats');
    await expect(section.getByRole('heading', { name: 'Statement formats by bank' })).toBeVisible();
    const table = section.getByRole('table');
    await expect(table.getByRole('row', { name: /Sample Jan Bank/ })).toContainText(
      'Sample Jan Bank savings',
    );
    await expect(table.getByRole('row', { name: /Sample Equity Bank/ })).toContainText(
      'Standard rules',
    );
    // the formats the app comes with are listed by bank, each marked built in
    await expect(table.getByRole('row', { name: /^Yes Bank/ })).toContainText('(built in)');
    await expect(table.getByRole('row', { name: /^Equitas/ })).toContainText('(built in)');
    await section.getByText('Yes Bank: Yes Bank e-statement (savings)').click();
    const yes = section.getByRole('form', { name: 'Format Yes Bank e-statement (savings)' });
    await expect(yes.getByRole('button', { name: 'Save as my copy' })).toBeVisible();
    await expect(yes.getByLabel(/A long narration/)).toHaveValue('around');
    await section.getByText('Sample Jan Bank: Sample Jan Bank savings').click();
    await expect(section.getByLabel(/Phrases the statement always prints/).first()).toHaveValue(
      'Sample Jan Bank',
    );
    await noOverflow(page);
  });

  test('a statement not read offers to make a format from its layout, with every digit masked', async ({
    page,
  }) => {
    await page.goto('/demo/settings/statement-passwords');
    await page
      .locator('#report')
      .getByRole('link', { name: 'Make a format from its layout' })
      .click();
    await expect(page).toHaveURL(/layout=/);
    const editor = page.getByRole('form', { name: 'Format new' });
    await expect(editor.getByLabel('Bank', { exact: true })).toHaveValue('Sample Equity Bank');
    const sample = await editor.getByLabel(/Sample: the statement/).inputValue();
    expect(sample).toContain('99/99/9999');
    expect(sample).not.toMatch(/[0-8]/);
    await noOverflow(page);
  });
});
