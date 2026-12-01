import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
test.use({ serviceWorkers: 'block' });

test('runs a three-player King of the Court session and restores it after reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  const open = page.getByRole('button', { name: 'King of the Court (3–4 players)', exact: true });
  await open.click();
  const dialog = page.getByRole('dialog', { name: 'King of the Court' });
  for (const name of ['Ann', 'Ben', 'Cat']) {
    await dialog.getByLabel('Guest name').fill(name);
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  }
  await dialog.getByRole('button', { name: 'Start King of the Court (3/4)', exact: true }).click();
  const server = dialog.getByTestId('king-server');
  const challenger = dialog.getByTestId('king-challenger');
  await challenger.click();
  await expect(server).toContainText('Ben');
  await expect(server).toContainText('1');
  await expect(challenger).toContainText('Cat');
  await server.click();
  await expect(server).toContainText('2 in a row');
  await expect(challenger).toContainText('Ann');
  expect((await new AxeBuilder({ page }).include('[role="dialog"]').analyze()).violations).toEqual([]);
  await page.reload();
  await open.click();
  await expect(server).toContainText('Ben');
  await dialog.getByRole('button', { name: 'Finish session', exact: true }).click();
  await expect(dialog).toContainText('Rallies played: 2');
  await dialog.getByRole('button', { name: 'Continue playing', exact: true }).click();
  await expect(challenger).toContainText('Ann');
  // Ben serves: add a fourth player, then the server leaves.
  await dialog.getByRole('button', { name: 'Players', exact: true }).click();
  await dialog.getByLabel('Guest name').fill('Dan');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  const rotation = dialog.getByRole('list', { name: 'Players in rotation' }).getByRole('listitem');
  await expect(rotation).toHaveCount(4);
  await expect(rotation.last()).toContainText('Dan');
  await dialog.getByRole('button', { name: 'Remove Ben', exact: true }).click();
  await expect(rotation).toHaveCount(3);
  expect((await new AxeBuilder({ page }).include('[role="dialog"]').analyze()).violations).toEqual([]);
  await dialog.getByRole('button', { name: 'Back to the game', exact: true }).click();
  await expect(server).toContainText('Ann');
  await expect(challenger).toContainText('Cat');
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(server).toContainText('Ben');
  for (const width of [320, 375]) {
    await page.setViewportSize({ width, height: 667 });
    const box = (await dialog.locator(':scope > div').boundingBox())!;
    expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThanOrEqual(1);
    for (const card of [server, challenger]) {
      const outer = (await card.boundingBox())!;
      const score = (await card.locator(':scope > span').last().boundingBox())!;
      expect(Math.abs(score.x + score.width / 2 - (outer.x + outer.width / 2))).toBeLessThanOrEqual(1);
      expect(await card.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
  }
  expect(errors).toEqual([]);
});

test('fills the screen as a Home Screen app without drawn device chrome', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByText('9:41')).toHaveCount(0);
  await expect(page.getByText('Preview Mode:')).toHaveCount(0);
  await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute('content', 'yes');
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute('content', /viewport-fit=cover/);
  expect(await page.locator('.app-shell').boundingBox()).toEqual({ x: 0, y: 0, width: 390, height: 844 });
});
