import { test, expect } from '@playwright/test';
import { parseBackup } from '../../src/utils/backupUtils';

test('failed score persistence is visible, exportable and recoverable without losing live points', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto('/');
  await page.getByPlaceholder('Player 1', { exact: true }).fill('Save Alice');
  await page.getByRole('button', { name: 'Create "Save Alice"', exact: true }).click();
  await page.getByPlaceholder('Player 2', { exact: true }).fill('Save Bob');
  await page.getByRole('button', { name: 'Create "Save Bob"', exact: true }).click();
  await page.getByRole('button', { name: 'Start Refereeing', exact: true }).click();
  // Keep recovery manual: otherwise a clock tick may successfully retry as soon as
  // storage is restored, legitimately removing the Retry button before the click.
  await page.getByTitle('Pause Match Timer').click();
  await page.getByTestId('score-player-1').click();
  const before = await page.evaluate(() => localStorage.getItem('letty_squash_database_v1'));
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    (window as Window & { restoreStorage?: () => void }).restoreStorage = () => { Storage.prototype.setItem = write; };
    Storage.prototype.setItem = function (key, value) {
      if (key === 'letty_squash_database_v1') throw new DOMException('Full', 'QuotaExceededError');
      return write.call(this, key, value);
    };
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = blob => {
      if (blob instanceof Blob && blob.type === 'application/json') (window as Window & { recoveryBlob?: Blob }).recoveryBlob = blob;
      return create(blob);
    };
  });
  await page.getByTestId('score-player-1').click();
  const alert = page.getByRole('alert', { name: 'Unsaved changes' });
  await expect(alert).toBeVisible();
  await expect(page.getByTestId('score-player-1')).toContainText('2');
  expect(await page.evaluate(() => localStorage.getItem('letty_squash_database_v1'))).toBe(before);
  const downloading = page.waitForEvent('download');
  await alert.getByRole('button', { name: 'Download unsaved backup' }).click();
  expect(await (await downloading).failure()).toBeNull();
  const contents = await page.evaluate(async () => (window as Window & { recoveryBlob?: Blob }).recoveryBlob!.text());
  expect(parseBackup(contents).data.activeMatchState!.p1CurrentScore).toBe(2);
  await page.screenshot({ path: 'test-results/unsaved-score-320.png', fullPage: true });
  await page.evaluate(() => (window as Window & { restoreStorage?: () => void }).restoreStorage!());
  await alert.getByRole('button', { name: 'Retry saving' }).click();
  await expect(alert).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('letty_squash_database_v1')!).data.activeMatchState.p1CurrentScore)).toBe(2);
  await page.reload();
  await page.getByRole('button', { name: /Resume Match/i }).click();
  await expect(page.getByTestId('score-player-1')).toContainText('2');
});
