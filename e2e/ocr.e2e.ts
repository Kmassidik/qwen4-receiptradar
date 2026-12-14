import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * OCR E2E (spec §3 slice 3): upload a generated receipt image, wait for
 * on-device Tesseract.js to finish, confirm the parsed result in the form,
 * save, and see the receipt listed. Exercises the real worker + WASM core
 * + bundled lang data end to end.
 */
test('OCR a receipt photo, confirm the parsed fields, save', async ({ page }) => {
  test.setTimeout(120_000); // first OCR run loads WASM + traineddata

  await page.goto('/');
  await page.getByRole('button', { name: 'Add receipt', exact: true }).click();

  // Generate a clean receipt image in the browser and upload it.
  const canvasScript = readFileSync(fileURLToPath(new URL('./fixtures/canvas.js', import.meta.url)), 'utf8');
  await page.addScriptTag({ content: canvasScript });
  // createCanvas is injected via addScriptTag above; evaluate returns unknown.
  const dataUrl = await page.evaluate<string>('createCanvas()');
  const buffer = Buffer.from(dataUrl.split(',')[1], 'base64');
  await page.locator('input[type="file"]').setInputFiles({
    name: 'receipt.png',
    mimeType: 'image/png',
    buffer,
  });

  // Progress UI appears, then the confirm state.
  await expect(page.getByRole('progressbar')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText(/OCR complete/)).toBeVisible({ timeout: 90_000 });

  // The parser filled the store name and a date (user can still correct).
  const storeInput = page.getByLabel('Store *');
  await expect(storeInput).not.toHaveValue('', { timeout: 10_000 });

  // Save and verify it lands in the receipt list (scope to the card list to
  // avoid matching the raw-OCR text block and policy hint on the form).
  await page.getByLabel('Total *').fill('78.29');
  await page.getByRole('button', { name: 'Save receipt' }).click();
  await expect(page.locator('.receipt-list').getByText('Best Buy').first()).toBeVisible({ timeout: 10_000 });
});
