import type { Page } from '@playwright/test';
import { stubDesktop } from './desktop-stub.ts';
import { expect, seedSettings, SETTINGS_KEY, test } from './fixtures.ts';

/** A small real GLB: one tetrahedron. */
function tetrahedron(): Buffer {
  const positions = new Float32Array([1, 1, 1, -1, -1, 1, -1, 1, -1, 1, -1, -1]);
  const indices = new Uint16Array([0, 1, 3, 0, 2, 1, 0, 3, 2, 1, 2, 3]);
  const bin = Buffer.concat([Buffer.from(positions.buffer), Buffer.from(indices.buffer)]);
  const json = JSON.stringify({
    asset: { version: '2.0' },
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, type: 'VEC3', count: 4 },
      { bufferView: 1, componentType: 5123, type: 'SCALAR', count: 12 },
    ],
    bufferViews: [
      { buffer: 0, byteLength: 48 },
      { buffer: 0, byteOffset: 48, byteLength: 24 },
    ],
    buffers: [{ byteLength: 72 }],
  });
  const text = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4, ' '));
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(28 + text.length + bin.length, 8);
  head.writeUInt32LE(text.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  const binHead = Buffer.alloc(8);
  binHead.writeUInt32LE(bin.length, 0);
  binHead.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, text, binHead, bin]);
}

const tiles = (page: Page) =>
  page.locator('[role=radiogroup][aria-label="Object"] button.tile[data-id^="model:"]');
const tile = (page: Page, name: string) =>
  page.locator('[role=radiogroup][aria-label="Object"]').getByRole('radio', { name, exact: true });
const dialog = (page: Page) => page.getByRole('dialog');
const nameField = (page: Page) => dialog(page).getByRole('textbox', { name: 'Object name' });
const save = (page: Page) => dialog(page).getByRole('button', { name: 'Save' });
const fileInput = (page: Page) => page.locator('#page-look input[type=file]');
const importButton = (page: Page) =>
  page.getByRole('button', { name: 'Import your own object', exact: true });
const menu = (page: Page) => page.getByRole('menu');
const savedObject = (page: Page) =>
  page.evaluate((key) => {
    const text = window.localStorage.getItem(key) ?? '{}';
    return (JSON.parse(text) as { settings?: { object?: string } }).settings?.object;
  }, SETTINGS_KEY);

async function openLook(page: Page): Promise<void> {
  await page.locator('button.burger').click();
  await expect(page.locator('#panel')).not.toHaveAttribute('inert', '');
  await page.locator('button.customise-btn').click();
  await expect(page.locator('#page-look')).toBeVisible();
}

const glbFile = { name: 'shape.glb', mimeType: 'model/gltf-binary', buffer: tetrahedron() };

// A slow machine must draw these in time: a small window, a fixed and light quality, a plain
// still background, and a long limit.
test.use({ viewport: { width: 900, height: 640 } });
test.describe.configure({ timeout: 150_000 });
const LIGHT = { quality: 'low', background: 'cafe', backgroundSpeed: 0, objectSpeed: 0 };

async function start(page: Page, settings: Record<string, unknown> = {}): Promise<void> {
  await seedSettings(page, { version: 1, settings: { ...LIGHT, ...settings } });
  await page.goto('/');
  await openLook(page);
}

async function reload(page: Page): Promise<void> {
  await page.reload();
  await openLook(page);
}

/** Picks the file, names the object and saves it. */
async function addObject(page: Page, name: string): Promise<void> {
  await fileInput(page).setInputFiles(glbFile);
  await nameField(page).fill(name);
  await save(page).click();
  await expect(dialog(page)).toHaveCount(0);
}

test('the import button sits right of the eye, also while the object is hidden', async ({
  page,
}) => {
  await start(page);
  const eye = page.getByRole('button', { name: /^(Hide|Show) object$/ });
  const button = importButton(page);
  const [left, right] = await Promise.all([eye.boundingBox(), button.boundingBox()]);
  if (!left || !right) throw new Error('no box');
  expect(right.x).toBeGreaterThanOrEqual(left.x + left.width);
  expect(right.x - (left.x + left.width)).toBeLessThan(16);
  expect(Math.abs(right.y - left.y)).toBeLessThan(2);
  await eye.click();
  await expect(button).toBeVisible();
  await expect(page.locator('[role=radiogroup][aria-label="Object"]')).toBeHidden();
});

test('nothing is stored until Save, and Cancel stores nothing', async ({ page }) => {
  await start(page);
  await fileInput(page).setInputFiles(glbFile);
  await expect(dialog(page)).toContainText('Add your object');
  await expect(dialog(page)).toContainText('The file passed the safety check. It has 4 triangles.');
  await expect(nameField(page)).toHaveValue('');
  await expect(nameField(page)).toHaveAttribute('placeholder', 'shape');
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(tiles(page)).toHaveCount(0);
  expect(await savedObject(page)).toBeUndefined();
  await reload(page);
  await expect(tiles(page)).toHaveCount(0);
});

test('saving an empty field uses the safe name, and an emptied rename keeps the name', async ({
  page,
}) => {
  await start(page);
  await fileInput(page).setInputFiles({ ...glbFile, name: 'def read().glb' });
  await expect(nameField(page)).toHaveValue('');
  await expect(nameField(page)).toHaveAttribute('placeholder', 'def_read');
  await save(page).click();
  await expect(tile(page, 'def_read')).toHaveAttribute('aria-checked', 'true');

  await tile(page, 'def_read').click({ button: 'right' });
  await menu(page).getByRole('menuitem', { name: 'Rename' }).click();
  await expect(nameField(page)).toHaveValue('def_read');
  await expect(dialog(page).getByRole('button')).toHaveText(['Cancel', 'Save']);
  await nameField(page).fill('');
  await save(page).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(tile(page, 'def_read')).toBeVisible();
});

test('two files give two tiles, which survive a reload and another window', async ({
  page,
  context,
}) => {
  await start(page);
  await addObject(page, 'First');
  await addObject(page, 'Second');
  await expect(tiles(page)).toHaveCount(2);
  await expect(tile(page, 'Second')).toHaveAttribute('aria-checked', 'true');
  await expect(tile(page, 'First')).toHaveAttribute(
    'title',
    'First. Right-click to rename or delete.',
  );
  await reload(page);
  await expect(tiles(page)).toHaveCount(2);
  await expect(tiles(page).first()).toHaveAccessibleName('First');
  await expect(tile(page, 'Second')).toHaveAttribute('aria-checked', 'true');

  // The arrow keys move the choice, into and out of your own objects.
  await tile(page, 'Second').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(tile(page, 'First')).toBeFocused();
  await expect(tile(page, 'First')).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(tile(page, 'Second')).toHaveAttribute('aria-checked', 'true');

  const other = await context.newPage();
  await other.goto('/');
  await openLook(other);
  await expect(tiles(other)).toHaveCount(2);
  await tile(page, 'First').click({ button: 'right' });
  await menu(page).getByRole('menuitem', { name: 'Rename' }).click();
  await nameField(page).fill('Glow bug');
  await nameField(page).press('Enter');
  await expect(tile(page, 'Glow bug')).toBeFocused();
  await expect(tile(other, 'Glow bug')).toBeVisible();
  await addObject(page, 'Third');
  await expect(tiles(other)).toHaveCount(3);
  await other.close();
});

test('right-click renames and deletes without choosing the tile', async ({ page }) => {
  await start(page);
  await addObject(page, 'First');
  await addObject(page, 'Second');

  // Only your own objects have the menu.
  await tile(page, 'Cube').click({ button: 'right' });
  await expect(menu(page)).toHaveCount(0);

  await tile(page, 'First').click({ button: 'right' });
  await expect(menu(page).getByRole('menuitem')).toHaveText(['Rename', 'Delete']);
  await expect(menu(page).getByRole('menuitem', { name: 'Rename' })).toBeFocused();
  await expect(tile(page, 'Second')).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(menu(page).getByRole('menuitem', { name: 'Delete' })).toBeFocused();
  await page.keyboard.press('Home');
  await page.keyboard.press('End');
  await expect(menu(page).getByRole('menuitem', { name: 'Delete' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await expect(tile(page, 'First')).toBeFocused();
  await expect(page.locator('#panel')).not.toHaveAttribute('inert', '');

  // A click elsewhere in the panel closes the menu only.
  await tile(page, 'First').click({ button: 'right' });
  await page.locator('#shape-heading').click();
  await expect(menu(page)).toHaveCount(0);
  await expect(page.locator('#panel')).not.toHaveAttribute('inert', '');

  await tile(page, 'First').click({ button: 'right' });
  await menu(page).getByRole('menuitem', { name: 'Delete' }).click();
  await expect(dialog(page)).toContainText('Delete First?');
  await expect(dialog(page).getByRole('button', { name: 'Cancel' })).toBeFocused();
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(tile(page, 'First')).toBeFocused();
  await tile(page, 'First').click({ button: 'right' });
  await menu(page).getByRole('menuitem', { name: 'Delete' }).click();
  await dialog(page).getByRole('button', { name: 'Delete' }).click();
  await expect(tiles(page)).toHaveCount(1);
  await expect(tile(page, 'Second')).toBeFocused();
  await expect(tile(page, 'Second')).toHaveAttribute('aria-checked', 'true');
  await reload(page);
  await expect(tiles(page)).toHaveCount(1);
});

test('the keyboard opens the menu, and deleting the showing object chooses the first', async ({
  page,
}) => {
  await start(page);
  await addObject(page, 'Only');
  await tile(page, 'Only').focus();
  await page.keyboard.press('Shift+F10');
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await dialog(page).getByRole('button', { name: 'Delete' }).click();
  await expect(tiles(page)).toHaveCount(0);
  await expect(tile(page, 'Endless triangle')).toBeFocused();
  await expect(tile(page, 'Endless triangle')).toHaveAttribute('aria-checked', 'true');
  expect(await savedObject(page)).toBe('triangle');
});

test('twelve objects are the most, and the refusal says so', async ({ page }) => {
  await start(page);
  for (let i = 1; i <= 12; i += 1) await addObject(page, `Object ${String(i)}`);
  await expect(tiles(page)).toHaveCount(12);
  await fileInput(page).setInputFiles(glbFile);
  await expect(dialog(page)).toContainText('You already have 12 objects');
  await expect(dialog(page)).toContainText('Right-click one to delete it.');
  await expect(save(page)).toHaveCount(0);
  await dialog(page).getByRole('button', { name: 'Close' }).click();

  await tile(page, 'Object 3').click({ button: 'right' });
  await menu(page).getByRole('menuitem', { name: 'Delete' }).click();
  await dialog(page).getByRole('button', { name: 'Delete' }).click();
  await expect(tiles(page)).toHaveCount(11);
  await addObject(page, 'Object 13');
  await expect(tiles(page)).toHaveCount(12);
});

/** The middle of the window, with the menu closed and the object at rest. */
async function picture(page: Page): Promise<Buffer> {
  await page.keyboard.press('Escape');
  await expect(page.locator('#panel')).toHaveAttribute('inert', '');
  // The menu slides away, and the finish is drawn on the next frames.
  await page.waitForTimeout(1500);
  return page.screenshot({ clip: { x: 330, y: 200, width: 240, height: 240 } });
}

async function setFinish(page: Page, name: 'Liquid' | 'Stardust', on: boolean): Promise<void> {
  await openLook(page);
  await page.locator('.shell-nav-item[data-page=effects]').click();
  const toggle = page.getByRole('switch', { name, exact: true });
  await expect(toggle).toBeEnabled();
  await toggle.setChecked(on);
  await page.locator('.shell-nav-item[data-page=look]').click();
}

test('your own object takes Liquid and Stardust', async ({ page }) => {
  await start(page, { finish: 'liquid', quality: 'high' });
  // The saved finish (Liquid) is on the object as soon as it is made.
  await addObject(page, 'Keeper');
  const liquid = await picture(page);
  await setFinish(page, 'Liquid', false);
  const plain = await picture(page);
  await setFinish(page, 'Stardust', true);
  const dust = await picture(page);
  expect(liquid.equals(plain)).toBe(false);
  expect(dust.equals(plain)).toBe(false);
  expect(dust.equals(liquid)).toBe(false);
  // The picture rests, so the differences are the finishes' own.
  await setFinish(page, 'Stardust', false);
  expect((await picture(page)).equals(plain)).toBe(true);
});

/** The same file with a chunk that has no place in it. */
function hiddenData(): Buffer {
  const chunk = Buffer.alloc(16);
  chunk.writeUInt32LE(8, 0);
  chunk.writeUInt32LE(0x58585858, 4);
  const file = Buffer.concat([tetrahedron(), chunk]);
  file.writeUInt32LE(file.length, 8);
  return file;
}

/** The same file with an image that points to a web address. */
function linksOutside(): Buffer {
  const file = tetrahedron();
  const length = file.readUInt32LE(12);
  const json = JSON.parse(file.subarray(20, 20 + length).toString()) as Record<string, unknown>;
  json.images = [{ uri: 'https://example.invalid/picture.png' }];
  const raw = JSON.stringify(json);
  const text = Buffer.from(raw.padEnd(Math.ceil(raw.length / 4) * 4, ' '));
  const out = Buffer.concat([file.subarray(0, 20), text, file.subarray(20 + length)]);
  out.writeUInt32LE(out.length, 8);
  out.writeUInt32LE(text.length, 12);
  return out;
}

const REFUSED = [
  ['a renamed web page', Buffer.from('<!doctype html><p>no</p>'), 'Not a real GLB file'],
  ['hidden extra data', hiddenData(), 'Hidden extra data'],
  ['a link outside the file', linksOutside(), 'Links outside the file'],
] as const;

test('a refused file shows why, cannot be saved and leaves the old object alone', async ({
  page,
}) => {
  await start(page);
  await addObject(page, 'Keeper');
  for (const [, buffer, reason] of REFUSED) {
    await fileInput(page).setInputFiles({ ...glbFile, name: 'bad.glb', buffer });
    await expect(dialog(page)).toContainText("This file can't be used");
    await expect(dialog(page)).toContainText('bad.glb');
    await expect(dialog(page)).toContainText(reason);
    await expect(dialog(page)).toHaveAccessibleDescription(new RegExp(reason));
    await expect(save(page)).toHaveCount(0);
    await expect(dialog(page).getByRole('textbox')).toHaveCount(0);
    await dialog(page).getByRole('button', { name: 'Close' }).click();
    await expect(dialog(page)).toHaveCount(0);
  }
  await expect(tile(page, 'Keeper')).toHaveAttribute('aria-checked', 'true');
  await reload(page);
  await expect(tiles(page)).toHaveCount(1);
});

test('in the overlay the menu works, and Escape closes it before the overlay', async ({ page }) => {
  await seedSettings(page, { version: 1, settings: LIGHT });
  const stub = await stubDesktop(page, {});
  await page.goto('/?view=settings&overlay=1');
  await page.locator('.shell-nav-item[data-page=look]').click();
  await addObject(page, 'Over');
  await tile(page, 'Over').click({ button: 'right' });
  await expect(menu(page).getByRole('menuitem')).toHaveText(['Rename', 'Delete']);
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await expect(tile(page, 'Over')).toBeFocused();
  expect(stub.posts).not.toContain('/api/app/overlay/close');
  await tile(page, 'Over').click({ button: 'right' });
  await menu(page).getByRole('menuitem', { name: 'Delete' }).click();
  await dialog(page).getByRole('button', { name: 'Delete' }).click();
  await expect(tiles(page)).toHaveCount(0);
});
