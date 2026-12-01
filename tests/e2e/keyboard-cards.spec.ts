import AxeBuilder from '@axe-core/playwright';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { seedDemo } from './seedDemo';

const tabTo = async (page: Page, target: Locator) => {
  for (let i = 0; i < 40 && !(await target.evaluate(element => element === document.activeElement)); i++) await page.keyboard.press('Tab');
  await expect(target).toBeFocused();
};

test('opens roster, history, report profiles and competitions using keyboard card actions', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await seedDemo(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Players', exact: true }).click();
  const profile = page.getByRole('button', { name: /^Open profile for / }).first();
  await tabTo(page, profile);
  await page.screenshot({ path: 'test-results/player-card-keyboard-focus.png' });
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Player profile', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(profile).toBeFocused();

  await page.getByRole('button', { name: 'History', exact: true }).click();
  const history = page.getByRole('button', { name: /^Open match between / }).first();
  await tabTo(page, history);
  await page.keyboard.press('Space');
  const report = page.getByRole('dialog', { name: 'Match scorecard', exact: true });
  await expect(report).toBeVisible();
  const semantics = await new AxeBuilder({ page }).withRules(['nested-interactive', 'button-name', 'label-content-name-mismatch']).analyze();
  expect(semantics.violations).toEqual([]);
  const reportProfile = report.getByRole('button', { name: /^Open profile for / }).first();
  await tabTo(page, reportProfile);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Player profile', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(reportProfile).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(history).toBeFocused();

  await page.getByRole('button', { name: 'Home', exact: true }).click();
  await page.getByRole('heading', { name: 'Competitions', exact: true }).locator('..').getByRole('button', { name: 'View All', exact: true }).click();
  const list = page.getByRole('dialog', { name: 'Competitions', exact: true });
  const competition = list.getByRole('button', { name: /^Open competition / }).first();
  await tabTo(page, competition);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Competition details', exact: true })).toBeVisible();
});
