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

test('opening the menu lands on Home with the presets, and Customise reaches Advanced', async ({
  page,
}) => {
  await page.locator('button.burger').click();
  const home = page.locator('#view-home');
  const studio = page.locator('#view-studio');
  await expect(home).toBeVisible();
  await expect(studio).toBeHidden();

  await page.locator('button.customise-btn').click();
  await expect(studio).toBeVisible();
  await expect(home).toBeHidden();
  await expect(page.locator('#panel')).toHaveClass(/is-studio/);
  await expect(page.locator('button.back-btn')).toHaveAttribute('aria-label', 'Back to presets');

  await page.locator('button.back-btn').click();
  await expect(home).toBeVisible();
  await expect(page.locator('#panel')).not.toHaveClass(/is-studio/);

  // The gear is gone: the app settings are the last Customise section.
  await expect(page.locator('button.app-btn')).toHaveCount(0);
  await page.locator('button.customise-btn').click();
  await page.locator('.studio-nav-item[data-section=advanced]').click();
  const advanced = page.locator('#studio-advanced');
  await expect(advanced).toBeVisible();
  await expect(advanced.getByRole('heading', { name: 'Menu' })).toBeVisible();
  await expect(advanced.getByRole('heading', { name: 'Performance' })).toBeVisible();
  await expect(advanced.getByText('Updates come with the desktop app.')).toBeVisible();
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
