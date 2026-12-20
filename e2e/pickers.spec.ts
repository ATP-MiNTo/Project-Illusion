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

test('the Swivel tile shows for the cube only, in Effects', async ({ page }) => {
  await seedSettings(page);
  await page.goto('/');
  await openMenu(page);
  await page.locator('button.customise-btn').click();
  const spin = page.locator('#studio-effects #cube-spin');

  await objectTile(page, 'cube').click();
  await page.locator('.studio-nav-item[data-section=effects]').click();
  await expect(page.locator('#studio-effects')).toBeVisible();
  await expect(spin).toBeAttached();
  await expect(spin.locator('xpath=ancestor::label')).toBeVisible();
  await expect(page.locator('#studio-motion #cube-spin')).toHaveCount(0);
  await expect(page.locator('#studio-shape #cube-spin')).toHaveCount(0);

  await page.locator('.studio-nav-item[data-section=shape]').click();
  await objectTile(page, 'square').click();
  await page.locator('.studio-nav-item[data-section=effects]').click();
  await expect(spin.locator('xpath=ancestor::label')).toBeHidden();
});

test('the direction button sits in Motion, Object half, and turns each shape both ways', async ({
  page,
}) => {
  await seedSettings(page);
  await page.goto('/');
  await openMenu(page);
  await page.locator('button.customise-btn').click();
  await objectTile(page, 'cube').click();
  await page.locator('.studio-nav-item[data-section=motion]').click();

  const rotation = page.locator('#studio-motion #spin-direction');
  await expect(rotation).toBeVisible();
  await expect(rotation).toContainText('Swivel');
  await expect(page.locator('#studio-scene #spin-direction')).toHaveCount(0);

  // The cube turns only while Swivel (in Effects) is on.
  await page.locator('.studio-nav-item[data-section=effects]').click();
  const spin = page.locator('#studio-effects #cube-spin');
  if (!(await spin.isChecked())) await spin.locator('xpath=ancestor::label').click();
  await page.locator('.studio-nav-item[data-section=motion]').click();
  await expect(rotation).toBeEnabled();
  await expect(rotation).toContainText('Left to right');
  await rotation.click();
  await expect(rotation).toContainText('Right to left');
  await rotation.click();
  await expect(rotation).toContainText('Left to right');

  await page.locator('.studio-nav-item[data-section=shape]').click();
  await objectTile(page, 'triangle').click();
  await page.locator('.studio-nav-item[data-section=motion]').click();
  await expect(rotation).toBeEnabled();
  await expect(rotation).toContainText('Wheel');
  await expect(rotation).toContainText('Clockwise');
  await rotation.click();
  await expect(rotation).toContainText('Counter-clockwise');
});

test('the Wheel tile shows for the wheel shapes only, and turns the direction button off', async ({
  page,
}) => {
  await seedSettings(page);
  await page.goto('/');
  await openMenu(page);
  await page.locator('button.customise-btn').click();
  const wheelLabel = page.locator('#studio-effects #wheel-spin').locator('xpath=ancestor::label');

  for (const id of ['triangle', 'square', 'pentagon', 'cube', 'rhombus', 'mobius']) {
    await page.locator('.studio-nav-item[data-section=shape]').click();
    await objectTile(page, id).click();
    await page.locator('.studio-nav-item[data-section=effects]').click();
    if (['triangle', 'square', 'pentagon'].includes(id)) {
      await expect(wheelLabel).toBeVisible();
    } else {
      await expect(wheelLabel).toBeHidden();
    }
  }

  await page.locator('.studio-nav-item[data-section=shape]').click();
  await objectTile(page, 'triangle').click();
  await page.locator('.studio-nav-item[data-section=effects]').click();
  const wheel = page.locator('#studio-effects #wheel-spin');
  await expect(wheel).toBeChecked();
  await wheelLabel.click();
  await expect(wheel).not.toBeChecked();
  await page.locator('.studio-nav-item[data-section=motion]').click();
  await expect(page.locator('#studio-motion #spin-direction')).toBeDisabled();
  await page.locator('.studio-nav-item[data-section=effects]').click();
  await wheelLabel.click();
  await page.locator('.studio-nav-item[data-section=motion]').click();
  await expect(page.locator('#studio-motion #spin-direction')).toBeEnabled();
});

test('the background Direction sits in Motion, Background half, not in Scene', async ({ page }) => {
  await seedSettings(page);
  await page.goto('/');
  await openMenu(page);
  await page.locator('button.customise-btn').click();
  await page.locator('.studio-nav-item[data-section=scene]').click();
  await expect(page.locator('#studio-scene')).toBeVisible();
  await expect(page.locator('#studio-scene button.wide-btn', { hasText: 'Direction' })).toHaveCount(
    0,
  );

  await page.locator('.studio-nav-item[data-section=motion]').click();
  await page
    .locator('#studio-motion [aria-label="Motion for"] button.segment', { hasText: 'Background' })
    .click();
  const direction = page.locator('#studio-motion button.wide-btn:not(#spin-direction)', {
    hasText: 'Direction',
  });
  await expect(direction).toBeVisible();
  await expect(page.locator('#studio-motion #spin-direction')).toBeHidden();
  if (await direction.isEnabled()) {
    const before = await direction.textContent();
    await direction.click();
    await expect(direction).not.toHaveText(before ?? '');
  }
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
