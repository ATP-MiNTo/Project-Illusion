import type { Page } from '@playwright/test';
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

const tile = (page: Page) =>
  page.locator('[role=radiogroup][aria-label="Object"] button.tile[data-id="custom"]');
const dialog = (page: Page) => page.getByRole('dialog');
const nameField = (page: Page) => dialog(page).getByRole('textbox', { name: 'Object name' });
const save = (page: Page) => dialog(page).getByRole('button', { name: 'Save' });
const fileInput = (page: Page) => page.locator('#page-look input[type=file]');
const importButton = (page: Page) =>
  page.getByRole('button', { name: /^(Import|Change) your own object$/ });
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

test.beforeEach(async ({ page }) => {
  await seedSettings(page, { version: 1, settings: { finish: 'liquid' } });
  await page.goto('/');
  await openLook(page);
});

test('the import button sits right of the eye, also while the object is hidden', async ({
  page,
}) => {
  const eye = page.getByRole('button', { name: /^(Hide|Show) object$/ });
  const button = importButton(page);
  await expect(button).toHaveAccessibleName('Import your own object');
  const [left, right] = await Promise.all([eye.boundingBox(), button.boundingBox()]);
  if (!left || !right) throw new Error('no box');
  expect(right.x).toBeGreaterThanOrEqual(left.x + left.width);
  expect(right.x - (left.x + left.width)).toBeLessThan(16);
  expect(Math.abs(right.y - left.y)).toBeLessThan(2);
  await eye.click();
  await expect(button).toBeVisible();
  await expect(tile(page)).toBeHidden();
});

/** Picks the file, names the object and saves it. */
async function addObject(page: Page, name: string): Promise<void> {
  await fileInput(page).setInputFiles(glbFile);
  await nameField(page).fill(name);
  await save(page).click();
  await expect(dialog(page)).toHaveCount(0);
}

test('nothing is stored until Save, and Cancel stores nothing', async ({ page }) => {
  await fileInput(page).setInputFiles(glbFile);
  await expect(dialog(page)).toContainText('Add your object');
  await expect(dialog(page)).toContainText('The file passed the safety check. It has 4 triangles.');
  await expect(nameField(page)).toHaveValue('');
  await expect(nameField(page)).toHaveAttribute('placeholder', 'shape');
  await expect(save(page)).toBeEnabled();
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(tile(page)).toBeHidden();
  expect(await savedObject(page)).toBeUndefined();
  await page.reload();
  await openLook(page);
  await expect(importButton(page)).toHaveAccessibleName('Import your own object');
  await expect(tile(page)).toBeHidden();
});

test('saving an empty field uses the safe name from the file', async ({ page }) => {
  await fileInput(page).setInputFiles({ ...glbFile, name: 'def read().glb' });
  await expect(nameField(page)).toHaveValue('');
  await expect(nameField(page)).toHaveAttribute('placeholder', 'def_read');
  await save(page).click();
  await expect(tile(page)).toHaveAccessibleName('def_read');

  // Emptying the field when renaming keeps the present name.
  await importButton(page).click();
  await expect(nameField(page)).toHaveValue('def_read');
  await expect(nameField(page)).toHaveAttribute('placeholder', 'def_read');
  await nameField(page).fill('');
  await save(page).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(tile(page)).toHaveAccessibleName('def_read');
});

test('a saved GLB is selected, keeps its name, can be renamed and removed', async ({ page }) => {
  await expect(tile(page)).toBeHidden();
  await fileInput(page).setInputFiles(glbFile);
  await nameField(page).fill('Firefly');
  await nameField(page).press('Enter');
  await expect(dialog(page)).toHaveCount(0);
  await expect(tile(page)).toBeVisible();
  await expect(tile(page)).toHaveAttribute('aria-checked', 'true');
  await expect(tile(page)).toHaveAccessibleName('Firefly');

  // Your own object takes no finish, and the saved one is kept.
  await page.locator('.shell-nav-item[data-page=effects]').click();
  for (const id of ['liquid', 'stardust']) {
    await expect(page.locator(`#page-effects #${id}`)).toBeDisabled();
  }
  await expect(page.locator('#page-effects #liquid').locator('xpath=..')).toHaveAttribute(
    'title',
    "Your own object can't use Liquid.",
  );

  await page.reload();
  await openLook(page);
  await expect(tile(page)).toHaveAttribute('aria-checked', 'true');
  await expect(tile(page)).toHaveAttribute('title', 'Firefly');

  await importButton(page).click();
  await expect(nameField(page)).toHaveValue('Firefly');
  await nameField(page).fill('Glow bug');
  await save(page).click();
  await expect(tile(page)).toHaveAccessibleName('Glow bug');
  await page.reload();
  await openLook(page);
  await expect(tile(page)).toHaveAccessibleName('Glow bug');

  await importButton(page).click();
  await dialog(page).getByRole('button', { name: 'Remove' }).click();
  await expect(tile(page)).toBeHidden();
  await expect(importButton(page)).toHaveAccessibleName('Import your own object');
  expect(await savedObject(page)).toBe('triangle');
  await page.locator('.shell-nav-item[data-page=effects]').click();
  await expect(page.locator('#page-effects #liquid')).toBeEnabled();
  await expect(page.locator('#page-effects #liquid')).toBeChecked();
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
  await expect(tile(page)).toHaveAccessibleName('Keeper');
  await expect(tile(page)).toHaveAttribute('aria-checked', 'true');
  await page.reload();
  await openLook(page);
  await expect(tile(page)).toHaveAccessibleName('Keeper');
});
