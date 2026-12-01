import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { writeFile } from 'node:fs/promises';
import { seedDemo } from './seedDemo';

test('primary referee views have no automatically detected WCAG violations', async ({ page }, testInfo) => {
  const audit = async (name: string) => {
    const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    const violations = result.violations.map(item => ({ id: item.id, impact: item.impact, description: item.description,
      nodes: item.nodes.map(node => ({ target: node.target, summary: node.failureSummary })) }));
    await writeFile(testInfo.outputPath(`${name}-accessibility.json`), JSON.stringify({ violations, manualReview: result.incomplete.map(item => ({ id: item.id, nodes: item.nodes.map(node => ({ target: node.target, summary: node.failureSummary })) })) }, null, 2));
    expect.soft(violations, name).toEqual([]);
  };
  await seedDemo(page);
  await page.goto('/');
  await audit('home');
  await page.getByTitle('Settings', { exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Settings', exact: true })).toBeVisible();
  await audit('settings');
  await page.keyboard.press('Escape');
  await page.getByPlaceholder('Player 1', { exact: true }).fill('Audit Alice');
  await page.getByRole('button', { name: 'Create "Audit Alice"', exact: true }).click();
  await page.getByPlaceholder('Player 2', { exact: true }).fill('Audit Bob');
  await page.getByRole('button', { name: 'Create "Audit Bob"', exact: true }).click();
  await page.getByRole('button', { name: 'Start Refereeing', exact: true }).click();
  const score = page.getByTestId('score-player-1');
  await score.click();
  await score.focus();
  await page.keyboard.press('Space');
  await expect(score).toContainText('2');
  await page.keyboard.press('Enter');
  await expect(score).toContainText('3');
  await page.getByTitle(/Tap to manually switch serve/).click();
  await expect(score).toContainText('3');
  await audit('scoreboard');
  await page.getByRole('button', { name: 'Appeal LET / STROKE', exact: true }).first().click();
  await expect(page.getByRole('dialog', { name: 'Referee decision', exact: true })).toBeVisible();
  await audit('referee-decision');
});
