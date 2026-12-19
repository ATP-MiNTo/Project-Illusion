import { expect, seedSettings, test } from './fixtures.ts';

test('every visible settings page opens from the nav, and desktop-only pages stay hidden', async ({
  page,
}) => {
  await seedSettings(page);
  await page.goto('/?view=settings');
  const nav = page.locator('nav.settings-nav');
  await expect(nav).toBeVisible();

  // Without the desktop app these two pages have no entry.
  const hidden = ['notifications', 'screensaver'];
  const items = nav.locator('.settings-nav-item');
  const count = await items.count();
  expect(count).toBeGreaterThan(5);
  // Presets come before Look.
  const labels = await items.allTextContents();
  expect(labels.indexOf('Presets')).toBeLessThan(labels.indexOf('Look'));

  let shown = 0;
  for (let i = 0; i < count; i += 1) {
    const item = items.nth(i);
    if (!(await item.isVisible())) continue;
    shown += 1;
    await item.click();
    await expect(item).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('.settings-nav-item[aria-current="page"]')).toHaveCount(1);
    await expect(page.locator('section.settings-page:not([hidden])')).toHaveCount(1);
  }
  expect(shown).toBe(count - hidden.length);
  for (const id of hidden) {
    await expect(page.locator(`section#settings-${id}`)).toBeHidden();
  }
});

test('the brand reads Project Illusion and the footer sits in the side column', async ({
  page,
}) => {
  await seedSettings(page);
  await page.goto('/?view=settings');
  await expect(page.locator('.settings-side .settings-brand')).toContainText('Project Illusion');
  await expect(page.locator('.settings-side .panel-footer')).toBeVisible();
  await expect(page.locator('.settings-content .panel-footer')).toHaveCount(0);
});
