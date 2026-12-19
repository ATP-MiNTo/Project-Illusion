import { expect, seedSettings, test } from './fixtures.ts';
import type { Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await seedSettings(page);
  await page.goto('/');
  await page.locator('button.burger').click();
});

const cards = (page: Page) => page.locator('#view-home .look-card');
const sizeSlider = (page: Page) => page.locator('#view-home input[type=range]').first();
const card = (page: Page, name: string) => page.locator('#view-home .look-open', { hasText: name });

test('Home shows the preset cards and the active one follows a click', async ({ page }) => {
  // No looks saved yet: the four starters show.
  await expect(cards(page)).toHaveCount(4);
  await expect(page.locator('#view-home .look-open[aria-pressed=true]')).toHaveCount(0);

  await card(page, 'Sunday').click();
  await expect(card(page, 'Sunday')).toHaveAttribute('aria-pressed', 'true');

  await card(page, 'Focus').click();
  await expect(card(page, 'Focus')).toHaveAttribute('aria-pressed', 'true');
  await expect(card(page, 'Sunday')).toHaveAttribute('aria-pressed', 'false');
});

test('Save as new preset is off while the look equals a saved preset and on after a change', async ({
  page,
}) => {
  await card(page, 'Sunday').click();
  await page.locator('button.customise-btn').click();
  await expect(page.locator('button.save-look-btn')).toBeDisabled();
  await page.locator('button.back-btn').click();
  await sizeSlider(page).press('ArrowRight');
  await page.locator('button.customise-btn').click();
  await expect(page.locator('button.save-look-btn')).toBeEnabled();
});

test('Save as new preset in Customise adds a card, Escape cancels the name and Enter saves it', async ({
  page,
}) => {
  await card(page, 'Sunday').click();
  // Home has no save box any more.
  await expect(page.locator('#view-home button.save-look-btn')).toHaveCount(0);
  // Sunday is saved as it is: a small change makes the look new.
  await sizeSlider(page).press('ArrowRight');
  await page.locator('button.customise-btn').click();
  const open = page.locator('button.save-look-btn');
  const name = page.locator('#look-name');

  await open.click();
  await name.fill('Never saved');
  await name.press('Escape');
  await expect(name).toBeHidden();
  await expect(open).toBeFocused();
  // Escape cancelled the name; the menu stays open.
  await expect(page.locator('#panel')).not.toHaveAttribute('inert', '');

  // The button is in the header and stays under every section; the name row is under the header.
  await page.locator('.studio-nav-item[data-section=sound]').click();
  await expect(open).toBeVisible();
  await open.click();
  await name.fill('My preset');
  await name.press('Enter');
  await expect(page.locator('.save-status')).toHaveText('Saved as My preset.');
  // The look is now a saved preset, so the button turns off.
  await expect(open).toBeDisabled();
  await expect(page.locator('.panel-header button.save-look-btn')).toBeVisible();

  // It only added a preset: the current settings did not change.
  await page.locator('button.back-btn').click();
  await expect(cards(page)).toHaveCount(5);
  await expect(card(page, 'My preset')).toBeVisible();

  // It was saved: a reload keeps it.
  await page.reload();
  await page.locator('button.burger').click();
  await expect(cards(page)).toHaveCount(5);
});

test('Home has no visible confirmation text after a click or Random', async ({ page }) => {
  await card(page, 'Sunday').click();
  await page.locator('button.surprise-btn').click();
  await expect(page.locator('#view-home')).not.toContainText('Applied');
  await expect(page.locator('#view-home')).not.toContainText('Surprise!');
  await expect(page.locator('#view-home')).not.toContainText('Surprise me');
});

test('Random changes the object or the background', async ({ page }) => {
  await expect(page.locator('button.surprise-btn')).toHaveText('Random');
  await card(page, 'Graphite').click();
  await expect(card(page, 'Graphite')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('button.surprise-btn').click();
  await expect(card(page, 'Graphite')).toHaveAttribute('aria-pressed', 'false');
});

test('deleting a starter preset asks first, removes the card and stays gone after a reload', async ({
  page,
}) => {
  await expect(page.locator('#view-home')).toContainText('Presets');
  await expect(cards(page)).toHaveCount(4);
  const del = page.getByRole('button', { name: 'Delete Sunday' });
  await del.focus();
  await expect(del).toBeVisible();

  // Cancel keeps it.
  await del.click();
  const dialog = page.locator('dialog.confirm-dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(cards(page)).toHaveCount(4);
  // The menu stayed open behind the dialog.
  await expect(page.locator('#panel')).not.toHaveAttribute('inert', '');

  await del.click();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(cards(page)).toHaveCount(3);
  await expect(card(page, 'Sunday')).toHaveCount(0);

  await page.reload();
  await page.locator('button.burger').click();
  await expect(cards(page)).toHaveCount(3);
  await expect(card(page, 'Sunday')).toHaveCount(0);
});

test('deleting every preset stores an empty list and the starters do not come back', async ({
  page,
}) => {
  for (let left = 4; left > 0; left -= 1) {
    await expect(cards(page)).toHaveCount(left);
    await page.locator('#view-home .look-delete').first().click();
    await page
      .locator('dialog.confirm-dialog')
      .getByRole('button', { name: 'Delete', exact: true })
      .click();
  }
  await expect(cards(page)).toHaveCount(0);
  await expect(page.getByText('No presets. Save one in Customise.')).toBeVisible();
  const stored = await page.evaluate(() => window.localStorage.getItem('project-illusion:looks'));
  expect(JSON.parse(stored ?? 'null')).toEqual({ version: 1, looks: [] });

  await page.reload();
  await page.locator('button.burger').click();
  await expect(cards(page)).toHaveCount(0);
});

test('under reduced motion pointing at a preset card does not play it', async ({ page }) => {
  const sunday = page.locator('#view-home .look-card', { hasText: 'Sunday' });
  await sunday.locator('.look-open').hover();
  await page.waitForTimeout(300);
  await expect(sunday).not.toHaveClass(/is-live/);
});

test.describe('with motion allowed', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('pointing at a preset card plays it live and leaving stops it', async ({ page }) => {
    const sunday = page.locator('#view-home .look-card', { hasText: 'Sunday' });
    await expect(sunday).not.toHaveClass(/is-live/);
    await sunday.locator('.look-open').hover();
    await expect(sunday).toHaveClass(/is-live/);
    await expect(sunday.locator('canvas.tile-live')).toBeVisible();
    // One live card at a time.
    await page.locator('#view-home .look-card', { hasText: 'Focus' }).locator('.look-open').hover();
    await expect(sunday).not.toHaveClass(/is-live/);
    await expect(page.locator('#view-home .look-card.is-live')).toHaveCount(1);
    await page.mouse.move(900, 700);
    await expect(page.locator('#view-home .look-card.is-live')).toHaveCount(0);
  });
});

test('the bubble position picker selects by click and arrow keys and survives a reload', async ({
  page,
}) => {
  await page.locator('button.customise-btn').click();
  await page.locator('.studio-nav-item[data-section=sound]').click();
  await page.locator('#show-bubble').check({ force: true });
  const group = page.getByRole('radiogroup', { name: 'Position' });
  await expect(group.getByRole('radio')).toHaveCount(6);
  const dot = (label: string) => group.getByRole('radio', { name: label, exact: true });

  await dot('Bottom left').click();
  await expect(dot('Bottom left')).toHaveAttribute('aria-checked', 'true');
  await expect(dot('Top left')).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('ArrowRight');
  await expect(dot('Bottom centre')).toHaveAttribute('aria-checked', 'true');
  await expect(dot('Bottom centre')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(dot('Top centre')).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('End');
  await expect(dot('Bottom right')).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Home');
  await expect(dot('Top left')).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(dot('Top right')).toHaveAttribute('aria-checked', 'true');

  await page.reload();
  await page.locator('button.burger').click();
  await page.locator('button.customise-btn').click();
  await page.locator('.studio-nav-item[data-section=sound]').click();
  await expect(dot('Top right')).toHaveAttribute('aria-checked', 'true');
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
  for (const section of [
    'shape',
    'scene',
    'colour',
    'motion',
    'effects',
    'reactions',
    'sound',
    'advanced',
  ]) {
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
