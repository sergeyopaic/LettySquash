import { test, expect } from '@playwright/test';
import { INITIAL_PLAYERS } from '../../src/data/mockData';
import type { LiveMatchState } from '../../src/types/squash';

test('settings traps forward and reverse keyboard focus, handles Escape and restores its trigger', async ({ page }) => {
  await page.goto('/');
  const trigger = page.getByTitle('Settings', { exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(dialog).toBeVisible();
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate(element => element.contains(document.activeElement))).toBe(true);
  }
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press('Shift+Tab');
    expect(await dialog.evaluate(element => element.contains(document.activeElement))).toBe(true);
  }
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('');
});

test('nested export and report dialogs close only the top layer and restore focus', async ({ page }) => {
  const [p1, p2] = INITIAL_PLAYERS;
  const state: LiveMatchState = {
    match: { id: 'dialog-match', date: new Date().toISOString(), player1: p1, player2: p2,
      p1GamesWon: 0, p2GamesWon: 0, games: [], decisions: [], matchFormat: 'SINGLE_GAME', matchType: 'FRIENDLY',
      targetPoints: 11, status: 'IN_PROGRESS', totalDurationSeconds: 0 },
    currentGameIndex: 1, p1CurrentScore: 0, p2CurrentScore: 0, currentServerId: p1.id, currentServeSide: 'R',
    timerSeconds: 0, isPaused: false, isTimerRunning: true, history: [], decisions: [], pointLog: [],
  };
  await page.addInitScript(saved => localStorage.setItem('letty_squash_active_match_v1', JSON.stringify(saved)), state);
  await page.goto('/'); await page.getByRole('button', { name: /Resume Match/i }).click();
  for (let i = 0; i < 11; i++) await page.getByTestId('score-player-1').click();
  const completed = page.getByRole('dialog', { name: 'Match completed', exact: true });
  await expect(completed).toBeVisible();
  const reportTrigger = completed.getByRole('button', { name: 'View Detailed Match Report' });
  await reportTrigger.click();
  const report = page.getByRole('dialog', { name: 'Match scorecard', exact: true });
  const exportTrigger = report.getByRole('button', { name: 'Export Match Photo', exact: true });
  await exportTrigger.click();
  await expect(page.getByRole('dialog', { name: 'Export match photo', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(report).toBeVisible();
  await expect(exportTrigger).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(completed).toBeVisible();
  await expect(reportTrigger).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(completed).toBeVisible();
});

test('settings remains scrollable and on-screen in landscape with enlarged text', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto('/');
  await page.addStyleTag({ content: 'html { font-size: 24px; }' });
  await page.getByTitle('Settings', { exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await dialog.getByRole('button', { name: 'Data', exact: true }).click();
  await dialog.getByRole('button', { name: 'Download database backup' }).scrollIntoViewIfNeeded();
  await dialog.getByRole('button', { name: 'Done', exact: true }).scrollIntoViewIfNeeded();
  await expect(dialog.getByRole('button', { name: 'Done', exact: true })).toBeInViewport();
  const panel = await dialog.locator(':scope > div').first().boundingBox();
  expect(panel!.y).toBeGreaterThanOrEqual(0);
  expect(panel!.y + panel!.height).toBeLessThanOrEqual(391);
  await page.screenshot({ path: 'test-results/dialog-landscape-large-text.png' });
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});
