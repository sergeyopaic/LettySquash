import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
test.use({ serviceWorkers: 'block' });

test('a new installation starts with no sample players, matches or competitions', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByText('No matches yet. Start a Quick Match above.')).toBeVisible();
  await expect(page.getByText('No players yet.', { exact: true })).toBeVisible();
  await expect(page.getByText('32 min')).toHaveCount(0);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('letty_squash_database_v1')!).data);
  expect(saved).toMatchObject({ players: [], matches: [], competitions: [], folders: [], activeMatchState: null });
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations).toEqual([]);
  await page.getByRole('button', { name: 'New Competition', exact: true }).click();
  await expect(page.getByRole('button', { name: /League/ }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: /Interclub/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.getByRole('button', { name: 'Full Stats' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Players', exact: true }).click();
  await expect(page.getByText('No players yet. Add the first player to get started.')).toBeVisible();
  await page.getByRole('button', { name: 'History', exact: true }).click();
  await expect(page.getByText('No matches recorded for selected filter')).toBeVisible();
  expect(errors).toEqual([]);
});
