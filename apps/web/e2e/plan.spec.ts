import { expect, test, type Page } from '@playwright/test';

const noSideScroll = async (page: Page) => {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
};

test.describe('Rates board (public sample)', () => {
  test('lists each bank with its best rates, the savings steps, where the rates came from and when', async ({
    page,
  }) => {
    await page.goto('/demo/rates');
    await expect(page.getByRole('heading', { name: 'Rates (sample)', level: 1 })).toBeVisible();
    const cards = page.locator('article.rt-card');
    expect(await cards.count()).toBeGreaterThanOrEqual(4);
    const jan = page.locator('article.rt-card', { hasText: 'Sample Jan Bank' });
    await expect(jan.getByText('Savings, best')).toBeVisible();
    await expect(jan.getByText('NRE deposit, best')).toBeVisible();
    await expect(jan.getByRole('img', { name: /Savings rate by balance/ })).toBeVisible();
    await expect(jan.getByText('Where from')).toBeVisible();
    await expect(jan.getByText('Read from rates.sample-jan.invalid')).toBeVisible();
    await expect(jan.getByText('Edited by you')).toBeVisible();
    await expect(jan.getByText(/Last move: NRE deposit, 3 yr, down 0.50 pts/)).toBeVisible();
    await noSideScroll(page);
  });

  test('says when the last sync could not read a bank page, why, and what to do', async ({
    page,
  }) => {
    await page.goto('/demo/rates?view=all');
    const yes = page.locator('article.rt-card', { hasText: 'Sample Yes Bank' });
    await expect(yes.getByText(/refused the automatic read/)).toBeVisible();
    await expect(yes.getByText(/select all, copy, and paste it into/)).toBeVisible();
  });

  test('sorting and filtering are links, so the choice is in the address', async ({ page }) => {
    await page.goto('/demo/rates');
    const held = await page.locator('article.rt-card').count();
    await page.getByRole('link', { name: 'Highest savings' }).click();
    await expect(page).toHaveURL(/sort=saving/);
    // the highest savings rate among the banks used is Jan's 7%
    await expect(page.locator('article.rt-card h2').first()).toContainText('Sample Jan Bank');
    await page.getByRole('link', { name: 'Bank name' }).click();
    await expect(page).toHaveURL(/sort=name/);
    const names = await page.locator('article.rt-card h2').allTextContents();
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    await page.getByRole('link', { name: 'All banks on file' }).click();
    await expect(page).toHaveURL(/view=all/);
    expect(await page.locator('article.rt-card').count()).toBeGreaterThan(held);
    await page.getByRole('link', { name: 'Oldest check first' }).click();
    // Esaf's rates were last checked in August: the oldest
    await expect(page.locator('article.rt-card h2').first()).toContainText('Sample Esaf Bank');
    await noSideScroll(page);
  });

  test('each card opens its own bank page', async ({ page }) => {
    await page.goto('/demo/rates');
    await page.getByRole('link', { name: 'Sample Jan Bank' }).first().click();
    await expect(page).toHaveURL(/\/demo\/rates\/sample-jan-bank/);
    await expect(page.getByRole('heading', { name: 'Sample Jan Bank', level: 1 })).toBeVisible();
  });
});

test.describe('One bank’s rates (public sample)', () => {
  test('rows can be edited; a figure the bank page gave asks why you are changing it', async ({
    page,
  }) => {
    await page.goto('/demo/rates/sample-jan-bank');
    await expect(page.getByRole('heading', { name: 'Savings, by balance' })).toBeVisible();
    const fromPage = page.locator('ul.rt-rows > li', { hasText: 'NRE deposit, 2 yr' }).first();
    const save = fromPage.getByRole('button', { name: 'Save' });
    await expect(save).toBeDisabled();
    await fromPage.getByLabel(/Rate in percent/).fill('7.5');
    await expect(save).toBeEnabled();
    await expect(fromPage.getByText(/Why is the page.s figure wrong/)).toBeVisible();
    await expect(
      fromPage.getByRole('option', { name: 'It was the senior-citizen rate' }),
    ).toBeAttached();
    // a figure you typed yourself does not ask
    const mine = page.locator('ul.rt-rows > li', { hasText: 'NRE deposit, 3 yr' }).first();
    await mine.getByLabel(/Rate in percent/).fill('7.7');
    await expect(mine.getByText(/Why is the page.s figure wrong/)).toHaveCount(0);
    await noSideScroll(page);
  });

  test('shows what the page says when it differs, and the correction made earlier', async ({
    page,
  }) => {
    await page.goto('/demo/rates/sample-jan-bank');
    await expect(
      page.getByRole('heading', { name: 'The bank page says something different' }),
    ).toBeVisible();
    await expect(page.getByText(/You corrected this from 8.1%/)).toBeVisible();
  });

  test('tabs: history chart with the full change log, and how the refresh reads the page', async ({
    page,
  }) => {
    await page.goto('/demo/rates/sample-jan-bank');
    await page.getByRole('link', { name: /History and log/ }).click();
    await expect(page).toHaveURL(/tab=history/);
    await expect(page.getByRole('heading', { name: 'Best rates over time' })).toBeVisible();
    await expect(page.getByRole('img', { name: /Best rates over time/ })).toBeVisible();
    const log = page.getByRole('table');
    await expect(log).toContainText('Corrected by you');
    await expect(log).toContainText('It was the senior-citizen rate');
    await expect(log).toContainText('Monthly refresh');
    await noSideScroll(page);

    await page.getByRole('link', { name: /How it is read/ }).click();
    await expect(page).toHaveURL(/tab=reading/);
    await expect(page.getByText('Read, but some rates differ from the bank page.')).toBeVisible();
    await expect(page.getByRole('heading', { name: /What the refresh has learned/ })).toBeVisible();
    await expect(page.getByText(/read the regular \(non-senior\) column/)).toBeVisible();
    await expect(page.getByText('Ignore the table headed Special Deposits.')).toBeVisible();
    await noSideScroll(page);
  });

  test('an unknown bank is a not-found page', async ({ request }) => {
    expect((await request.get('/demo/rates/no-such-bank')).status()).toBe(404);
  });
});

test.describe('New money (public sample)', () => {
  test('gives five reasoned options and one recommendation, with no dropdowns to fill in', async ({
    page,
  }) => {
    await page.goto('/demo/new-money?amount=2500000');
    await expect(page.getByRole('heading', { name: 'New money', level: 1 })).toBeVisible();
    await expect(page.locator('form.nmo-form select')).toHaveCount(0);
    await expect(page.getByText(/Recommended for/)).toBeVisible();
    await expect(page.locator('.nmo-pick li').first()).toBeVisible();
    await expect(page.locator('details.nmo-card')).toHaveCount(5);
    for (const t of ['Highest return', 'Balanced', 'Ladder', 'Safest spread', 'Stay flexible'])
      await expect(page.locator('details.nmo-card', { hasText: t }).first()).toBeVisible();
    // exactly one is marked recommended and it is open, with its lines and its checks
    await expect(page.locator('details.nmo-card.rec')).toHaveCount(1);
    const rec = page.locator('details.nmo-card.rec');
    await expect(rec).toHaveAttribute('open', '');
    await expect(rec.locator('.nmo-line').first()).toContainText('Sample');
    await expect(rec.getByText('Inside the deposit-insurance limit at every bank')).toBeVisible();
    await expect(rec.getByText('More than plain savings')).toBeVisible();
    await noSideScroll(page);
  });

  test('another option opens to show its own lines and reasons', async ({ page }) => {
    await page.goto('/demo/new-money?amount=2500000');
    const ladder = page.locator('details.nmo-card', { hasText: 'Ladder' }).first();
    await ladder.locator('summary').click();
    await expect(ladder.locator('.nmo-line').first()).toBeVisible();
    await expect(ladder.locator('.nmo-why li').first()).toBeVisible();
    await noSideScroll(page);
  });

  test('NRO and the other person are links under the amount', async ({ page }) => {
    await page.goto('/demo/new-money?amount=2500000');
    await page.getByRole('link', { name: 'NRO', exact: true }).click();
    await expect(page).toHaveURL(/kind=NRO/);
    await expect(page.getByText('after tax').first()).toBeVisible();
    await noSideScroll(page);
  });

  test('reads an amount typed in words and keeps it when you change tab', async ({ page }) => {
    await page.goto('/demo/new-money');
    await page.getByLabel(/How much/).fill('25 lakh');
    await page.getByRole('button', { name: 'Show the best ways' }).click();
    await expect(page.getByText(/Recommended for/)).toBeVisible();
    await page.getByRole('link', { name: /Earning more elsewhere/ }).click();
    await expect(page).toHaveURL(/tab=better/);
    await expect(page).toHaveURL(/amount=25(\+|%20)lakh/);
    await expect(
      page.getByRole('heading', { name: 'Your money against the market' }),
    ).toBeVisible();
    await page.getByRole('link', { name: 'Insurance room' }).click();
    await expect(page.getByRole('heading', { name: 'Who holds what today' })).toBeVisible();
    await noSideScroll(page);
  });
});

test.describe('Goals (public sample)', () => {
  test('each goal shows its target, collected, left, achieved share and whether this pace hits it', async ({
    page,
  }) => {
    await page.goto('/demo/goals');
    await expect(page.getByRole('heading', { name: 'Goals (sample)', level: 1 })).toBeVisible();
    const all = page.getByRole('region', { name: 'All goals together' });
    for (const k of ['All goals', 'Collected', 'Left to collect', 'At this pace'])
      await expect(all.getByText(k, { exact: true })).toBeVisible();
    // the pace tile is graded like the cards, never a flat hit/miss count
    const outlook = page.getByTestId('goal-outlook-kpi');
    await expect(outlook).toContainText(/on track|likely|close call/);
    await expect(outlook).not.toContainText(/\d+ miss/);
    const table = page.getByRole('table').first();
    await expect(table.getByRole('row', { name: /Sample overseas education/ })).toContainText(
      /Close call|Likely short/,
    );
    await expect(table.getByRole('row', { name: /Sample wedding/ })).toContainText(
      /On track|Likely/,
    );

    const edu = page.locator('article.gl-card', { hasText: 'Sample overseas education' });
    for (const k of ['Goal', 'Collected', 'Left', 'Achieved'])
      await expect(edu.getByText(k, { exact: true })).toBeVisible();
    await expect(edu.getByRole('img', { name: /of the goal collected/ })).toBeVisible();
    await expect(edu.getByText(/Falls short by/)).toBeVisible();
    // a graded verdict from the chance, never a flat "Will miss"
    await expect(edu.getByText('Will miss')).toHaveCount(0);
    await expect(edu.getByTestId('goal-verdict').first()).toHaveText(/Close call|Likely short/);
    await expect(edu.getByTestId('goal-chance')).toContainText(
      /\d+% chance of the full amount on time · (Very unlikely|Unlikely|Even odds|Likely|Very likely) · \d+% of at least 90% of it/,
    );
    // the returns on one scale: expected, the funds' own so far, needed
    const rets = edu.getByTestId('goal-returns');
    await expect(
      rets.getByRole('img', { name: /Expected [\d.]+% a year, likely between/ }),
    ).toBeVisible();
    await expect(rets).toContainText('Expected');
    await expect(rets).toContainText(/Your funds\s*13\.4%/);
    await expect(rets).toContainText(/1 yr 2 mos, early days/);
    await expect(rets).toContainText(/Needed\s*[\d.]+%/);
    // the ways to hit it, as tiles
    await expect(edu.getByText('To hit it on time, any one of')).toBeVisible();
    const fix = edu.getByTestId('goal-fix');
    await expect(fix).toContainText('more SIP each month');
    await expect(fix).toContainText('raise the SIP by this every year');
    await expect(fix).toContainText('set aside once, today');
    await expect(fix).toContainText(/return a year \(expected [\d.]+%\)/);
    // how the expected return is built: the fund's record, the own return and the market rate, with weights
    await edu.getByText(/How the expected [\d.]+% is worked out/).click();
    const basis = edu.getByTestId('goal-basis');
    await expect(basis).toContainText(/\d+% the funds’ own track record, 14\.2% a year over 5 yrs/);
    await expect(basis).toContainText(/\d+% your own return so far, 13\.4%/);
    await expect(basis).toContainText(/\d+% the long-run market rate, 10\.0%/);
    // each fund with its record, the own return and the expected return it is projected at; no ceiling by default
    const rates = edu.getByTestId('goal-fund-rates');
    const row = rates.getByRole('row', { name: /Sample Flexi Cap Fund/ });
    await expect(row).toContainText('14.2%');
    await expect(row).toContainText('13.4%');
    await expect(row).toContainText(/\d+\.\d%/);
    await expect(basis).toContainText('There is no ceiling');
    // the what-if table opens on a click and runs from the cautious return to the hopeful one
    await edu.getByText(/What-if: the value by/).click();
    const scen = edu.getByTestId('goal-scenarios');
    await expect(scen).toBeVisible();
    for (const k of [/Cautious/, /^Expected$/, /Hopeful/, /Your funds so far/, /Needed to hit/])
      await expect(scen.getByText(k)).toBeVisible();
    await expect(scen.getByRole('row', { name: /Needed to hit/ })).toContainText('Hits');
    await expect(scen.getByRole('row', { name: /Expected/ })).toContainText('Short');
    // the money year by year against the cost, with its table view
    const chart = edu.getByTestId('goal-chart');
    await expect(chart.getByRole('img').first()).toBeVisible();
    await expect(chart).toContainText('Your money (likely)');
    await expect(chart).toContainText('Cost then');
    // the plan notes: no tax taken off by default (Settings), and the move into safer funds
    const notes = edu.getByTestId('goal-plan-notes');
    await expect(notes).not.toContainText(/of tax and exit load comes off on the date/);
    await expect(notes).toContainText(
      /the money moves step by step into safer funds, down to 20% in growth funds/,
    );
    await expect(edu.getByText(/needed · \d+%/).first()).toBeVisible();
    await expect(edu.getByText(/needed · \d+% · after tax/)).toHaveCount(0);
    // a small-cap fund for school fees a few years away is flagged
    const school = page.locator('article.gl-card', { hasText: 'Sample school fees' });
    await expect(school.getByTestId('goal-fit')).toContainText(
      /Sample Small Cap Fund \(Small cap\) swings sharply/,
    );
    // batch 2: the trend since last month, the money ideas, the progress chart and the what-if sliders
    await expect(edu.getByTestId('goal-trend')).toContainText(/▲ \d+ pts? since/);
    await expect(edu.getByTestId('goal-ideas')).toContainText(
      /Sample Jan Bank FD-5521, maturing 12 Jan 2027: ₹5\.20 L put towards it lifts its chance from \d+% to \d+%/,
    );
    await edu.getByText(/Progress month by month \(3 months\)/).click();
    await expect(edu.getByTestId('goal-history').getByRole('img').first()).toBeVisible();
    await expect(edu.getByTestId('goal-history')).toContainText('Chance of hitting it');
    await edu.getByText(/Try changes: SIP, yearly raise/).click();
    const wi = edu.getByTestId('goal-whatif');
    const result = wi.getByTestId('goal-whatif-result');
    await expect(result).toContainText('✕ Falls short');
    await wi.getByLabel(/SIP a month/).fill('36000');
    await wi.getByLabel(/Raise the SIP each year by/).fill('15');
    await expect(result).toContainText(/✓ Hits the goal|Chance \d+% \(now \d+%\)/);
    await expect(result).toContainText(/\(now \d+%\)/);
    await wi.getByRole('button', { name: 'Reset' }).click();
    await expect(result).toContainText('✕ Falls short');
    // batch 3: simulated on the funds' real returns, paid over four years, the SIP budget split
    await expect(edu.getByTestId('goal-basis')).toContainText(
      /The chance and the likely range come from 1,000 paths simulated month by month on these funds’ real returns over the last 60 months/,
    );
    await expect(edu.getByTestId('goal-plan-notes')).toContainText(
      /Paid over 4 years from Aug 2036/,
    );
    const budget = page.getByTestId('goal-budget');
    await budget.getByText(/Split a monthly SIP budget across the goals/).click();
    const bt = budget.getByTestId('goal-budget-table');
    await expect(bt.getByRole('row', { name: /Sample overseas education/ })).toBeVisible();
    await expect(budget).toContainText(/Putting every goal on track takes ₹[\d,]+ a month/);
    await expect(
      bt.getByRole('combobox', { name: 'Priority of Sample overseas education' }),
    ).toHaveValue('essential');
    await expect(page.getByTestId('goal-sip-check')).toContainText(
      /You invest ₹87,000 a month in SIPs; ₹73,000 of it is tagged to goals/,
    );
    await expect(page.getByTestId('goal-sip-check')).toContainText('Sample Mid Cap Fund');
    await expect(edu.getByText(/late\.|not reached within/)).toBeVisible();
    // where the money sits is folded away, with the count and total on its heading; a click opens the list
    const where = edu.getByTestId('goal-where');
    await expect(where.locator('summary')).toContainText('2 holdings · ₹25,00,000');
    await expect(where.getByRole('link', { name: 'Sample Flexi Cap Fund' })).toBeHidden();
    await where.locator('summary').click();
    await expect(where.getByRole('link', { name: 'Sample Flexi Cap Fund' })).toBeVisible();
    await expect(where).toContainText('60% of it');
    await expect(page.locator('article.gl-card', { hasText: 'Sample wedding' })).toContainText(
      'Hits the goal',
    );
    await expect(page.locator('article.gl-card', { hasText: 'Sample new flat' })).toContainText(
      'Set a target and a date',
    );
    await noSideScroll(page);
  });

  test('the second tab lists money no goal has claimed yet', async ({ page }) => {
    await page.goto('/demo/goals');
    await page.getByRole('link', { name: /Money not set aside/ }).click();
    await expect(page).toHaveURL(/tab=free/);
    await expect(
      page.getByRole('heading', { name: 'Money not set aside for any goal' }),
    ).toBeVisible();
    await expect(page.getByText('Sample Equity Bank savings')).toBeVisible();
    await noSideScroll(page);
  });
});

test.describe('Tasks (public sample)', () => {
  test('open tasks are grouped by when they are due and say what they concern', async ({
    page,
  }) => {
    await page.goto('/demo/tasks');
    await expect(page.getByRole('heading', { name: 'Tasks (sample)', level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Overdue/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: /Due in the next 7 days/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Later/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: /^No date/ })).toBeVisible();
    await expect(page.getByText('6 days overdue')).toBeVisible();
    await expect(page.getByText('I need money', { exact: true })).toBeVisible();
    await expect(page.getByText('Tax harvest', { exact: true })).toBeVisible();
    await noSideScroll(page);
  });

  test('finished and dropped tasks are on their own tab', async ({ page }) => {
    await page.goto('/demo/tasks');
    await page.getByRole('link', { name: /Done or dropped/ }).click();
    await expect(page).toHaveURL(/tab=done/);
    await expect(page.getByText('Update KYC at Sample AU Bank')).toBeVisible();
    await expect(page.getByText('Dropped', { exact: true })).toBeVisible();
    await noSideScroll(page);
  });
});

test.describe('Can I retire now? tabs (public sample)', () => {
  test('the verdict stays on top and the tabs hold the inputs and the comparisons', async ({
    page,
  }) => {
    await page.goto('/demo/retire');
    await expect(page.getByRole('heading', { name: 'About you' })).toBeVisible();
    await expect(page.getByText('Retire at age')).toBeVisible();
    // ages read as years, not as percentages
    await expect(page.getByText(/Projected corpus at 55 /)).toBeVisible();
    await page.getByRole('link', { name: 'Compare' }).click();
    await expect(page).toHaveURL(/tab=compare/);
    await expect(page.getByRole('heading', { name: 'Compare retirement ages' })).toBeVisible();
    await expect(page.locator('.statusline')).toBeVisible();
    await noSideScroll(page);
  });
});
