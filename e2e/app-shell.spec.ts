import type { Page } from '@playwright/test';
import { expect, seedSettings, SETTINGS_KEY, test } from './fixtures.ts';

test.beforeEach(async ({ page }) => {
  await seedSettings(page);
  await page.goto('/');
});

test('the page loads a scene canvas', async ({ page }) => {
  await expect(page.locator('canvas').first()).toBeAttached();
  await expect(page.locator('button.burger')).toBeVisible();
});

test('the burger opens the panel and the close button closes it', async ({ page }) => {
  const burger = page.locator('button.burger');
  const panel = page.locator('#panel');
  await expect(burger).toHaveAttribute('aria-expanded', 'false');
  await expect(panel).toHaveAttribute('inert', '');

  await burger.click();
  await expect(burger).toHaveAttribute('aria-expanded', 'true');
  await expect(panel).not.toHaveAttribute('inert', '');

  await page.locator('button.close-btn').click();
  await expect(burger).toHaveAttribute('aria-expanded', 'false');
  await expect(panel).toHaveAttribute('inert', '');
});

test('opening the menu lands on Home with the presets, and Customise reaches Advanced', async ({
  page,
}) => {
  await page.locator('button.burger').click();
  const home = page.locator('#view-home');
  const studio = page.locator('#view-studio');
  await expect(home).toBeVisible();
  await expect(studio).toBeHidden();

  await page.locator('button.customise-btn').click();
  await expect(studio).toBeVisible();
  await expect(home).toBeHidden();
  await expect(page.locator('#panel')).toHaveClass(/is-studio/);
  await expect(page.locator('button.back-btn')).toHaveAttribute('aria-label', 'Back to presets');
  await expect(page.locator('button.back-btn')).toHaveText('Back');
  await expect(page.locator('#view-studio .shell-title')).toHaveText('Look');

  await page.locator('button.back-btn').click();
  await expect(home).toBeVisible();
  await expect(page.locator('#panel')).not.toHaveClass(/is-studio/);

  // The small gear beside Customise… opens the menu straight on General.
  await page.locator('button.advanced-btn').click();
  await expect(page.locator('#page-general')).toBeVisible();
  await expect(page.locator('.shell-nav-item[data-page=general]')).toHaveAttribute(
    'aria-current',
    'page',
  );
  await page.locator('button.back-btn').click();

  // One list of pages in this order; the desktop-only ones are not offered in the browser.
  await page.locator('button.customise-btn').click();
  await expect(page.locator('.shell-nav-item')).toHaveText([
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
  await expect(page.locator('.shell-nav-item:visible')).toHaveText([
    'Presets',
    'Look',
    'Motion',
    'Effects',
    'General',
    'Performance',
  ]);
  await page.locator('.shell-nav-item[data-page=performance]').click();
  await expect(page.getByRole('group', { name: 'Quality' })).toBeVisible();
  await expect(page.getByText('Update interval')).toHaveCount(0);
  await page.locator('.shell-nav-item[data-page=general]').click();
  await expect(page.locator('#update-note')).toHaveCount(0);
  // The update pill stays in the browser build: a click explains how to update, no backend call.
  const pill = page.locator('.panel-footer .update-pill');
  await expect(pill).toBeVisible();
  await expect(pill).toContainText('Check for updates');
  await pill.click();
  await expect(page.locator('#update-notice')).toHaveText(
    'To update, pull the latest code and run pnpm start.',
  );
  // With a git checkout the click pulls the latest main (stubbed here: no real git pull in e2e).
  await page.route('**/api/update/pull', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"result":"up-to-date"}',
    }),
  );
  await page.route(/\/api\/update(\/check)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"supported":false,"source":true}',
    }),
  );
  // The page learns about the checkout from its first update read: wait for it before the click.
  const known = page.waitForResponse(/\/api\/update(\/check)?$/);
  await page.reload();
  await known;
  await page.locator('button.burger').click();
  await page.locator('button.customise-btn').click();
  await page.locator('.panel-footer .update-pill').click();
  await expect(page.locator('#update-notice')).toHaveText('Already on the latest main.');
  await page.locator('button.back-btn').click();
  await expect(home).toBeVisible();
});

test('the object is hidden from Look, and Effects holds the reactions', async ({ page }) => {
  await page.locator('button.burger').click();
  // Home header: close, brand and fullscreen; no eye.
  await expect(page.locator('.panel-header button[aria-label$="object"]')).toHaveCount(0);
  await page.locator('button.customise-btn').click();
  const look = page.locator('#page-look');
  await expect(look.getByRole('heading', { name: 'Shape' })).toBeVisible();
  // Floating lives in Effects, not Look.
  await expect(page.locator('#page-effects #floating')).toHaveCount(1);
  await expect(look.locator('#floating')).toHaveCount(0);
  const eye = look.getByRole('button', { name: /^(Hide|Show) object$/ });
  const hint = look.getByText('The object is hidden.');
  await expect(eye).toHaveAccessibleName('Hide object');
  await expect(hint).toBeHidden();
  const shownIcon = await eye.innerHTML();
  await eye.click();
  await expect(eye).toHaveAccessibleName('Show object');
  await expect(eye).toBeFocused();
  expect(await eye.innerHTML()).not.toBe(shownIcon);
  // The hint sits on the heading's row.
  const head = look.locator('.section-head', { has: page.locator('#shape-heading') });
  await expect(head.getByText('The object is hidden.')).toBeVisible();
  // Showing it again swaps the icon back and drops the hint.
  await eye.click();
  await expect(eye).toHaveAccessibleName('Hide object');
  await expect(eye).toBeFocused();
  expect(await eye.innerHTML()).toBe(shownIcon);
  await expect(hint).toBeHidden();
  await eye.click();
  await expect(hint).toBeVisible();

  // The Object half is off while the object is hidden.
  await page.locator('.shell-nav-item[data-page=effects]').click();
  const effects = page.locator('#page-effects');
  await expect(effects.getByRole('button', { name: 'Object', exact: true })).toBeDisabled();
  await expect(effects.locator('#breathe-background')).toBeVisible();

  // The global Sound sensitivity shows only while Sound level or Sound frequency is on.
  const reactions = effects.locator('section[aria-labelledby=reactions-heading]');
  await expect(reactions.getByText('Sound sensitivity')).toBeHidden();
});

test('the global Sound sensitivity shows while a sound reaction is on', async ({ page }) => {
  await page.evaluate(
    ([key, value]) => {
      window.localStorage.setItem(key, value);
    },
    // A fixed level: Auto steps down to Low on a slow machine, and Low turns the sound off.
    [
      SETTINGS_KEY,
      JSON.stringify({ version: 1, settings: { quality: 'medium', soundLevel: true } }),
    ] as const,
  );
  await page.reload();
  await page.locator('button.burger').click();
  await page.locator('button.customise-btn').click();
  await page.locator('.shell-nav-item[data-page=effects]').click();
  await expect(
    page.locator('section[aria-labelledby=reactions-heading]').getByText('Sound sensitivity'),
  ).toBeVisible();
});

test('closing the menu and opening it again lands on Home', async ({ page }) => {
  await page.locator('button.burger').click();
  await page.locator('button.customise-btn').click();
  await page.locator('.shell-nav-item[data-page=effects]').click();
  await page.locator('#view-studio').getByRole('button', { name: 'Close menu' }).click();
  await page.locator('button.burger').click();
  await expect(page.locator('#view-home')).toBeVisible();
  await expect(page.locator('#view-studio')).toBeHidden();
  // Customise opens on the page used last.
  await page.locator('button.customise-btn').click();
  await expect(page.locator('.shell-nav-item[data-page=effects]')).toHaveAttribute(
    'aria-current',
    'page',
  );
});

// The card grows and shrinks between Home and Customise. Only the end states are waited for.
const card = (page: Page) =>
  page.locator('#panel').evaluate((p: HTMLElement) => ({
    width: Math.round(p.getBoundingClientRect().width),
    style: p.getAttribute('style') ?? '',
    // The endless ones (the logo, the name) are not the card's own.
    running: p.getAnimations().filter((a) => !('animationName' in a)).length,
  }));

/** Presses `selector` and counts, in the same task, the animations it started on the card. */
const pressAndCount = (page: Page, selector: string) =>
  page.evaluate((s) => {
    document.querySelector<HTMLElement>(s)?.click();
    const own = document.querySelector('#panel')?.getAnimations() ?? [];
    return own.filter((a) => !('animationName' in a) && !('transitionProperty' in a)).length;
  }, selector);

const HOME = { width: 340, style: '', running: 0 };
const STUDIO = { width: 780, style: '', running: 0 };

/** Polls for what a transition ends in, with room for a slow machine. */
const slow = expect.configure({ timeout: 25_000 });

test.describe('the card resizing', () => {
  // With motion on, a slow machine paints the scene so seldom that a transition cannot end in
  // time: a window just large enough for the wide card, and as little to draw as there is.
  test.use({ reducedMotion: 'no-preference', viewport: { width: 820, height: 600 } });
  test.describe.configure({ timeout: 90_000 });

  test.beforeEach(async ({ page }) => {
    const settings = {
      quality: 'low',
      background: 'cafe',
      backgroundSpeed: 0,
      objectSpeed: 0,
      hidden: true,
    };
    await page.addInitScript(
      ([key, value]) => {
        window.localStorage.setItem(key, value);
      },
      [SETTINGS_KEY, JSON.stringify({ version: 1, settings })] as const,
    );
    await page.reload();
    await page.locator('button.burger').click();
    await slow.poll(() => card(page)).toEqual(HOME);
  });

  test('grows into Customise and shrinks back to Home', async ({ page }) => {
    expect(await pressAndCount(page, 'button.customise-btn')).toBe(1);
    await slow.poll(async () => (await card(page)).width).toBe(STUDIO.width);
    await slow.poll(async () => (await card(page)).running).toBe(0);
    expect((await card(page)).style).not.toContain('width');
    expect(await pressAndCount(page, 'button.back-btn')).toBe(1);
    await slow.poll(async () => (await card(page)).width).toBe(HOME.width);
    await slow.poll(async () => (await card(page)).running).toBe(0);
    expect((await card(page)).style).not.toContain('width');
  });

  test('a quick Customise, Back and Customise ends on Customise', async ({ page }) => {
    for (const s of ['button.customise-btn', 'button.back-btn', 'button.customise-btn']) {
      await pressAndCount(page, s);
    }
    await slow.poll(async () => (await card(page)).running).toBe(0);
    expect((await card(page)).width).toBe(STUDIO.width);
    expect((await card(page)).style).not.toContain('width');
    await expect(page.locator('#view-studio')).toBeVisible();
  });

  test('closing while it resizes leaves nothing behind', async ({ page }) => {
    await pressAndCount(page, 'button.customise-btn');
    await pressAndCount(page, 'button.back-btn');
    await page.keyboard.press('Escape');
    await expect(page.locator('#panel')).toBeHidden();
    await slow.poll(async () => (await card(page)).running).toBe(0);
    await slow.poll(async () => (await card(page)).style).not.toContain('width');
    await page.locator('button.burger').click();
    await slow.poll(() => card(page)).toEqual(HOME);
  });

  test('a window resize while it resizes ends it at once', async ({ page }) => {
    await pressAndCount(page, 'button.customise-btn');
    await pressAndCount(page, 'button.back-btn');
    await page.setViewportSize({ width: 1000, height: 700 });
    await slow.poll(() => card(page)).toEqual(HOME);
  });
});

test('with reduced motion the card changes size at once', async ({ page }) => {
  await page.locator('button.burger').click();
  expect(await pressAndCount(page, 'button.customise-btn')).toBe(0);
  expect(await card(page)).toEqual(STUDIO);
  expect(await pressAndCount(page, 'button.back-btn')).toBe(0);
  expect(await card(page)).toEqual(HOME);
});
