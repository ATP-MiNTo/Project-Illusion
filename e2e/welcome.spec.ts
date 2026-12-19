import { expect, seedSettings, test } from './fixtures.ts';

test('a fresh profile shows the welcome, Skip closes it and it stays closed', async ({ page }) => {
  await page.goto('/');
  const welcome = page.locator('dialog.welcome-dialog');
  await expect(welcome).toBeVisible();

  await page.locator('button.welcome-skip').click();
  await expect(welcome).toBeHidden();

  await page.reload();
  await expect(page.locator('button.burger')).toBeVisible();
  await expect(welcome).toHaveCount(0);
});

test('a profile with saved settings never shows the welcome', async ({ page }) => {
  await seedSettings(page, { object: 'cube' });
  await page.goto('/');
  await expect(page.locator('button.burger')).toBeVisible();
  await expect(page.locator('dialog.welcome-dialog')).toHaveCount(0);
});
