import { test, expect } from '@playwright/test';
import { INITIAL_PLAYERS, INITIAL_FOLDERS } from '../../src/data/mockData';
import { DEFAULT_SETTINGS } from '../../src/utils/database';
import type { CompetitionFormat } from '../../src/types/squash';

const seed = { players: INITIAL_PLAYERS.slice(0, 8).map((player, index) => ({ ...player, folderId: INITIAL_FOLDERS[index < 4 ? 0 : 1].id })),
  matches: [], competitions: [], folders: INITIAL_FOLDERS.slice(0, 2), settings: DEFAULT_SETTINGS, activeMatchState: null };
test.beforeEach(async ({ page }) => {
  await page.addInitScript(data => {
    if (!localStorage.getItem('competition-seeded')) {
      localStorage.setItem('letty_squash_database_v1', JSON.stringify({ version: 1, data }));
      localStorage.setItem('competition-seeded', 'true');
    }
  }, seed);
  await page.goto('/');
});

const formats: [CompetitionFormat, string][] = [
  ['INTERCLUB_4VS4', 'Interclub 4 vs 4'], ['LEAGUE', 'League (Round-Robin)'], ['GROUPS_PLAYOFF', 'Groups + Knockout'],
  ['SINGLE_ELIMINATION', 'Single Elimination'], ['DOUBLE_ELIMINATION', 'Double Elimination'],
];
for (const [format, label] of formats) {
  test(`creates ${format}, saves a fixture and retains its identity after reload`, async ({ page }) => {
    const name = `Audit ${format}`;
    await page.getByRole('button', { name: 'New Competition', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'Create competition', exact: true });
    await editor.getByRole('button').filter({ has: page.getByText(label, { exact: true }) }).click();
    await editor.getByLabel('Competition Name', { exact: true }).fill(name);
    await editor.getByRole('button', { name: /Single Game/ }).click();
    await editor.getByRole('button', { name: 'Create Competition', exact: true }).click();
    await expect(editor.getByText('Competition Created!', { exact: true })).toBeVisible();
    const detail = page.getByRole('dialog', { name: 'Competition details', exact: true });
    await expect(detail).toBeVisible();
    await detail.locator('button:has(svg.lucide-play):not([disabled])').first().click();
    await expect(page.getByTestId('score-player-1')).toBeVisible();
    const started = await page.evaluate(() => JSON.parse(localStorage.getItem('letty_squash_database_v1')!).data.activeMatchState.match);
    expect(started.competitionId).toBeTruthy(); expect(started.fixtureSlot).toBeGreaterThan(0);
    for (let i = 0; i < 11; i++) await page.getByTestId('score-player-1').click();
    await page.getByRole('button', { name: 'Save Match & Exit to Home', exact: true }).click();
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('letty_squash_database_v1')!).data);
    expect(saved.matches).toHaveLength(1); expect(saved.competitions).toHaveLength(1);
    expect(saved.competitions[0].format).toBe(format);
    expect(saved.matches[0]).toMatchObject({ competitionId: started.competitionId, fixtureSlot: started.fixtureSlot,
      winnerId: started.player1.id, p1GamesWon: 1 });
    expect(saved.activeMatchState).toBeNull();
    await page.reload();
    await page.getByTitle(`Open ${name}`, { exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Competition details', exact: true })).toBeVisible();
  });
}

test('closing the created toast cannot later close another editor or open a stale detail', async ({ page }) => {
  await page.clock.install();
  await page.getByRole('button', { name: 'New Competition', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Create competition', exact: true });
  await editor.getByRole('button').filter({ has: page.getByText('League (Round-Robin)', { exact: true }) }).click();
  await editor.getByLabel('Competition Name', { exact: true }).fill('Closed toast league');
  await editor.getByRole('button', { name: 'Create Competition', exact: true }).click();
  await expect(editor.getByText('Competition Created!', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'New Competition', exact: true }).click();
  await expect(editor.getByText('Competition Formats', { exact: true })).toBeVisible();
  await page.clock.fastForward(2000);
  await expect(editor.getByText('Competition Formats', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Competition details', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('letty_squash_database_v1')!).data.competitions.length)).toBe(1);
});
