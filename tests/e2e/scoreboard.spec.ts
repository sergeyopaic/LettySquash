import { test, expect } from '@playwright/test';
import { INITIAL_PLAYERS } from '../../src/data/mockData';
import type { LiveMatchState } from '../../src/types/squash';

const [p1, p2] = INITIAL_PLAYERS;
const initial: LiveMatchState = {
  match: { id: 'audit-match', date: '2026-11-28T00:00:00Z', player1: { ...p1, name: 'Alexandra Extremely Long Player Name', avatarBgColor: '#10B981' }, player2: p2,
    p1GamesWon: 0, p2GamesWon: 0, games: [], decisions: [], matchFormat: 'BEST_OF_3', matchType: 'FRIENDLY', targetPoints: 11, twoPointGap: true,
    initialServerId: p1.id, initialServeSide: 'L', status: 'IN_PROGRESS', totalDurationSeconds: 0 },
  currentGameIndex: 1, p1CurrentScore: 0, p2CurrentScore: 0, currentServerId: p1.id, currentServeSide: 'L', timerSeconds: 0,
  isPaused: false, isTimerRunning: true, history: [], decisions: [], pointLog: [],
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(state => {
    if (!localStorage.getItem('audit-seeded')) {
      localStorage.clear();
      localStorage.setItem('letty_squash_active_match_v1', JSON.stringify(state));
      localStorage.setItem('audit-seeded', 'true');
    }
  }, initial);
  await page.goto('/');
  await page.getByRole('button', { name: /Resume Match/i }).click();
});

for (const width of [320, 375, 393, 768]) {
  test(`rally badges, player colours and appeals do not overlap at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const p1Card = page.getByTestId('score-player-1');
    const p2Card = page.getByTestId('score-player-2');
    const badge = page.getByTestId('rally-outcome');
    await expect(page.getByTestId('score-name-1')).toHaveText('Alexandra');
    await expect(page.getByTestId('score-name-1')).toHaveCSS('font-size', '18px');
    await expect(page.getByTestId('score-name-1')).toHaveAttribute('title', initial.match.player1.name);
    await expect(p1Card.locator('[style]').first()).toHaveCSS('background-color', 'rgb(16, 185, 129)');
    for (let i = 0; i < 5; i++) {
      await p1Card.click();
      await expect(badge).toContainText(i === 0 ? 'serve point' : 'hand-out');
      await p1Card.click();
      await expect(badge).toContainText('serve point');
      await p2Card.click();
      await expect(badge).toContainText('hand-out');
      await expect(badge).toHaveCount(1);
      const boxes = await Promise.all([badge.boundingBox(), p1Card.boundingBox(), p2Card.boundingBox(), page.getByTestId('rally-log').boundingBox()]);
      const [outcome, first, second, log] = boxes;
      expect(outcome!.y + outcome!.height).toBeLessThanOrEqual(first!.y);
      expect(outcome!.y + outcome!.height).toBeLessThanOrEqual(second!.y);
      expect(outcome!.x).toBeGreaterThanOrEqual(log!.x);
      expect(outcome!.x + outcome!.width).toBeLessThanOrEqual(log!.x + log!.width + 1);
      expect(outcome!.x + outcome!.width).toBeLessThanOrEqual(width);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `test-results/scoreboard-${width}.png`, fullPage: true });
  });
}

test('appeals, Undo, restart confirmation and reload work through the UI', async ({ page }) => {
  const appeals = page.getByRole('button', { name: /Appeal/i });
  await appeals.first().click();
  await page.getByRole('button', { name: /STROKE \(Point Awarded\)/i }).click();
  await expect(page.getByTestId('score-player-1')).toContainText('1');
  await appeals.first().click();
  await page.getByRole('button', { name: /NO LET \(Point to Opponent\)/i }).click();
  await expect(page.getByTestId('score-player-2')).toContainText('1');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByTestId('score-player-2')).toContainText('0');
  await page.reload();
  await page.getByRole('button', { name: /Resume Match/i }).click();
  await expect(page.getByTestId('score-player-1')).toContainText('1');
  await page.getByTitle('Match Options').click();
  await page.getByRole('button', { name: /Reset Whole Match/i }).click();
  await page.getByRole('button', { name: /Yes, Reset Entire Match/i }).click();
  await expect(page.getByTestId('score-player-1')).toContainText('0');
  await expect(page.getByTestId('rally-outcome')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  await expect(page.getByTitle(/Tap to manually switch serve/)).toContainText('Left');
});

test('game win, two-minute interval, match win and saved history', async ({ page }) => {
  await page.clock.setFixedTime(await page.evaluate(() => Date.now()));
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  for (let i = 0; i < 11; i++) await page.getByTestId('score-player-1').click();
  await expect(page.getByText(/Game Won by/)).toBeVisible();
  await page.getByRole('button', { name: /Proceed to 2-minute Rest Break/i }).click();
  await expect(page.getByText('Between-Games Interval')).toBeVisible();
  await expect(page.getByText('02:00', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Play Game 2 Now|Start Game 2|Skip.*Game 2/i }).click();
  for (let i = 0; i < 11; i++) await page.getByTestId('score-player-1').click();
  await expect(page.getByText(/Match Victory|Match Won|Match Winner/i).first()).toBeVisible();
  await page.getByRole('button', { name: 'Save Match & Exit to Home', exact: true }).click();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('letty_squash_database_v1')!).data.matches);
  expect(saved[0].id).toBe('audit-match');
  expect(saved[0].games).toHaveLength(2);
  expect(saved[0].pointLog).toHaveLength(22);
  expect(saved[0].winnerId).toBe(p1.id);
  expect(errors).toEqual([]);
});

test('recovers elapsed time after suspended callbacks, focus and reload', async ({ page }) => {
  const now = await page.evaluate(() => Date.now());
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 1000);
  const baseline = await page.evaluate(() => JSON.parse(localStorage.getItem('letty_squash_database_v1')!).data.activeMatchState);
  const format = (seconds: number) => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  await page.clock.setSystemTime(baseline.clockUpdatedAt + 5 * 60 * 1000);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('timer', { name: 'Game time' })).toHaveText(format(baseline.timerSeconds + 300));
  await page.clock.setSystemTime(baseline.clockUpdatedAt + 7 * 60 * 1000);
  await page.reload();
  await page.getByRole('button', { name: /Resume Match/i }).click();
  await expect(page.getByRole('timer', { name: 'Game time' })).toHaveText(format(baseline.timerSeconds + 420));
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('letty_squash_database_v1')!).data.activeMatchState);
  expect(saved.match.totalDurationSeconds).toBe(baseline.match.totalDurationSeconds + 420);
});

test('manual pause excludes time spent with suspended callbacks', async ({ page }) => {
  const now = await page.evaluate(() => Date.now());
  await page.clock.install({ time: now });
  // Freeze callbacks and account for any real startup time on a busy CI runner.
  await page.clock.pauseAt(now + 1000);
  const baseline = await page.evaluate(() => JSON.parse(localStorage.getItem('letty_squash_database_v1')!).data.activeMatchState);
  const format = (seconds: number) => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  await page.clock.setSystemTime(baseline.clockUpdatedAt + 30000);
  await page.getByTitle('Pause Match Timer').click();
  await expect(page.getByRole('timer', { name: 'Game time' })).toHaveText(format(baseline.timerSeconds + 30));
  await page.clock.setSystemTime(baseline.clockUpdatedAt + 3600000);
  await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
  await expect(page.getByRole('timer', { name: 'Game time' })).toHaveText(format(baseline.timerSeconds + 30));
  await page.getByTitle('Resume Match Timer').click();
  await page.clock.setSystemTime(baseline.clockUpdatedAt + 3603000);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByRole('timer', { name: 'Game time' })).toHaveText(format(baseline.timerSeconds + 33));
});

test('another tab cannot overwrite the match and can resume fresh data after the owner closes', async ({ page, context }) => {
  await page.getByTestId('score-player-1').click();
  const second = await context.newPage();
  await second.goto('/');
  await expect(second.getByText('Letty is open in another tab', { exact: true })).toBeVisible();
  await expect(second.getByTestId('score-player-1')).toHaveCount(0);
  await page.getByTestId('score-player-1').click();
  const saved = await second.evaluate(() => JSON.parse(localStorage.getItem('letty_squash_database_v1')!).data.activeMatchState);
  expect(saved.p1CurrentScore).toBe(2);
  await second.getByRole('button', { name: 'Check again' }).click();
  await expect(second.getByText('Letty is open in another tab', { exact: true })).toBeVisible();
  await page.close();
  await second.getByRole('button', { name: 'Check again' }).click();
  await second.getByRole('button', { name: /Resume Match/i }).click();
  await expect(second.getByTestId('score-player-1')).toContainText('2');
  await second.getByTestId('score-player-2').click();
  const resumed = await second.evaluate(() => JSON.parse(localStorage.getItem('letty_squash_database_v1')!).data.activeMatchState);
  expect(resumed.p1CurrentScore).toBe(2);
  expect(resumed.p2CurrentScore).toBe(1);
});
