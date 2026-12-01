import { chromium } from '@playwright/test';
import { INITIAL_MATCHES, INITIAL_PLAYERS } from '../tests/fixtures/demoData.ts';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

// Synthetic isolated browser contexts only. No production/user database is read or changed.
const url = process.argv[2] ?? 'http://127.0.0.1:5180';
const players = Array.from({ length: 50 }, (_, index) => ({ ...INITIAL_PLAYERS[index % INITIAL_PLAYERS.length],
  id: `capacity-player-${index}`, name: `Club Player ${index}`, totalMatches: 0, wins: 0, losses: 0 }));
const sample = INITIAL_MATCHES[0];
const settings = { showMascotTips: true, quickMatchFormat: 'BEST_OF_3', quickMatchTargetPoints: 11, quickMatchTwoPointGap: true };
const makeData = count => {
  const matches = Array.from({ length: count }, (_, index) => {
    const player1 = players[index % 50]; const player2 = players[(index + 1) % 50];
    const remap = id => id === sample.player1.id ? player1.id : player2.id;
    return { ...sample, id: `capacity-match-${index}`, date: new Date(Date.parse('2026-01-01T00:00:00Z') + index * 60000).toISOString(),
      player1, player2, winnerId: remap(sample.winnerId), initialServerId: player1.id, isRated: true,
      games: sample.games.map(game => ({ ...game, winnerId: remap(game.winnerId) })),
      pointLog: sample.pointLog.map(point => ({ ...point, scoringPlayerId: remap(point.scoringPlayerId) })),
      decisions: sample.decisions.map(decision => ({ ...decision, requestingPlayerId: remap(decision.requestingPlayerId) })) };
  });
  const [player1, player2] = players;
  const activeMatchState = { match: { id: 'capacity-active', date: new Date().toISOString(), player1, player2,
    p1GamesWon: 0, p2GamesWon: 0, games: [], decisions: [], matchFormat: 'SINGLE_GAME', matchType: 'FRIENDLY', targetPoints: 15,
    initialServerId: player1.id, initialServeSide: 'R', status: 'IN_PROGRESS', totalDurationSeconds: 0 },
    currentGameIndex: 1, p1CurrentScore: 0, p2CurrentScore: 0, currentServerId: player1.id, currentServeSide: 'R',
    timerSeconds: 0, clockUpdatedAt: Date.now(), isPaused: false, isTimerRunning: false, history: [], decisions: [], pointLog: [] };
  return { players, matches, competitions: [], folders: [], settings, activeMatchState };
};
const browser = await chromium.launch();
const report = { measuredAt: new Date().toISOString(), node: process.version, browser: browser.version(), cpuThrottle: 4,
  viewport: { width: 390, height: 844 }, sourceRalliesPerMatch: sample.pointLog.length,
  note: 'Headless desktop Chromium, synthetic data, localhost network, 4x CPU throttle. Not real-device or network acceptance.', cases: [] };
try {
  for (const count of [0, 50, 100, 250, 500, 1000]) {
    const data = makeData(count); const raw = JSON.stringify({ version: 1, data });
    const backup = JSON.stringify({ format: 'letty-squash-backup', version: 1, exportedAt: report.measuredAt, data }, null, 2);
    const context = await browser.newContext({ viewport: report.viewport, serviceWorkers: 'block' });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: report.cpuThrottle });
    await page.addInitScript(value => {
      const started = performance.now();
      try { localStorage.setItem('letty_squash_database_v1', value); window.capacityWrite = { ok: true, ms: performance.now() - started }; }
      catch (error) { window.capacityWrite = { ok: false, error: error.name, ms: performance.now() - started }; }
    }, raw);
    const started = Date.now(); await page.goto(url);
    const storage = await page.evaluate(() => window.capacityWrite);
    const entry = { matches: count, players: players.length, compactBytes: Buffer.byteLength(raw), backupBytes: Buffer.byteLength(backup), storage };
    if (storage.ok) {
      await page.getByRole('button', { name: /Resume Match/i }).click();
      const score = page.getByTestId('score-player-1'); await score.waitFor({ state: 'visible' });
      entry.openAndResumeMs = Date.now() - started;
      const samples = [];
      for (let point = 1; point <= 5; point++) {
        const before = Date.now(); await score.click();
        await page.waitForFunction(expected => document.querySelector('[data-testid="score-player-1"] .text-8xl')?.textContent?.trim() === String(expected), point);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        samples.push(Date.now() - before);
      }
      entry.pointMs = samples;
      entry.medianPointMs = [...samples].sort((a, b) => a - b)[2];
    }
    report.cases.push(entry); await context.close();
  }
} finally { await browser.close(); }
const output = process.argv[3] ?? 'test-results/storage-capacity-audit.json';
await mkdir(dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
