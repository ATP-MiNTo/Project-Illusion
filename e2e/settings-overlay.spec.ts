import { screen, stubDesktop } from './desktop-stub.ts';
import { expect, seedSettings, test } from './fixtures.ts';
import type { Page } from '@playwright/test';

// The stubbed app refuses one shortcut with 409 and one apply with 429, which the browser logs.
test.use({ allowedError: /status of (409|429)/, viewport: { width: 980, height: 700 } });

const nav = (page: Page, id: string) => page.locator(`.shell-nav-item[data-page=${id}]`);

async function open(page: Page, fields: Record<string, unknown> = {}) {
  await seedSettings(page);
  const stub = await stubDesktop(page, fields);
  await page.goto('/?view=settings&overlay=1');
  await expect(page.locator('.shortcut')).toBeVisible();
  const count = (path: string): number => stub.posts.filter((p) => p === path).length;
  return { ...stub, count };
}

test('the overlay opens on General and lists every page in background mode', async ({ page }) => {
  await open(page);
  await expect(page.locator('#page-general')).toBeVisible();
  await expect(page.locator('.shell-nav-item:visible')).toHaveText([
    'Presets',
    'Look',
    'Motion',
    'Effects',
    'General',
    'Background mode',
    'Screensaver',
    'Performance',
    'Notifications',
  ]);
  await expect(page.getByText('Settings window opacity')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Music bubble' })).toBeHidden();
  await expect(page.locator('#page-general hr.separator:visible')).toHaveCount(1);
});

test('window mode has no Background mode page and no opacity slider', async ({ page }) => {
  await open(page, { mode: 'window' });
  await expect(page.getByRole('heading', { name: 'Music bubble' })).toBeVisible();
  await expect(page.locator('#page-general hr.separator:visible')).toHaveCount(2);
  await expect(nav(page, 'background')).toBeHidden();
  await expect(page.locator('.window-opacity')).toBeHidden();
});

test('Escape ends a recording, then closes a dialog or menu, then the overlay', async ({
  page,
}) => {
  const app = await open(page);
  const closes = () => app.count('/api/app/overlay/close');

  await page.getByRole('button', { name: 'Record' }).click();
  await expect(page.locator('.shortcut-held')).toHaveText('Press the keys…');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Record' })).toBeVisible();
  await expect.poll(() => app.count('/api/app/shortcut/record/off')).toBe(1);
  expect(closes()).toBe(0);

  await nav(page, 'presets').click();
  await page.locator('button.save-new-btn').click();
  await expect(page.locator('dialog.preset-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.preset-dialog')).toHaveCount(0);
  await expect(page.locator('button.save-new-btn')).toBeFocused();

  await page.locator('.look-more').first().click();
  await expect(page.locator('.look-menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.look-menu')).toHaveCount(0);
  expect(closes()).toBe(0);

  await page.keyboard.press('Escape');
  await expect.poll(closes).toBe(1);
});

test('the recorder says what it needs, what is taken and what it saved', async ({ page }) => {
  const app = await open(page);
  const status = page.locator('.shortcut-status');
  const record = page.getByRole('button', { name: 'Record' });

  await record.click();
  await expect(status).toHaveText(
    'Use Ctrl, Alt or Cmd with another key, or an F-key. Esc cancels.',
  );
  await page.keyboard.down('Control');
  await expect(page.locator('.shortcut-held')).toHaveText('Ctrl + …');
  await page.keyboard.up('Control');
  await page.keyboard.press('j');
  await expect(status).toHaveText('Add Ctrl, Alt or Cmd, so typing doesn’t open settings.');

  await page.keyboard.press('Control+Alt+k');
  await expect(status).toHaveText(
    'Ctrl + Alt + K isn’t available. Another app may be using it. Your old shortcut still works.',
  );
  await expect(page.locator('.shortcut kbd')).toHaveText(['Ctrl', 'Alt', 'I']);

  await record.click();
  await page.keyboard.press('Control+Alt+j');
  await expect(status).toHaveText('Saved.');
  await expect(page.locator('.shortcut kbd')).toHaveText(['Ctrl', 'Alt', 'J']);
  expect(app.count('/api/app/shortcut/set/ctrl-alt-j')).toBe(1);

  await page.getByRole('button', { name: 'Turn off' }).click();
  await expect(status).toHaveText('Open settings from the tray icon.');
});

test('the header drags the overlay and its button closes it', async ({ page }) => {
  const app = await open(page);
  await page.locator('.shell-title').hover();
  await page.mouse.down();
  await page.mouse.up();
  await expect.poll(() => app.count('/api/app/overlay/drag')).toBe(1);

  await page.getByRole('button', { name: 'Close settings' }).click();
  await expect.poll(() => app.count('/api/app/overlay/close')).toBe(1);
  expect(app.count('/api/app/overlay/drag')).toBe(1);
});

test('a screen card shows its number on that screen', async ({ page }) => {
  const app = await open(page);
  await nav(page, 'background').click();
  const cards = page.getByRole('group', { name: 'Your screens' }).getByRole('button');
  await expect(cards).toHaveCount(2);
  await cards.nth(1).click();
  await expect(page.getByRole('group', { name: 'Screen 2 shows' })).toBeVisible();
  await expect.poll(() => app.count('/api/app/screen/1/number')).toBe(1);
});

test('the Screens section shows only with a second monitor', async ({ page }) => {
  const one = [screen(0, 0)];
  const app = await open(page, { screens: one, canSpan: false });
  const heading = page.getByRole('heading', { name: 'Screens' });
  const switches = page.locator('#page-background').getByRole('switch');
  // The page reads the app again each time it opens.
  const reopen = async (): Promise<void> => {
    await nav(page, 'general').click();
    await nav(page, 'background').click();
  };

  await nav(page, 'background').click();
  await expect(switches).toHaveCount(3);
  await expect(heading).toBeHidden();

  app.state.screens = [...one, screen(1, 1920)];
  await reopen();
  await expect(heading).toBeVisible();
  await expect(page.getByRole('group', { name: 'Screen 2 shows' })).toBeVisible();

  app.state.screens = one;
  await reopen();
  await expect(heading).toBeHidden();
  await expect(switches).toHaveCount(3);
});

test('using a preset of every setting sends the app one change', async ({ page }) => {
  const app = await open(page);
  await nav(page, 'presets').click();
  await page.locator('button.save-new-btn').click();
  const dialog = page.locator('dialog.preset-dialog');
  await dialog.getByRole('button', { name: 'Every setting' }).click();
  await expect(dialog.getByRole('region')).toContainText('Screensaver');
  await dialog.getByRole('textbox', { name: 'Preset name' }).fill('Desk');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await page.locator('.look-open', { hasText: 'Desk' }).click();
  await expect.poll(() => app.count('/api/app/apply/on/10/same/0')).toBe(1);
});

test('a preset the app had no time for is sent again, with no failure text', async ({ page }) => {
  await open(page);
  const applies: string[] = [];
  await page.route('**/api/app/apply/**', (route) => {
    applies.push(new URL(route.request().url()).pathname);
    return route.fulfill({ status: applies.length === 1 ? 429 : 202, body: '' });
  });
  await nav(page, 'presets').click();
  await page.locator('button.save-new-btn').click();
  const dialog = page.locator('dialog.preset-dialog');
  await dialog.getByRole('button', { name: 'Every setting' }).click();
  await dialog.getByRole('textbox', { name: 'Preset name' }).fill('Desk');
  await dialog.getByRole('button', { name: 'Save' }).click();
  const taken = page.waitForResponse(
    (r) => r.url().includes('/api/app/apply/') && r.status() === 202,
  );
  await page.locator('.look-open', { hasText: 'Desk' }).click();
  await taken;
  expect(applies).toEqual(['/api/app/apply/on/10/same/0', '/api/app/apply/on/10/same/0']);
  await expect(page.getByText('Applied Desk.')).toBeVisible();
  await expect(page.getByText("couldn't be changed")).toHaveCount(0);
});

test('the number page is the label alone', async ({ page }) => {
  await page.goto('/?view=number&n=2');
  await expect(page.locator('.screen-label')).toHaveText('2');
  await expect(page.locator('canvas')).toHaveCount(0);
});

for (const [mode, tiles] of [
  ['background', ['Sound level', 'Match pace', 'Sound frequency']],
  ['window', ['Cursor', 'Keyboard', 'Sound level', 'Match pace', 'Sound frequency']],
] as const) {
  test(`Reactions shows the tiles that work in ${mode} mode`, async ({ page }) => {
    await open(page, { mode });
    await nav(page, 'effects').click();
    const names = page.getByRole('group', { name: 'Reactions' }).first();
    await expect(names.locator('.effect-name:visible')).toHaveText([...tiles]);
  });
}
