import { expect, seedSettings, test } from './fixtures.ts';
import type { Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await seedSettings(page);
  await page.goto('/');
  await page.locator('button.burger').click();
});

const cards = (page: Page) => page.locator('#view-home .look-card');
const card = (page: Page, name: string) => page.locator('#view-home .look-open', { hasText: name });

test('Home shows the look cards and the active one follows a click', async ({ page }) => {
  // No looks saved yet: the four starters show.
  await expect(cards(page)).toHaveCount(4);
  await expect(page.locator('#view-home .look-open[aria-pressed=true]')).toHaveCount(0);

  await card(page, 'Sunday').click();
  await expect(card(page, 'Sunday')).toHaveAttribute('aria-pressed', 'true');

  await card(page, 'Focus').click();
  await expect(card(page, 'Focus')).toHaveAttribute('aria-pressed', 'true');
  await expect(card(page, 'Sunday')).toHaveAttribute('aria-pressed', 'false');
});

test('Save as a look adds a card, Escape cancels the name and Enter saves it', async ({ page }) => {
  await card(page, 'Sunday').click();
  const open = page.locator('button.save-look-btn');
  const name = page.locator('#look-name');

  await open.click();
  await name.fill('Never saved');
  await name.press('Escape');
  await expect(name).toBeHidden();
  // Escape cancelled the name; the menu stays open.
  await expect(page.locator('#panel')).not.toHaveAttribute('inert', '');
  await expect(cards(page)).toHaveCount(4);

  await open.click();
  await name.fill('My look');
  await name.press('Enter');
  await expect(cards(page)).toHaveCount(5);
  // Two looks hold the same fields now; the first one stays the marked one.
  await expect(card(page, 'My look')).toBeVisible();
  await expect(card(page, 'Sunday')).toHaveAttribute('aria-pressed', 'true');

  // It was saved: a reload keeps it.
  await page.reload();
  await page.locator('button.burger').click();
  await expect(cards(page)).toHaveCount(5);
});

test('Surprise me changes the object or the background', async ({ page }) => {
  await card(page, 'Graphite').click();
  await expect(card(page, 'Graphite')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('button.surprise-btn').click();
  await expect(card(page, 'Graphite')).toHaveAttribute('aria-pressed', 'false');
});

test('pointing at an effect tile tries it, leaving restores it and a click keeps it', async ({
  page,
}) => {
  await page.locator('button.customise-btn').click();
  await page.locator('.studio-nav-item[data-section=effects]').click();
  const tile = page.locator('label.effect-tile:has(#white-dwarf)');
  const input = page.locator('#white-dwarf');
  const note = page.locator('.try-note');

  await expect(input).not.toBeChecked();
  await tile.hover();
  await expect(note).toHaveText('Trying White dwarf. Click to keep it.');
  await expect(tile).toHaveClass(/is-trying/);
  // The switch keeps showing the saved value while the scene tries the other one.
  await expect(input).not.toBeChecked();

  await page.mouse.move(900, 600);
  await expect(note).toHaveText('');
  await expect(tile).not.toHaveClass(/is-trying/);
  await expect(input).not.toBeChecked();

  await tile.hover();
  await expect(note).toHaveText('Trying White dwarf. Click to keep it.');
  await tile.click();
  await expect(input).toBeChecked();
  await expect(note).toHaveText('');
  await page.mouse.move(900, 600);
  await expect(input).toBeChecked();

  // The kept value was saved.
  await page.reload();
  await page.locator('button.burger').click();
  await page.locator('button.customise-btn').click();
  await page.locator('.studio-nav-item[data-section=effects]').click();
  await expect(page.locator('#white-dwarf')).toBeChecked();
});

test('a try is restored when the section changes or the menu closes', async ({ page }) => {
  await page.locator('button.customise-btn').click();
  await page.locator('.studio-nav-item[data-section=effects]').click();
  const tile = page.locator('label.effect-tile:has(#gravity)');
  await tile.hover();
  await expect(tile).toHaveClass(/is-trying/);
  await page.locator('.studio-nav-item[data-section=shape]').click();
  await expect(page.locator('.try-note')).toHaveText('');
  await page.locator('.studio-nav-item[data-section=effects]').click();
  await expect(page.locator('#gravity')).not.toBeChecked();

  await tile.hover();
  await expect(tile).toHaveClass(/is-trying/);
  await page.keyboard.press('Escape');
  await expect(page.locator('#panel')).toHaveAttribute('inert', '');
  await page.locator('button.burger').click();
  await page.locator('button.customise-btn').click();
  await expect(page.locator('#gravity')).not.toBeChecked();
  await expect(page.locator('.try-note')).toHaveText('');
});

test('the Customise list switches sections and the target switch swaps the halves', async ({
  page,
}) => {
  await page.locator('button.customise-btn').click();
  for (const section of ['shape', 'scene', 'colour', 'motion', 'effects', 'reactions', 'sound']) {
    await page.locator(`.studio-nav-item[data-section=${section}]`).click();
    await expect(page.locator(`#studio-${section}`)).toBeVisible();
    await expect(page.locator(`.studio-nav-item[data-section=${section}]`)).toHaveAttribute(
      'aria-current',
      'page',
    );
  }
  await page.locator('.studio-nav-item[data-section=effects]').click();
  await expect(page.locator('#breathe-object')).toBeVisible();
  await expect(page.locator('#breathe-background')).toBeHidden();
  await page.getByRole('button', { name: 'Background', exact: true }).click();
  await expect(page.locator('#breathe-background')).toBeVisible();
  await expect(page.locator('#breathe-object')).toBeHidden();
});

test('Escape closes the menu from the studio', async ({ page }) => {
  await page.locator('button.customise-btn').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#panel')).toHaveAttribute('inert', '');
});
