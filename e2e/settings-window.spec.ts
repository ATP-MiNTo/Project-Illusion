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

test('the Look tiles are drawn again after their pixels are lost and the window is focused', async ({
  page,
}) => {
  await seedSettings(page);
  await page.goto('/?view=settings');
  await page.locator('.settings-nav-item', { hasText: 'Look' }).click();
  const tiles = page.locator('#settings-look canvas.tile-image');
  await expect(tiles.first()).toBeAttached();

  // Every tile canvas is 288 by 216 and holds an image (a lost canvas is transparent black).
  const state = (): Promise<{ count: number; ready: number }> =>
    page.evaluate(() => {
      const all = [
        ...document.querySelectorAll<HTMLCanvasElement>('#settings-look canvas.tile-image'),
      ];
      const ready = all.filter((c) => {
        if (c.width !== 288 || c.height !== 216) return false;
        const data = c.getContext('2d')?.getImageData(0, 0, 288, 216).data;
        if (!data) return false;
        for (let i = 3; i < data.length; i += 4) if ((data[i] ?? 0) > 0) return true;
        return false;
      });
      return { count: all.length, ready: ready.length };
    });
  await expect.poll(async () => (await state()).count).toBeGreaterThan(5);
  await expect
    .poll(async () => {
      const s = await state();
      return s.ready === s.count;
    })
    .toBe(true);

  // The browser drops the pixels (setting the width clears a canvas), and the window comes back.
  await page.evaluate(() => {
    for (const c of document.querySelectorAll<HTMLCanvasElement>(
      '#settings-look canvas.tile-image',
    )) {
      c.width = 288;
    }
  });
  expect((await state()).ready).toBe(0);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect
    .poll(async () => {
      const s = await state();
      return s.ready === s.count;
    })
    .toBe(true);
});
