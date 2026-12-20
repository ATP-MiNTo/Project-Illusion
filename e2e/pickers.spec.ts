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

test('the Spin switch shows for the cube only, on the Motion page', async ({ page }) => {
  await seedSettings(page);
  await page.goto('/');
  await openMenu(page);
  await page.locator('button.customise-btn').click();
  const spin = page.locator('#studio-motion #cube-spin');

  await objectTile(page, 'cube').click();
  await page.locator('.studio-nav-item[data-section=motion]').click();
  await expect(page.locator('#studio-motion')).toBeVisible();
  await expect(spin).toBeVisible();
  await expect(page.locator('#studio-shape #cube-spin')).toHaveCount(0);

  await page.locator('.studio-nav-item[data-section=shape]').click();
  await objectTile(page, 'square').click();
  await page.locator('.studio-nav-item[data-section=motion]').click();
  await expect(spin).toBeHidden();
});

test('the Rotation button sits on the Motion page and turns the cube both ways', async ({
  page,
}) => {
  await seedSettings(page);
  await page.goto('/');
  await openMenu(page);
  await page.locator('button.customise-btn').click();
  await objectTile(page, 'cube').click();
  await page.locator('.studio-nav-item[data-section=motion]').click();

  const rotation = page.locator('#studio-motion button.wide-btn', { hasText: 'Rotation' });
  await expect(rotation).toBeVisible();
  await expect(page.locator('#studio-scene button.wide-btn', { hasText: 'Rotation' })).toHaveCount(
    0,
  );

  const spin = page.locator('#studio-motion #cube-spin');
  if (!(await spin.isChecked())) await spin.locator('xpath=ancestor::label').click();
  await expect(rotation).toBeEnabled();
  await expect(rotation).toContainText('Left to right');
  await rotation.click();
  await expect(rotation).toContainText('Right to left');
  await rotation.click();
  await expect(rotation).toContainText('Left to right');
});

// Own describe: the project default is reduced motion, which (rightly) keeps every preview still.
test.describe('hover preview with motion allowed', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('hovering a Scene tile in Customise animates its live canvas', async ({ page }) => {
    test.slow();
    await seedSettings(page);
    await page.goto('/');
    await openMenu(page);
    await page.locator('button.customise-btn').click();
    await page.locator('.studio-nav-item[data-section=scene]').click();
    const tile = page.locator('button.tile[data-id="moire"]');
    await expect(tile).toBeVisible();
    await tile.scrollIntoViewIfNeeded();
    await tile.hover();
    const live = tile.locator('canvas.tile-live');
    await expect(live).toBeVisible();
    const sample = (): Promise<string> =>
      live.evaluate((c) => {
        const canvas = c as HTMLCanvasElement;
        const ctx = canvas.getContext('2d');
        return ctx ? canvas.toDataURL() : '';
      });
    // The first live frame replaces the still image; then it must keep changing.
    await page.waitForTimeout(700);
    const first = await sample();
    await expect
      .poll(async () => (await sample()) !== first, { timeout: 5000, intervals: [250] })
      .toBe(true);
  });
});
