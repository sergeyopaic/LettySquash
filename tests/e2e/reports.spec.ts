import { test, expect } from '@playwright/test';
import { INITIAL_PLAYERS } from '../../src/data/mockData';
import type { LiveMatchState } from '../../src/types/squash';

test('handicap report before saving uses real points and offers text when clipboard is denied', async ({ page }) => {
  const [p1, p2] = INITIAL_PLAYERS;
  const state: LiveMatchState = {
    match: { id: 'handicap-report', date: new Date().toISOString(), player1: p1, player2: p2,
      p1GamesWon: 0, p2GamesWon: 0, games: [], decisions: [], matchFormat: 'SINGLE_GAME', matchType: 'FRIENDLY',
      targetPoints: 11, status: 'IN_PROGRESS', totalDurationSeconds: 0, p1HandicapStart: 3 },
    currentGameIndex: 1, p1CurrentScore: 3, p2CurrentScore: 0, currentServerId: p1.id, currentServeSide: 'R',
    timerSeconds: 0, isPaused: false, isTimerRunning: true, history: [], decisions: [], pointLog: [],
  };
  await page.addInitScript(saved => localStorage.setItem('letty_squash_active_match_v1', JSON.stringify(saved)), state);
  await page.goto('/');
  await page.getByRole('button', { name: /Resume Match/i }).click();
  for (let i = 0; i < 8; i++) await page.getByTestId('score-player-1').click();
  await expect(page.getByText('8 rallies', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'View Detailed Match Report', exact: true }).click();
  await page.getByRole('button', { name: /Rally Flow/ }).click();
  await expect(page.getByText('Estimated rally sequence', { exact: false })).toHaveCount(0);
  await page.getByTestId('rally-point-1-8').click();
  await expect(page.getByText('11 — 0', { exact: true })).toBeVisible();
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true,
    value: { writeText: () => Promise.reject(new DOMException('Denied', 'NotAllowedError')) } }));
  await page.getByRole('button', { name: 'Copy Summary', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Could not copy automatically');
  await expect(page.getByRole('textbox', { name: 'Match summary text' })).toHaveValue(/Rallies: 8/);
  await expect(page.getByRole('button', { name: 'Copied!', exact: true })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/handicap-report.png', fullPage: true });
});
