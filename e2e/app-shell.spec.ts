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
  await expect(page.locator('.studio-title')).toHaveText('Customise');

  await page.locator('button.back-btn').click();
  await expect(home).toBeVisible();
  await expect(page.locator('#panel')).not.toHaveClass(/is-studio/);

  // The small gear beside Customise… opens the studio straight on Advanced.
  await page.locator('button.advanced-btn').click();
  await expect(page.locator('#studio-advanced')).toBeVisible();
  await expect(page.locator('.studio-nav-item[data-section=advanced]')).toHaveAttribute(
    'aria-current',
    'page',
  );
  await page.locator('button.back-btn').click();

  // The gear is gone: the app settings are the last Customise section.
  await expect(page.locator('button.app-btn')).toHaveCount(0);
  await page.locator('button.customise-btn').click();
  await page.locator('.studio-nav-item[data-section=advanced]').click();
  const advanced = page.locator('#studio-advanced');
  await expect(advanced).toBeVisible();
  await expect(advanced.getByRole('heading', { name: 'Menu' })).toBeVisible();
  await expect(advanced.getByRole('heading', { name: 'Performance' })).toBeVisible();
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

test('the eye lives in Shape, Reactions and Effects follow the new rules, Sound is the Music bubble', async ({
  page,
}) => {
  await page.locator('button.burger').click();
  // Home header: close, brand and fullscreen; no eye.
  await expect(page.locator('.panel-header button[aria-label$="object"]')).toHaveCount(0);
  await page.locator('button.customise-btn').click();
  await page.locator('.studio-nav-item[data-section=shape]').click();
  const shape = page.locator('#studio-shape');
  await expect(shape.getByRole('heading', { name: 'Shape' })).toBeVisible();
  await expect(shape.locator('.section-head button[aria-label="Hide object"]')).toBeVisible();
  await expect(shape.locator('.studio-about')).toHaveCount(0);
  // Floating lives in Effects, not Shape.
  await expect(page.locator('#studio-effects #floating')).toHaveCount(1);
  await expect(page.locator('#studio-shape #floating')).toHaveCount(0);

  await page.locator('.studio-nav-item[data-section=effects]').click();
  await expect(page.locator('#studio-effects .studio-about')).toHaveText(
    'Effects for the object or the background.',
  );

  // The global Sound sensitivity shows only while Sound level or Sound frequency is on.
  await page.locator('.studio-nav-item[data-section=reactions]').click();
  const reactions = page.locator('#studio-reactions');
  await expect(reactions.getByText('Sound sensitivity')).toBeHidden();
  await expect(page.locator('.studio-nav-item[data-section=sound]')).toHaveText('Music bubble');
});

test('the global Sound sensitivity shows while a sound reaction is on', async ({ page }) => {
  await page.evaluate(
    ([key, value]) => {
      window.localStorage.setItem(key, value);
    },
    [SETTINGS_KEY, JSON.stringify({ version: 1, settings: { soundLevel: true } })] as const,
  );
  await page.reload();
  await page.locator('button.burger').click();
  await page.locator('button.customise-btn').click();
  await page.locator('.studio-nav-item[data-section=reactions]').click();
  await expect(page.locator('#studio-reactions').getByText('Sound sensitivity')).toBeVisible();
});

test('closing the menu and opening it again lands on Home', async ({ page }) => {
  await page.locator('button.burger').click();
  await page.locator('button.customise-btn').click();
  await page.locator('.studio-nav-item[data-section=effects]').click();
  await page.locator('button.close-btn').click();
  await page.locator('button.burger').click();
  await expect(page.locator('#view-home')).toBeVisible();
  await expect(page.locator('#view-studio')).toBeHidden();
  // Customise opens on the section used last.
  await page.locator('button.customise-btn').click();
  await expect(page.locator('.studio-nav-item[data-section=effects]')).toHaveAttribute(
    'aria-current',
    'page',
  );
});
