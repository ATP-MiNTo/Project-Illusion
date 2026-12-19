import { expect, seedSettings, test } from './fixtures.ts';
import type { Page } from '@playwright/test';

async function openMenu(page: Page): Promise<void> {
  await page.locator('button.burger').click();
  await expect(page.locator('#panel')).not.toHaveAttribute('inert', '');
}

const objectTile = (page: Page, id: string) =>
  page.locator(`[role=radiogroup][aria-label="Object"] button.tile[data-id="${id}"]`);

test('picking an object marks its tile and survives a reload', async ({ page }) => {
  await seedSettings(page);
  await page.goto('/');
  await openMenu(page);
  await page.locator('button.customise-btn').click();
  await expect(objectTile(page, 'triangle')).toHaveAttribute('aria-checked', 'true');

  await objectTile(page, 'pentagon').click();
  await expect(objectTile(page, 'pentagon')).toHaveAttribute('aria-checked', 'true');
  await expect(objectTile(page, 'triangle')).toHaveAttribute('aria-checked', 'false');

  await page.reload();
  await openMenu(page);
  await page.locator('button.customise-btn').click();
  await expect(objectTile(page, 'pentagon')).toHaveAttribute('aria-checked', 'true');
});

test('the Spin switch shows for the cube only', async ({ page }) => {
  await seedSettings(page);
  await page.goto('/');
  await openMenu(page);
  const spin = page.locator('#cube-spin');
  await page.locator('button.customise-btn').click();

  await objectTile(page, 'cube').click();
  await expect(spin).toBeVisible();

  await objectTile(page, 'square').click();
  await expect(spin).toBeHidden();
});
