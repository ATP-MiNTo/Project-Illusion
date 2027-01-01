import { expect, seedSettings, test } from './fixtures.ts';
import type { Page } from '@playwright/test';

// A slow machine must draw these in time: a small window and a fixed, light quality.
test.use({ viewport: { width: 900, height: 640 } });
test.describe.configure({ timeout: 90_000 });

test.beforeEach(async ({ page }) => {
  await seedSettings(page, { version: 1, settings: { quality: 'medium' } });
  await page.goto('/');
  await page.locator('button.burger').click();
});

const cards = (page: Page) => page.locator('#view-home .look-card');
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

test('Save as new preset asks for a name, shows what it saves and adds a card', async ({
  page,
}) => {
  await card(page, 'Sunday').click();
  // Home has no save box.
  await expect(page.locator('#view-home button.save-new-btn')).toHaveCount(0);
  await page.locator('button.customise-btn').click();
  await page.locator('.shell-nav-item[data-page=presets]').click();
  const open = page.locator('button.save-new-btn');
  const dialog = page.locator('dialog.preset-dialog');
  const name = dialog.getByRole('textbox', { name: 'Preset name' });
  const save = dialog.getByRole('button', { name: 'Save' });
  const summary = dialog.getByRole('region', { name: 'What will be saved' });

  await open.click();
  await expect(name).toBeFocused();
  await expect(save).toBeDisabled();
  await expect(summary.locator('dt')).toHaveCount(9);
  await dialog.getByRole('button', { name: 'Every setting' }).click();
  await expect(summary).toContainText('Performance');
  await name.fill('Never saved');
  await name.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
  // Escape closed the dialog only; the menu stays open.
  await expect(page.locator('#panel')).not.toHaveAttribute('inert', '');

  await open.click();
  await name.fill('Sunday');
  await name.press('Enter');
  // A name in use is told apart.
  await expect(page.locator('#page-presets [role=status]').last()).toHaveText(
    'Saved as Sunday (2).',
  );

  // It only added a preset: the settings did not change, and a reload keeps it.
  await page.locator('button.back-btn').click();
  await expect(cards(page)).toHaveCount(5);
  await page.reload();
  await page.locator('button.burger').click();
  await expect(cards(page)).toHaveCount(5);
});

test('a preset of every setting puts every setting back', async ({ page }) => {
  await page.locator('button.customise-btn').click();
  await page.locator('.shell-nav-item[data-page=effects]').click();
  await page.locator('label.effect-tile:has(#cursor-reactions)').click();
  const cursor = await page.locator('#cursor-reactions').isChecked();
  await page.locator('.shell-nav-item[data-page=performance]').click();
  await page
    .getByRole('group', { name: 'Quality' })
    .getByRole('button', { name: 'Low', exact: true })
    .click();
  await page.locator('.shell-nav-item[data-page=presets]').click();
  await page.locator('button.save-new-btn').click();
  const dialog = page.locator('dialog.preset-dialog');
  await dialog.getByRole('button', { name: 'Every setting' }).click();
  await dialog.getByRole('textbox', { name: 'Preset name' }).fill('All of it');
  await dialog.getByRole('button', { name: 'Save' }).click();
  const mine = page.locator('#page-presets .look-open', { hasText: 'All of it' });
  await expect(mine).toContainText('Every setting');
  await expect(mine).toHaveAttribute('aria-current', 'true');

  await page.locator('.shell-nav-item[data-page=effects]').click();
  await page.locator('label.effect-tile:has(#cursor-reactions)').click();
  await page.locator('.shell-nav-item[data-page=performance]').click();
  await page
    .getByRole('group', { name: 'Quality' })
    .getByRole('button', { name: 'Medium', exact: true })
    .click();
  await page.locator('.shell-nav-item[data-page=presets]').click();
  await expect(mine).not.toHaveAttribute('aria-current', 'true');
  await mine.click();
  await expect(mine).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('#cursor-reactions')).toBeChecked({ checked: cursor });
  await expect(page.locator('#page-performance button.segment[aria-pressed=true]')).toHaveText(
    'Low',
  );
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
    await page.mouse.move(880, 620);
    await expect(page.locator('#view-home .look-card.is-live')).toHaveCount(0);
  });
});

test('the bubble position picker selects by click and arrow keys and survives a reload', async ({
  page,
}) => {
  await page.locator('button.customise-btn').click();
  await page.locator('.shell-nav-item[data-page=general]').click();
  await page.locator('#show-bubble').check({ force: true });
  const group = page.getByRole('group', { name: 'Position' });
  await expect(group.getByRole('button')).toHaveCount(6);
  const dot = (label: string) => group.getByRole('button', { name: label, exact: true });

  await dot('Bottom left').click();
  await expect(dot('Bottom left')).toHaveAttribute('aria-pressed', 'true');
  await expect(dot('Top left')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('ArrowRight');
  await expect(dot('Bottom centre')).toHaveAttribute('aria-pressed', 'true');
  await expect(dot('Bottom centre')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(dot('Top centre')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(dot('Top right')).toHaveAttribute('aria-pressed', 'true');

  await page.reload();
  await page.locator('button.burger').click();
  await page.locator('button.customise-btn').click();
  await page.locator('.shell-nav-item[data-page=general]').click();
  await expect(dot('Top right')).toHaveAttribute('aria-pressed', 'true');
});

test('a segmented control follows a drag and applies on release', async ({ page }) => {
  await page.locator('button.customise-btn').click();
  const group = page.getByRole('group', { name: 'Colour for' });
  const item = (name: string) => group.getByRole('button', { name, exact: true });
  await expect(item('Both')).toHaveAttribute('aria-pressed', 'true');
  const from = await item('Both').boundingBox();
  const to = await item('Object').boundingBox();
  if (!from || !to) throw new Error('no segments');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  // Nothing is applied while the drag is under way.
  await expect(item('Both')).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.up();
  await expect(item('Object')).toHaveAttribute('aria-pressed', 'true');
  await expect(item('Both')).toHaveAttribute('aria-pressed', 'false');
});

test('pointing at an effect tile tries it, leaving restores it and a click keeps it', async ({
  page,
}) => {
  await page.locator('button.customise-btn').click();
  await page.locator('.shell-nav-item[data-page=effects]').click();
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
  await page.locator('.shell-nav-item[data-page=effects]').click();
  await expect(page.locator('#white-dwarf')).toBeChecked();
});

test('a try is restored when the section changes or the menu closes', async ({ page }) => {
  await page.locator('button.customise-btn').click();
  await page.locator('.shell-nav-item[data-page=effects]').click();
  const tile = page.locator('label.effect-tile:has(#gravity)');
  await tile.hover();
  await expect(tile).toHaveClass(/is-trying/);
  await page.locator('.shell-nav-item[data-page=look]').click();
  await expect(page.locator('.try-note')).toHaveText('');
  await page.locator('.shell-nav-item[data-page=effects]').click();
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

test('the Customise list switches pages and the target switch swaps the halves', async ({
  page,
}) => {
  await page.locator('button.customise-btn').click();
  for (const id of ['presets', 'look', 'motion', 'effects', 'general', 'performance']) {
    await page.locator(`.shell-nav-item[data-page=${id}]`).click();
    await expect(page.locator(`#page-${id}`)).toBeVisible();
    await expect(page.locator('.shell-page:visible')).toHaveCount(1);
    await expect(page.locator(`.shell-nav-item[data-page=${id}]`)).toHaveAttribute(
      'aria-current',
      'page',
    );
  }
  await page.locator('.shell-nav-item[data-page=effects]').click();
  await expect(page.locator('#breathe-object')).toBeVisible();
  await expect(page.locator('#breathe-background')).toBeHidden();
  await page
    .locator('#page-effects')
    .getByRole('button', { name: 'Background', exact: true })
    .click();
  await expect(page.locator('#breathe-background')).toBeVisible();
  await expect(page.locator('#breathe-object')).toBeHidden();
});

test('Escape closes the menu from Customise', async ({ page }) => {
  await page.locator('button.customise-btn').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#panel')).toHaveAttribute('inert', '');
});
