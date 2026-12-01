import { test, expect } from '@playwright/test';
import { stat } from 'node:fs/promises';
import { createBackup, parseBackup } from '../../src/utils/backupUtils';
import { DEFAULT_SETTINGS, type DatabaseSnapshot } from '../../src/utils/database';
import { INITIAL_PLAYERS } from '../fixtures/demoData';
import { applyPoint } from '../../src/utils/scoringEngine';
import { seedDemo } from './seedDemo';

const replacement = (): DatabaseSnapshot => ({
  players: structuredClone(INITIAL_PLAYERS.slice(0, 2)), matches: [], competitions: [], folders: [],
  settings: { ...DEFAULT_SETTINGS, quickMatchTargetPoints: 15 }, activeMatchState: null,
});
const file = (contents: string) => ({ name: 'club-backup.json', mimeType: 'application/json', buffer: Buffer.from(contents) });
const openData = async (page: import('@playwright/test').Page) => {
  await page.getByTitle('Settings', { exact: true }).click();
  await page.getByRole('button', { name: 'Data', exact: true }).click();
};

test('exports the whole database, previews a restore, cancels safely and persists replacement', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await seedDemo(page);
  await page.goto('/');
  await openData(page);
  await page.evaluate(() => {
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = value => {
      if (value instanceof Blob && value.type === 'application/json') (window as Window & { backupBlob?: Blob }).backupBlob = value;
      return create(value);
    };
  });
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download database backup' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^letty-squash-backup-.*\.json$/);
  expect(await download.failure()).toBeNull();
  const exported = await page.evaluate(async () => (window as Window & { backupBlob?: Blob }).backupBlob!.text());
  expect((await stat(await download.path())).size).toBe(Buffer.byteLength(exported));
  expect(parseBackup(exported).data.players.length).toBeGreaterThan(2);
  const before = await page.evaluate(() => localStorage.getItem('letty_squash_database_v1'));
  const input = page.getByLabel('Choose database backup file');
  await input.setInputFiles(file(createBackup(replacement())));
  await expect(page.getByRole('region', { name: 'Backup preview' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('letty_squash_database_v1'))).toBe(before);
  await page.getByRole('button', { name: 'Cancel restore' }).click();
  await expect(page.getByRole('region', { name: 'Backup preview' })).toHaveCount(0);
  await input.setInputFiles(file(createBackup(replacement())));
  await page.screenshot({ path: 'test-results/backup-preview-320.png', fullPage: true });
  await page.getByRole('button', { name: 'Replace data and restore' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Backup restored' })).toBeVisible();
  const restored = await page.evaluate(() => JSON.parse(localStorage.getItem('letty_squash_database_v1')!).data);
  expect(restored.players).toHaveLength(2);
  expect(restored.matches).toEqual([]);
  expect(restored.settings.quickMatchTargetPoints).toBe(15);
  await page.reload();
  await openData(page);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('letty_squash_database_v1')!).data);
  expect(saved).toEqual(restored);
});

test('invalid files and future versions leave the database unchanged', async ({ page }) => {
  await page.goto('/'); await openData(page);
  const before = await page.evaluate(() => localStorage.getItem('letty_squash_database_v1'));
  await page.getByLabel('Choose database backup file').setInputFiles(file('{invalid'));
  await expect(page.getByRole('alert')).toContainText('not valid JSON');
  const future = JSON.parse(createBackup(replacement())); future.version = 99;
  await page.getByLabel('Choose database backup file').setInputFiles(file(JSON.stringify(future)));
  await expect(page.getByRole('alert')).toContainText('version is not supported');
  const fractional = JSON.parse(createBackup(replacement())); fractional.data.settings.quickMatchTargetPoints = 11.5;
  await page.getByLabel('Choose database backup file').setInputFiles(file(JSON.stringify(fractional)));
  await expect(page.getByRole('alert')).toContainText('inconsistent');
  await expect(page.getByRole('button', { name: 'Replace data and restore' })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('letty_squash_database_v1'))).toBe(before);
});

test('a backup of a running match resumes paused without counting the age of the file', async ({ page }) => {
  const snapshot = replacement();
  const [p1, p2] = snapshot.players;
  const exportedAt = Date.now() - 7 * 86400000;
  snapshot.activeMatchState = {
    match: { id: 'backup-live', date: new Date(exportedAt).toISOString(), player1: p1, player2: p2,
      p1GamesWon: 0, p2GamesWon: 0, games: [], decisions: [], matchFormat: 'BEST_OF_3', matchType: 'FRIENDLY',
      targetPoints: 11, status: 'IN_PROGRESS', totalDurationSeconds: 16 },
    currentGameIndex: 1, p1CurrentScore: 0, p2CurrentScore: 0, currentServerId: p1.id, currentServeSide: 'R',
    timerSeconds: 16, clockUpdatedAt: exportedAt, isPaused: false, isTimerRunning: true, history: [], decisions: [], pointLog: [],
  };
  snapshot.activeMatchState = applyPoint(snapshot.activeMatchState, p1.id);
  await page.goto('/'); await openData(page);
  await page.getByLabel('Choose database backup file').setInputFiles(file(createBackup(snapshot, exportedAt)));
  await page.getByRole('button', { name: 'Replace data and restore' }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Live Match', exact: true }).click();
  await expect(page.getByRole('timer', { name: 'Game time' })).toHaveText('00:16');
  await expect(page.getByTitle('Resume Match Timer')).toBeVisible();
  await expect(page.getByTestId('score-player-1')).toContainText('1');
  await page.reload();
  await page.getByRole('button', { name: /Resume Match/i }).click();
  await expect(page.getByRole('timer', { name: 'Game time' })).toHaveText('00:16');
  await expect(page.getByTitle('Resume Match Timer')).toBeVisible();
});

test('a quota failure during restore preserves the existing database', async ({ page }) => {
  await page.goto('/'); await openData(page);
  await page.getByLabel('Choose database backup file').setInputFiles(file(createBackup(replacement())));
  const before = await page.evaluate(() => localStorage.getItem('letty_squash_database_v1'));
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'letty_squash_database_v1') throw new DOMException('Full', 'QuotaExceededError');
      return write.call(this, key, value);
    };
  });
  await page.getByRole('button', { name: 'Replace data and restore' }).click();
  await expect(page.getByRole('alert')).toContainText('Nothing was changed');
  expect(await page.evaluate(() => localStorage.getItem('letty_squash_database_v1'))).toBe(before);
});
