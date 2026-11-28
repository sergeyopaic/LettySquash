import { test, expect } from '@playwright/test';
import { stat } from 'node:fs/promises';
test.use({ serviceWorkers: 'block' });

test('creates players, applies a jersey palette colour, starts a match and exports a report PNG', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/assets/match_report_croco.jpeg', route => route.abort());
  await page.goto('/');
  await page.getByPlaceholder('Player 1', { exact: true }).fill('Audit Alice');
  await page.getByRole('button', { name: 'Create "Audit Alice"', exact: true }).click();
  await page.getByPlaceholder('Player 2', { exact: true }).fill('Audit Bob');
  await page.getByRole('button', { name: 'Create "Audit Bob"', exact: true }).click();
  await page.getByTitle('Jersey color for this match').first().click();
  await page.getByRole('button', { name: 'Jersey color #EF4444', exact: true }).click();
  await page.getByRole('button', { name: /Best of 3.*PARS-11/ }).click();
  await page.getByRole('button', { name: /Single Game.*One game decides it/ }).click();
  await page.getByRole('button', { name: 'Start Refereeing', exact: true }).click();
  const card = page.getByTestId('score-player-1');
  await expect(card.locator('[style]').first()).toHaveCSS('background-color', 'rgb(239, 68, 68)');
  for (let i = 0; i < 11; i++) await card.click();
  await page.getByRole('button', { name: 'View Detailed Match Report', exact: true }).click();
  await page.getByRole('button', { name: 'Export Match Photo', exact: true }).click();
  const style = page.getByRole('button', { name: 'Export plain navy style', exact: true });
  await expect(style).toBeEnabled();
  await expect(page.getByRole('alert')).toContainText('Some styles are unavailable');
  // Keep the generated Blob for content checks: reading Chromium's temporary
  // download file can fail with EPERM on Windows after reporting completion.
  await page.evaluate(() => {
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = value => {
      if (value instanceof Blob && value.type === 'image/png') {
        (window as Window & { exportedBlob?: Blob }).exportedBlob = value;
      }
      return create(value);
    };
  });
  const downloadPromise = page.waitForEvent('download');
  await style.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^match-.*\.png$/);
  expect(await download.failure()).toBeNull();
  const filePath = await download.path();
  const bytes = await page.evaluate(async () => {
    const blob = (window as Window & { exportedBlob?: Blob }).exportedBlob!;
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  const png = Buffer.from(bytes);
  expect((await stat(filePath)).size).toBe(png.length);
  expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(png.length).toBeGreaterThan(10000);
  await testInfo.attach('exported-report', { body: png, contentType: 'image/png' });
  expect(errors).toEqual([]);
});
