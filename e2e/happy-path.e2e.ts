import { expect, test } from '@playwright/test';

/**
 * E2E happy path (spec §3 slices 1, 4, 5):
 * manual receipt entry → appears in list with computed deadlines →
 * timeline view shows the deadlines → CSV export triggers a download.
 */
test('add a receipt manually, see it listed with deadlines, export CSV', async ({ page }) => {
  await page.goto('/');

  // Empty state is visible on first run.
  await expect(page.getByText('No receipts yet')).toBeVisible();

  // Go to the add form.
  await page.getByRole('button', { name: 'Add receipt', exact: true }).click();

  // Fill the manual form.
  await page.getByLabel('Store *').fill('Best Buy');
  await page.getByLabel('Purchase date *').fill('2026-11-01');
  await page.getByLabel('Total *').fill('429.99');
  await page.getByLabel('Currency').fill('USD');

  // Policy hint should appear for a known store.
  await expect(page.getByText(/Matched policy: Best Buy/)).toBeVisible();

  // Save.
  await page.getByRole('button', { name: 'Save receipt' }).click();

  // Back on the receipts view with the new receipt.
  await expect(page.getByText('Best Buy')).toBeVisible();
  // Best Buy: 15-day return → 2026-11-16; 12-month warranty → 2027-11-01.
  await expect(page.getByText('2026-11-16')).toBeVisible();
  await expect(page.getByText('2027-11-01')).toBeVisible();

  // Timeline view shows both deadlines.
  await page.getByRole('button', { name: 'Timeline' }).click();
  await expect(page.getByText('return window ends')).toBeVisible();
  await expect(page.getByText('warranty ends')).toBeVisible();

  // CSV export triggers a download.
  await page.getByRole('button', { name: 'Receipts' }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('receiptradar-export.csv');
});

test('unknown store falls back to the default policy', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Add receipt', exact: true }).click();
  await page.getByLabel('Store *').fill('Corner Shop');
  await page.getByLabel('Purchase date *').fill('2026-12-01');
  await page.getByLabel('Total *').fill('10');

  // Default-policy hint: 30-day return, 12-month warranty.
  await expect(page.getByText(/using default/)).toBeVisible();

  await page.getByRole('button', { name: 'Save receipt' }).click();
  await expect(page.getByText('Corner Shop')).toBeVisible();
  // 30 days from 2026-12-01 → 2026-12-31.
  await expect(page.getByText('2026-12-31')).toBeVisible();
});
