import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
test.use({ serviceWorkers: 'block' });

test('the demo opens with sample matches and leaves real records alone', async ({ page, context }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByText('No players yet.', { exact: true })).toBeVisible();
  const real = await page.evaluate(() => JSON.stringify(localStorage));

  // The real app stays open in its own tab: the demo must not be locked out by it.
  const demo = await context.newPage();
  demo.on('pageerror', error => errors.push(error.message));
  await demo.goto('/?demo');
  await expect(demo.getByRole('note', { name: 'Demo' })).toBeVisible();
  await expect(demo.getByText('No matches yet. Start a Quick Match above.')).toHaveCount(0);
  await expect(demo.getByText('Noah Jenkins').first()).toBeVisible();
  expect((await new AxeBuilder({ page: demo }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations).toEqual([]);

  // A change survives a reload, but never reaches the real records.
  await demo.evaluate(() => {
    const key = 'letty_squash_database_v1';
    const stored = JSON.parse(sessionStorage.getItem(key)!);
    stored.data.players[0].name = 'Renamed Visitor';
    sessionStorage.setItem(key, JSON.stringify(stored));
  });
  await demo.reload();
  await demo.getByRole('button', { name: 'Players', exact: true }).click();
  await expect(demo.getByText('Renamed Visitor').first()).toBeVisible();
  expect(await demo.evaluate(() => JSON.stringify(localStorage))).toBe(real);

  await demo.getByRole('button', { name: 'Home', exact: true }).click();
  await page.close();
  await demo.getByRole('link', { name: 'Start empty' }).click();
  await expect(demo.getByText('No players yet.', { exact: true })).toBeVisible();
  await expect(demo.getByRole('note', { name: 'Demo' })).toHaveCount(0);
  expect(errors).toEqual([]);
});
