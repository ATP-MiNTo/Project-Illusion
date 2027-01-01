import { expect, seedSettings, test } from './fixtures.ts';

test('every visible settings page opens from the nav, and desktop-only pages stay hidden', async ({
  page,
}) => {
  await seedSettings(page);
  await page.goto('/?view=settings');
  await expect(page.locator('nav.shell-nav')).toBeVisible();
  const items = page.locator('.shell-nav-item:visible');
  await expect(items).toHaveText([
    'Presets',
    'Look',
    'Motion',
    'Effects',
    'General',
    'Performance',
  ]);
  for (const item of await items.all()) {
    await item.click();
    await expect(item).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('.shell-nav-item[aria-current="page"]')).toHaveCount(1);
    await expect(page.locator('.shell-page:visible')).toHaveCount(1);
  }
  for (const id of ['background', 'screensaver', 'notifications']) {
    await expect(page.locator(`#page-${id}`)).toBeHidden();
  }
});

test('the brand reads Project Illusion, the footer sits in the side column and Escape stays', async ({
  page,
}) => {
  await seedSettings(page);
  await page.goto('/?view=settings');
  await expect(page.locator('.shell-side .shell-brand')).toContainText('Project Illusion');
  await expect(page.locator('.shell-side .panel-footer')).toBeVisible();
  await expect(page.locator('.shell-main .panel-footer')).toHaveCount(0);
  // The window has its own frame: no close button, and Escape does nothing.
  await expect(page.getByRole('button', { name: 'Close settings' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('#page-general')).toBeVisible();
});

test('the Look tiles are drawn again after their pixels are lost and the window is focused', async ({
  page,
}) => {
  await seedSettings(page);
  await page.goto('/?view=settings');
  await page.locator('.shell-nav-item', { hasText: 'Look' }).click();
  const tiles = page.locator('#page-look .tile:not([hidden]) canvas.tile-image');
  await expect(tiles.first()).toBeAttached();

  // Every tile canvas that shows (the one for your own object is hidden without a model) is 288 by 216 and holds an image (a lost canvas is transparent black).
  const state = (): Promise<{ count: number; ready: number }> =>
    page.evaluate(() => {
      const all = [
        ...document.querySelectorAll<HTMLCanvasElement>(
          '#page-look .tile:not([hidden]) canvas.tile-image',
        ),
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
      '#page-look .tile:not([hidden]) canvas.tile-image',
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

test('the opacity slider shows only in background mode, with its percent and no note', async ({
  page,
}) => {
  const state = (mode: string): Record<string, unknown> => ({
    available: true,
    mode,
    fullscreenApp: false,
    locked: false,
    covered: false,
    paused: false,
    saver: false,
    desktop: true,
    seeThrough: 0,
  });
  // The save at the end of a drag is stubbed (the preview server has no such route).
  await page.route(/\/api\/app\/see-through\/\d+$/, (route) =>
    route.fulfill({ status: 202, body: '' }),
  );
  for (const mode of ['window', 'background']) {
    await page.route(/\/api\/app$/, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(state(mode)),
      }),
    );
    await seedSettings(page);
    await page.goto('/?view=settings');
    const group = page.locator('.window-opacity');
    if (mode === 'window') {
      await expect(group).toBeHidden();
      continue;
    }
    await expect(group).toBeVisible();
    await expect(group.getByText('Settings window opacity', { exact: true })).toBeVisible();
    await expect(group.locator('output')).toHaveText('100%');
    await expect(group.locator('.note')).toHaveCount(0);
    await expect(page.getByText('Text and controls stay solid')).toHaveCount(0);
    const warn = group.getByText('Below 85%, text may be harder to read.');
    await expect(warn).toBeHidden();
    await expect(group.locator('.range-mark')).toHaveCount(1);
    await group.locator('input[type="range"]').fill('85');
    await expect(warn).toBeHidden();
    await group.locator('input[type="range"]').fill('80');
    await expect(warn).toBeVisible();
    await group.locator('input[type="range"]').fill('50');
    await expect(group.locator('output')).toHaveText('50%');
  }
});
