import { test, expect } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test('heavy panels load only when opened and retain focus after delayed loading', async ({ page }) => {
  const scripts: string[] = [];
  page.on('request', request => { if (request.resourceType() === 'script') scripts.push(request.url()); });
  await page.route(/SettingsModal-.*\.js$/, async route => {
    const response = await route.fetch();
    await new Promise(resolve => setTimeout(resolve, 250));
    await route.fulfill({ response });
  });
  await page.goto('/');
  expect(scripts.some(url => /SettingsModal-|HowToPlayModal-|MatchDetailModal-|ExportPhotoPickerModal-/.test(url))).toBe(false);
  const trigger = page.getByTitle('Settings', { exact: true });
  await trigger.click();
  await expect(page.getByRole('dialog', { name: 'Loading panel', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Settings', exact: true })).toBeVisible();
  expect(scripts.some(url => /SettingsModal-/.test(url))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  // A later keyboard opener must not inherit the previous pointer target.
  const next = page.getByRole('button', { name: 'New Match', exact: true });
  await next.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'New match', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(next).toBeFocused();
});

test('failed panel download leaves the app usable', async ({ page }) => {
  await page.route(/SettingsModal-.*\.js$/, route => route.abort());
  await page.goto('/');
  await page.getByTitle('Settings', { exact: true }).click();
  const unavailable = page.getByRole('dialog', { name: 'Panel unavailable', exact: true });
  await expect(unavailable.getByRole('alert')).toContainText('could not load');
  await unavailable.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByPlaceholder('Player 1', { exact: true })).toBeVisible();
  await expect(unavailable).toHaveCount(0);
  await expect(page.getByTitle('Settings', { exact: true })).toBeFocused();
});
