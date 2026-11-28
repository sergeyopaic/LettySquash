import { test, expect } from '@playwright/test';
import { createBackup } from '../../src/utils/backupUtils';
import { DEFAULT_SETTINGS } from '../../src/utils/database';
import { INITIAL_PLAYERS } from '../../src/data/mockData';

test('real browser quota failure keeps the database intact and restore succeeds after space is freed', async ({ page }) => {
  await page.goto('/');
  await page.getByTitle('Settings', { exact: true }).click();
  await page.getByRole('button', { name: 'Data', exact: true }).click();
  const contents = createBackup({ players: INITIAL_PLAYERS.slice(0, 2).map((player, index) => ({ ...player, notes: index === 0 ? 'x'.repeat(1024 * 1024) : '' })),
    matches: [], competitions: [], folders: [], settings: DEFAULT_SETTINGS, activeMatchState: null });
  await page.getByLabel('Choose database backup file').setInputFiles({ name: 'larger-valid-backup.json', mimeType: 'application/json', buffer: Buffer.from(contents) });
  const before = await page.evaluate(() => localStorage.getItem('letty_squash_database_v1'));
  const filled = await page.evaluate(() => {
    const chunk = 'x'.repeat(256 * 1024);
    for (let index = 0; index < 128; index++) {
      try { localStorage.setItem(`audit-quota-${index}`, chunk); }
      catch (error) { if (error instanceof DOMException && error.name === 'QuotaExceededError') return index; throw error; }
    }
    throw new Error('Could not reach the browser quota within the bounded audit fixture.');
  });
  expect(filled).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Replace data and restore', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Nothing was changed');
  expect(await page.evaluate(() => localStorage.getItem('letty_squash_database_v1'))).toBe(before);
  await page.evaluate(count => { for (let index = 0; index < count; index++) localStorage.removeItem(`audit-quota-${index}`); }, filled);
  await page.getByRole('button', { name: 'Replace data and restore', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Backup restored' })).toBeVisible();
  const restored = await page.evaluate(() => JSON.parse(localStorage.getItem('letty_squash_database_v1')!).data);
  expect(restored.players).toHaveLength(2);
  expect(restored.players[0].notes.length).toBe(1024 * 1024);
});
