import { expect, seedSettings, test } from './fixtures.ts';
import type { Page } from '@playwright/test';

// A slow machine must draw these in time: a small window and a fixed, light quality.
test.use({ viewport: { width: 900, height: 640 } });
test.describe.configure({ timeout: 90_000 });
const FIXED = { version: 1, settings: { quality: 'medium' } };

async function openMenu(page: Page): Promise<void> {
  await page.locator('button.burger').click();
  await expect(page.locator('#panel')).not.toHaveAttribute('inert', '');
}

const objectTile = (page: Page, id: string) =>
  page.locator(`[role=radiogroup][aria-label="Object"] button.tile[data-id="${id}"]`);

test('picking an object marks its tile and survives a reload', async ({ page }) => {
  await seedSettings(page, FIXED);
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
  await seedSettings(page, FIXED);
  await page.goto('/');
  await openMenu(page);
  await page.locator('button.customise-btn').click();
  const spin = page.locator('#page-effects #cube-spin');

  await objectTile(page, 'cube').click();
  await page.locator('.shell-nav-item[data-page=effects]').click();
  await expect(page.locator('#page-effects')).toBeVisible();
  await expect(spin).toBeAttached();
  await expect(spin.locator('xpath=ancestor::label')).toBeVisible();
  await expect(page.locator('#page-motion #cube-spin')).toHaveCount(0);
  await expect(page.locator('#page-look #cube-spin')).toHaveCount(0);

  await page.locator('.shell-nav-item[data-page=look]').click();
  await objectTile(page, 'square').click();
  await page.locator('.shell-nav-item[data-page=effects]').click();
  await expect(spin.locator('xpath=ancestor::label')).toBeHidden();
});

test('the direction button sits in Motion, Object half, and turns each shape both ways', async ({
  page,
}) => {
  await seedSettings(page, FIXED);
  await page.goto('/');
  await openMenu(page);
  await page.locator('button.customise-btn').click();
  await objectTile(page, 'cube').click();
  await page.locator('.shell-nav-item[data-page=motion]').click();

  const rotation = page.locator('#page-motion #spin-direction');
  await expect(rotation).toBeVisible();
  await expect(rotation).toContainText('Swivel');
  await expect(page.locator('#page-look #spin-direction')).toHaveCount(0);

  // The cube turns only while Swivel (in Effects) is on.
  await page.locator('.shell-nav-item[data-page=effects]').click();
  const spin = page.locator('#page-effects #cube-spin');
  if (!(await spin.isChecked())) await spin.locator('xpath=ancestor::label').click();
  await page.locator('.shell-nav-item[data-page=motion]').click();
  await expect(rotation.getByRole('button', { name: 'Left to right' })).toBeEnabled();
  const end = (name: string) => rotation.getByRole('button', { name, exact: true });
  await end('Right to left').click();
  await expect(end('Right to left')).toHaveAttribute('aria-pressed', 'true');
  await end('Left to right').click();
  await expect(end('Left to right')).toHaveAttribute('aria-pressed', 'true');

  await page.locator('.shell-nav-item[data-page=look]').click();
  await objectTile(page, 'triangle').click();
  await page.locator('.shell-nav-item[data-page=motion]').click();
  await expect(rotation).toContainText('Wheel');
  const turn = rotation.getByRole('button', { name: 'Counter-clockwise', exact: true });
  await expect(turn).toBeEnabled();
  await turn.click();
  await expect(turn).toHaveAttribute('aria-pressed', 'true');
});

test('the Wheel tile shows for the wheel shapes only, and turns the direction button off', async ({
  page,
}) => {
  await seedSettings(page, FIXED);
  await page.goto('/');
  await openMenu(page);
  await page.locator('button.customise-btn').click();
  const wheelLabel = page.locator('#page-effects #wheel-spin').locator('xpath=ancestor::label');

  for (const id of ['triangle', 'square', 'pentagon', 'cube', 'rhombus', 'mobius']) {
    await page.locator('.shell-nav-item[data-page=look]').click();
    await objectTile(page, id).click();
    await page.locator('.shell-nav-item[data-page=effects]').click();
    if (['triangle', 'square', 'pentagon'].includes(id)) {
      await expect(wheelLabel).toBeVisible();
    } else {
      await expect(wheelLabel).toBeHidden();
    }
  }

  await page.locator('.shell-nav-item[data-page=look]').click();
  await objectTile(page, 'triangle').click();
  await page.locator('.shell-nav-item[data-page=effects]').click();
  const wheel = page.locator('#page-effects #wheel-spin');
  await expect(wheel).toBeChecked();
  await wheelLabel.click();
  await expect(wheel).not.toBeChecked();
  await page.locator('.shell-nav-item[data-page=motion]').click();
  await expect(page.locator('#spin-direction button:disabled')).toHaveCount(2);
  await page.locator('.shell-nav-item[data-page=effects]').click();
  await wheelLabel.click();
  await page.locator('.shell-nav-item[data-page=motion]').click();
  await expect(page.locator('#spin-direction button:enabled')).toHaveCount(2);
});

test('the background Direction sits in Motion, Background half, not in Look', async ({ page }) => {
  await seedSettings(page, FIXED);
  await page.goto('/');
  await openMenu(page);
  await page.locator('button.customise-btn').click();
  await expect(page.locator('#page-look #background-direction')).toHaveCount(0);

  await page.locator('.shell-nav-item[data-page=motion]').click();
  await page
    .locator('#page-motion')
    .getByRole('button', { name: 'Background', exact: true })
    .click();
  const direction = page.locator('#page-motion #background-direction');
  await expect(direction).toBeVisible();
  await expect(direction).toContainText('Direction');
  await expect(page.locator('#page-motion #spin-direction')).toBeHidden();
  const other = direction.locator('button[aria-pressed=false]');
  if (await other.isEnabled()) {
    const name = await other.innerText();
    await other.click();
    await expect(direction.locator('button[aria-pressed=true]')).toHaveText(name);
  }
});

// Own describe: the project default is reduced motion, which (rightly) keeps every preview still.
test.describe('hover preview with motion allowed', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('hovering a Scene tile in Customise animates its live canvas', async ({ page }) => {
    test.slow();
    await seedSettings(page, FIXED);
    await page.goto('/');
    await openMenu(page);
    await page.locator('button.customise-btn').click();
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
