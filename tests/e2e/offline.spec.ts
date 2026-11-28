import { test, expect, type Page } from '@playwright/test';

const createMatch = async (page: Page) => {
  await page.getByPlaceholder('Player 1', { exact: true }).fill('Offline Alice');
  await page.getByRole('button', { name: 'Create "Offline Alice"', exact: true }).click();
  await page.getByPlaceholder('Player 2', { exact: true }).fill('Offline Bob');
  await page.getByRole('button', { name: 'Create "Offline Bob"', exact: true }).click();
  await page.getByRole('button', { name: 'Start Refereeing', exact: true }).click();
};
const waitForOffline = async (page: Page) => page.evaluate(async () => {
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) await new Promise<void>(resolve => navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }));
});

test('starts a fresh page offline, restores the saved match and keeps scoring', async ({ page, context }) => {
  await page.goto('/');
  await createMatch(page);
  await page.getByTestId('score-player-1').click();
  await waitForOffline(page);
  await context.setOffline(true);
  await page.close();
  const offline = await context.newPage();
  await offline.goto('/');
  await offline.getByRole('button', { name: /Resume Match/i }).click();
  await expect(offline.getByTestId('score-player-1')).toContainText('1');
  await offline.getByTestId('score-player-1').click();
  await expect(offline.getByTestId('score-player-1')).toContainText('2');
  const saved = await offline.evaluate(() => JSON.parse(localStorage.getItem('letty_squash_database_v1')!).data.activeMatchState);
  expect(saved.p1CurrentScore).toBe(2);
  await expect(offline.getByAltText('Letty Play')).toBeVisible();
  expect(await offline.getByAltText('Letty Play').evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0)).toBe(true);
  // This panel was never opened online; its deferred JS must also be precached.
  await offline.getByRole('button', { name: 'Home', exact: true }).click();
  await offline.getByTitle('Settings', { exact: true }).click();
  await expect(offline.getByRole('dialog', { name: 'Settings', exact: true })).toBeVisible();
  await offline.getByRole('button', { name: 'Data', exact: true }).click();
  await expect(offline.getByRole('button', { name: 'Download database backup' })).toBeVisible();
});

test('an update cannot reload an active match and preserves data after a safe update', async ({ page }) => {
  await page.goto('/'); await createMatch(page); await waitForOffline(page);
  await page.evaluate(async () => { await navigator.serviceWorker.register('/sw.js?audit-update=1', { updateViaCache: 'none' }); });
  const update = page.getByRole('button', { name: 'Update Letty', exact: true });
  await expect(update).toBeVisible();
  await expect(update).toBeDisabled();
  await page.getByTestId('score-player-1').click();
  await expect(page.getByTestId('score-player-1')).toContainText('1');
  await page.getByTitle('Match Options').click();
  await page.getByRole('button', { name: /Abandon.*Exit to Home/i }).click();
  await page.getByRole('button', { name: /Yes, Abandon.*Return Home/i }).click();
  await expect(update).toBeEnabled();
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    (window as Window & { restoreStorage?: () => void }).restoreStorage = () => { Storage.prototype.setItem = write; };
    Storage.prototype.setItem = function (key, value) {
      if (key === 'letty_squash_database_v1') throw new DOMException('Full', 'QuotaExceededError');
      return write.call(this, key, value);
    };
  });
  await page.getByPlaceholder('Player 1', { exact: true }).fill('Unsaved player');
  await page.getByRole('button', { name: 'Create "Unsaved player"', exact: true }).click();
  await expect(update).toBeDisabled();
  await expect(page.getByText('Save your changes successfully before updating.', { exact: false })).toBeVisible();
  await page.evaluate(() => (window as Window & { restoreStorage?: () => void }).restoreStorage!());
  await page.getByRole('button', { name: 'Retry saving' }).click();
  await expect(update).toBeEnabled();
  const loaded = page.waitForEvent('load');
  await update.click();
  await loaded;
  await expect(page.getByPlaceholder('Player 1', { exact: true })).toBeVisible();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('letty_squash_database_v1')!).data);
  expect(saved.activeMatchState).toBeNull();
  expect(saved.players.some((player: { name: string }) => player.name === 'Offline Alice')).toBe(true);
});
