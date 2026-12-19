import { expect, seedSettings, test } from './fixtures.ts';

test.beforeEach(async ({ page }) => {
  await seedSettings(page);
  await page.goto('/');
});

test('the page loads a scene canvas', async ({ page }) => {
  await expect(page.locator('canvas').first()).toBeAttached();
  await expect(page.locator('button.burger')).toBeVisible();
});

test('the burger opens the panel and the close button closes it', async ({ page }) => {
  const burger = page.locator('button.burger');
  const panel = page.locator('#panel');
  await expect(burger).toHaveAttribute('aria-expanded', 'false');
  await expect(panel).toHaveAttribute('inert', '');

  await burger.click();
  await expect(burger).toHaveAttribute('aria-expanded', 'true');
  await expect(panel).not.toHaveAttribute('inert', '');

  await page.locator('button.close-btn').click();
  await expect(burger).toHaveAttribute('aria-expanded', 'false');
  await expect(panel).toHaveAttribute('inert', '');
});

test('opening the menu lands on Home with the looks, and Customise and App reach their views', async ({
  page,
}) => {
  await page.locator('button.burger').click();
  const home = page.locator('#view-home');
  const studio = page.locator('#view-studio');
  const app = page.locator('#view-app');
  await expect(home).toBeVisible();
  await expect(studio).toBeHidden();
  await expect(app).toBeHidden();

  await page.locator('button.customise-btn').click();
  await expect(studio).toBeVisible();
  await expect(home).toBeHidden();
  await expect(page.locator('#panel')).toHaveClass(/is-studio/);
  await expect(page.locator('button.back-btn')).toHaveAttribute('aria-label', 'Back to looks');

  await page.locator('button.back-btn').click();
  await expect(home).toBeVisible();
  await expect(page.locator('#panel')).not.toHaveClass(/is-studio/);

  await page.locator('button.app-btn').click();
  await expect(app).toBeVisible();
  await expect(home).toBeHidden();
  await page.locator('button.back-btn').click();
  await expect(home).toBeVisible();
});

test('closing the menu and opening it again lands on Home', async ({ page }) => {
  await page.locator('button.burger').click();
  await page.locator('button.customise-btn').click();
  await page.locator('.studio-nav-item[data-section=effects]').click();
  await page.locator('button.close-btn').click();
  await page.locator('button.burger').click();
  await expect(page.locator('#view-home')).toBeVisible();
  await expect(page.locator('#view-studio')).toBeHidden();
  // Customise opens on the section used last.
  await page.locator('button.customise-btn').click();
  await expect(page.locator('.studio-nav-item[data-section=effects]')).toHaveAttribute(
    'aria-current',
    'page',
  );
});
