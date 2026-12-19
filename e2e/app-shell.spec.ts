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

test('the page toggle swaps the two menu pages and its label', async ({ page }) => {
  await page.locator('button.burger').click();
  const toggle = page.locator('button.page-toggle');
  const shapes = page.locator('#page-shapes');
  const motion = page.locator('#page-motion');

  await expect(shapes).toBeVisible();
  await expect(motion).toBeHidden();
  const before = await toggle.getAttribute('aria-label');
  expect(before).toBe('Show motion and effects');

  await toggle.click();
  await expect(motion).toBeVisible();
  await expect(shapes).toBeHidden();
  await expect(toggle).not.toHaveAttribute('aria-label', before ?? '');

  await toggle.click();
  await expect(shapes).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-label', before ?? '');
});
