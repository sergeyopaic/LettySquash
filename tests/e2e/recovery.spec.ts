import { test, expect } from '@playwright/test';
import { createBackup } from '../../src/utils/backupUtils';
import { DEFAULT_SETTINGS } from '../../src/utils/database';
import { INITIAL_PLAYERS } from '../../src/data/mockData';

for (const [label, raw] of [['broken JSON', '{original damaged JSON'], ['future schema', '{"version":99,"data":{"future":"original"}}']]) {
  test(`protects ${label} until fallback is explicitly accepted and downloads the original`, async ({ page }) => {
    await page.addInitScript(original => {
      localStorage.setItem('letty_squash_database_v1', original);
    }, raw);
    await page.goto('/');
    const notice = page.getByRole('alert', { name: 'Saved data needs review' });
    await expect(notice).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('letty_squash_database_v1'))).toBe(raw);
    await page.evaluate(() => {
      const create = URL.createObjectURL.bind(URL);
      URL.createObjectURL = blob => {
        if (blob instanceof Blob) (window as Window & { recoveryBlob?: Blob }).recoveryBlob = blob;
        return create(blob);
      };
    });
    const downloading = page.waitForEvent('download');
    await notice.getByRole('button', { name: 'Download original records', exact: true }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toMatch(/^letty-storage-recovery-/);
    const file = await page.evaluate(async () => (window as Window & { recoveryBlob?: Blob }).recoveryBlob!.text());
    const recovered = JSON.parse(file);
    expect(recovered.format).toBe('letty-storage-recovery');
    expect(recovered.records[0].raw).toBe(raw);
    await notice.getByRole('button', { name: 'Replace saved database with fallback data', exact: true }).click();
    await expect(notice).toHaveCount(0);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('letty_squash_database_v1')!).version)).toBe(1);
    expect(await page.evaluate(() => localStorage.getItem('letty_squash_database_v1_recovery'))).toBe(raw);
  });
}

test('restores a known backup while protecting the damaged original', async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('recovery-seeded')) {
      localStorage.setItem('letty_squash_database_v1', '{damaged');
      localStorage.setItem('recovery-seeded', 'true');
    }
  });
  await page.goto('/');
  await expect(page.getByRole('alert', { name: 'Saved data needs review' })).toBeVisible();
  await page.getByTitle('Settings', { exact: true }).click();
  await page.getByRole('button', { name: 'Data', exact: true }).click();
  const contents = createBackup({ players: INITIAL_PLAYERS.slice(0, 2), matches: [], competitions: [], folders: [], settings: DEFAULT_SETTINGS, activeMatchState: null });
  await page.getByLabel('Choose database backup file').setInputFiles({ name: 'known-backup.json', mimeType: 'application/json', buffer: Buffer.from(contents) });
  await page.getByRole('button', { name: 'Replace data and restore', exact: true }).click();
  await expect(page.getByRole('alert', { name: 'Saved data needs review' })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('alert', { name: 'Saved data needs review' })).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('letty_squash_database_v1')!).data.players.length)).toBe(2);
  await page.getByTitle('Settings', { exact: true }).click();
  await page.getByRole('button', { name: 'Data', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Download recovery records', exact: true })).toBeVisible();
});
