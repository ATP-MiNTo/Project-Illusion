import { SETTINGS_KEY, expect, test } from './fixtures.ts';
import type { Page } from '@playwright/test';

const ENCHANTABLE = ['tunnel', 'grid', 'waves', 'fraser'] as const;

// Software WebGL draws the enchanted backgrounds slowly.
test.describe.configure({ timeout: 90_000 });

/** Saved settings in the stored shape, so no welcome and the given fields hold. */
async function seed(page: Page, settings: Record<string, unknown> = {}): Promise<void> {
  await page.addInitScript(
    ([key, value]) => {
      if (window.sessionStorage.getItem('e2e-seeded') === null) {
        window.localStorage.setItem(key, value);
        window.sessionStorage.setItem('e2e-seeded', '1');
      }
    },
    [SETTINGS_KEY, JSON.stringify({ version: 1, settings })] as const,
  );
}

async function openSection(page: Page, section: string): Promise<void> {
  if (!(await page.locator('#panel').isVisible())) await page.locator('button.burger').click();
  const customise = page.locator('button.customise-btn');
  if (await customise.isVisible()) await customise.click();
  await page.locator(`.shell-nav-item[data-page=${section}]`).click();
}

const tile = (page: Page, id: string) =>
  page.locator(`[role=radiogroup][aria-label="Background"] button.tile[data-id="${id}"]`);

const enchant = (page: Page) => page.getByRole('switch', { name: 'Enchant', exact: true });
const onlyNote = (page: Page) =>
  page.getByText(
    'Enchant works with Hypnotic tunnel, Warped grid, Op-art waves and Fraser spiral.',
  );
const lowNote = (page: Page) =>
  page.getByText('Enchant shows the plain background at this quality.');

/** The Effects page on its Background half. */
async function openBackgroundEffects(page: Page): Promise<void> {
  await openSection(page, 'effects');
  await page
    .locator('#page-effects')
    .getByRole('button', { name: 'Background', exact: true })
    .click();
}

const saved = (page: Page): Promise<Record<string, unknown>> =>
  page.evaluate(
    (key) =>
      (JSON.parse(window.localStorage.getItem(key) ?? '{}') as { settings: object })
        .settings as Record<string, unknown>,
    SETTINGS_KEY,
  );

test('the picker has the eight backgrounds, and Enchant turns on for four and survives a reload', async ({
  page,
}) => {
  // A fixed level: Auto steps down under software WebGL and the plain note would show.
  await seed(page, { quality: 'high', background: 'tunnel' });
  await page.goto('/');
  await openSection(page, 'look');
  await expect(page.locator('[role=radiogroup][aria-label="Background"] button.tile')).toHaveCount(
    8,
  );
  await openBackgroundEffects(page);
  await enchant(page).check();
  for (const id of ENCHANTABLE) {
    await openSection(page, 'look');
    await tile(page, id).click();
    await openBackgroundEffects(page);
    await expect(enchant(page)).toBeChecked();
    await expect(enchant(page)).toBeEnabled();
    await expect(lowNote(page)).toBeHidden();
    await expect(onlyNote(page)).toBeHidden();
  }
  await page.reload();
  await openBackgroundEffects(page);
  await expect(enchant(page)).toBeChecked();
  expect((await saved(page)).background).toBe('fraser');
});

test('Enchant greys out on another background and keeps its value', async ({ page }) => {
  await seed(page, { quality: 'low', background: 'moire', enchant: true });
  await page.goto('/');
  await openBackgroundEffects(page);
  await expect(enchant(page)).toBeDisabled();
  await expect(enchant(page)).toBeChecked();
  await expect(onlyNote(page)).toBeVisible();
  await expect(lowNote(page)).toBeHidden();
  await openSection(page, 'look');
  await tile(page, 'grid').click();
  await openBackgroundEffects(page);
  await expect(enchant(page)).toBeEnabled();
  await expect(enchant(page)).toBeChecked();
  // Below High the plain background shows, and the choice stays.
  await expect(lowNote(page)).toBeVisible();
  await expect(onlyNote(page)).toBeHidden();
  await enchant(page).uncheck();
  await expect(lowNote(page)).toBeHidden();
  expect((await saved(page)).enchant).toBe(false);
});

test('an enchanted background runs through reactions, level changes and a lost context', async ({
  page,
}) => {
  // Software WebGL on a slow machine: a small picture, and room for it.
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 800, height: 600 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await seed(page, { quality: 'high', background: 'grid', enchant: true, gravity: true });
  await page.goto('/');
  const frames = (): Promise<void> =>
    page.evaluate(
      () =>
        new Promise<void>((done) => {
          let n = 0;
          const tick = (): void => {
            n += 1;
            if (n < 6) requestAnimationFrame(tick);
            else done();
          };
          requestAnimationFrame(tick);
        }),
    );
  await page.keyboard.press('a');
  await page.mouse.move(400, 500);
  await frames();
  await openSection(page, 'performance');
  for (const level of ['Medium', 'High']) {
    await page
      .getByRole('group', { name: 'Quality' })
      .getByRole('button', { name: level, exact: true })
      .click();
    await frames();
  }
  for (const id of ENCHANTABLE) {
    await openSection(page, 'look');
    await tile(page, id).click();
    await page.keyboard.press('s');
    await frames();
  }
  // Off and on again while it shows.
  await openBackgroundEffects(page);
  await enchant(page).uncheck();
  await frames();
  await enchant(page).check();
  await page.evaluate(async () => {
    const canvas = document.querySelector<HTMLCanvasElement>('canvas.stage');
    const lose = canvas?.getContext('webgl2')?.getExtension('WEBGL_lose_context');
    lose?.loseContext();
    await new Promise((done) => setTimeout(done, 500));
    lose?.restoreContext();
  });
  await frames();
});

test('settings saved before the finish and Enchant keys load unchanged', async ({ page }) => {
  await seed(page, { object: 'cube', background: 'waves', whiteDwarf: true });
  await page.goto('/');
  await openBackgroundEffects(page);
  await expect(enchant(page)).not.toBeChecked();
  await enchant(page).check();
  const after = await saved(page);
  expect(after.enchant).toBe(true);
  expect(after.finish).toBe('none');
  expect(after.background).toBe('waves');
  expect(after.object).toBe('cube');
  expect(after.whiteDwarf).toBe(true);
});

test('a preset card with Enchant draws the enchanted version and applies it', async ({ page }) => {
  await seed(page, { quality: 'high', background: 'moire' });
  await page.addInitScript(() => {
    const look = (enchant: boolean) => ({ object: 'cube', background: 'waves', enchant });
    window.localStorage.setItem(
      'project-illusion:looks',
      JSON.stringify({
        version: 1,
        looks: [
          { id: 'plain', name: 'Plain sea', look: look(false) },
          { id: 'magic', name: 'Magic sea', look: look(true) },
        ],
      }),
    );
  });
  await page.goto('/');
  await page.locator('button.burger').click();
  const images = (): Promise<string[]> =>
    page
      .locator('#view-home .look-card canvas:not(.look-live)')
      .evaluateAll((all) => all.map((c) => (c as HTMLCanvasElement).toDataURL()));
  // Both are drawn and differ: the card with Enchant has its own picture.
  await expect
    .poll(async () => {
      const [a, b] = await images();
      const blank = await page.evaluate(() => {
        const c = document.createElement('canvas');
        c.width = 288;
        c.height = 216;
        return c.toDataURL();
      });
      return a !== blank && b !== blank && a !== b;
    })
    .toBe(true);
  const card = page.locator('#view-home .look-open', { hasText: 'Magic sea' });
  await card.hover();
  await card.click();
  await expect(card).toHaveAttribute('aria-pressed', 'true');
  const after = await saved(page);
  expect(after.enchant).toBe(true);
  expect(after.background).toBe('waves');
});

const OBJECTS = ['triangle', 'cube', 'mobius', 'square', 'pentagon', 'rhombus'] as const;

const finishTile = (page: Page, name: 'Liquid' | 'Stardust') =>
  page.getByRole('switch', { name, exact: true });
const plainNote = (page: Page) => page.getByText('Liquid and Stardust show the plain shape');

const settle = (page: Page): Promise<void> =>
  page.evaluate(
    () =>
      new Promise<void>((done) => {
        requestAnimationFrame(() => requestAnimationFrame(() => done()));
      }),
  );

for (const finish of ['Liquid', 'Stardust'] as const) {
  test(`${finish} draws on every object`, async ({ page }) => {
    test.setTimeout(300_000);
    await page.setViewportSize({ width: 800, height: 600 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await seed(page, { quality: 'high', background: 'tunnel', enchant: true, cubeSpin: true });
    await page.goto('/');
    await openSection(page, 'effects');
    await finishTile(page, finish).check();
    for (const object of OBJECTS) {
      await openSection(page, 'look');
      await page
        .locator(`[role=radiogroup][aria-label="Object"] button.tile[data-id="${object}"]`)
        .click();
      await settle(page);
    }
    expect((await saved(page)).finish).toBe(finish.toLowerCase());
    await openSection(page, 'effects');
    await finishTile(page, finish).uncheck();
    await settle(page);
    expect((await saved(page)).finish).toBe('none');
  });
}

test('only one finish is on at a time, and the dust slider goes with Stardust', async ({
  page,
}) => {
  await seed(page, { quality: 'high' });
  await page.goto('/');
  await openSection(page, 'effects');
  const dust = page.getByRole('slider', { name: 'Dust' });
  await expect(dust).toBeHidden();
  await finishTile(page, 'Liquid').check();
  await finishTile(page, 'Stardust').check();
  await expect(finishTile(page, 'Liquid')).not.toBeChecked();
  expect((await saved(page)).finish).toBe('stardust');
  await expect(dust).toBeVisible();
  await expect(dust).toBeDisabled();
  await expect(page.getByText('Ultra only', { exact: true })).toBeVisible();
  await expect(plainNote(page)).toBeHidden();
  await finishTile(page, 'Liquid').check();
  await expect(finishTile(page, 'Stardust')).not.toBeChecked();
  await expect(dust).toBeHidden();
});

test('below High the finish stays chosen and the effects page says it shows plain', async ({
  page,
}) => {
  await seed(page, { quality: 'low', finish: 'stardust' });
  await page.goto('/');
  await openSection(page, 'effects');
  await expect(finishTile(page, 'Stardust')).toBeChecked();
  await expect(plainNote(page)).toBeVisible();
  expect((await saved(page)).finish).toBe('stardust');
});

test('at Ultra the dust slider and the 60 fps switch work and are saved', async ({ page }) => {
  await page.route('**/api/system', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: '{"cpu":5,"memory":20,"power":"mains"}',
    }),
  );
  await seed(page, { quality: 'ultra', finish: 'stardust' });
  await page.goto('/');
  await openSection(page, 'effects');
  const dust = page.getByRole('slider', { name: 'Dust' });
  await expect(dust).toBeEnabled();
  await dust.press('End');
  expect((await saved(page)).dustDetail).toBe(100);
  await dust.press('Home');
  expect((await saved(page)).dustDetail).toBe(0);
  await openSection(page, 'performance');
  const fps = page.getByRole('switch', { name: 'Enchant, Liquid and Stardust at 60 fps' });
  await expect(fps).toBeEnabled();
  await page.getByText('Enchant, Liquid and Stardust at 60 fps').click();
  expect((await saved(page)).richFps).toBe(60);
  // Very high keeps the choice; High and below have 30 fps and no switch.
  const quality = page.getByRole('group', { name: 'Quality' });
  await quality.getByRole('button', { name: 'Ultra' }).press('ArrowRight');
  await expect(fps).toBeChecked();
  expect((await saved(page)).richFps).toBe(60);
  await quality.getByRole('button', { name: 'Very high', exact: true }).press('ArrowRight');
  await expect(fps).toBeDisabled();
  expect((await saved(page)).richFps).toBe(30);
  await expect(page.getByText(/Needs Very high or Ultra/)).toBeVisible();
  await quality.getByRole('button', { name: 'Very high', exact: true }).click();
  await expect(fps).toBeChecked();
});

test('the enchanted Fraser spiral draws at High, Very high and Ultra', async ({ page }) => {
  test.setTimeout(240_000);
  // A small picture: software WebGL draws the gas of Very high and Ultra very slowly.
  await page.setViewportSize({ width: 800, height: 600 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.route('**/api/system', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: '{"cpu":5,"memory":20,"power":"mains"}',
    }),
  );
  await seed(page, {
    quality: 'high',
    background: 'fraser',
    enchant: true,
    object: 'cube',
    cubeSpin: true,
    finish: 'liquid',
  });
  // A shader that does not compile logs a console error, which fails the test.
  await page.goto('/');
  await openSection(page, 'performance');
  for (const level of ['High', 'Very high', 'Ultra', 'High']) {
    const button = page
      .getByRole('group', { name: 'Quality' })
      .getByRole('button', { name: level, exact: true });
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('a');
    await page.mouse.move(500, 520);
    await page.mouse.move(700, 560, { steps: 8 });
    await settle(page);
  }
  // Back to the plain spiral and on again.
  await openBackgroundEffects(page);
  await enchant(page).uncheck();
  await settle(page);
  await enchant(page).check();
  await settle(page);
});

const reflection = (page: Page) => page.getByRole('slider', { name: 'Reflection' });

test('the Reflection slider goes with the enchanted Fraser spiral and is saved', async ({
  page,
}) => {
  await seed(page, { quality: 'high', background: 'fraser' });
  await page.goto('/');
  await openBackgroundEffects(page);
  await expect(reflection(page)).toBeHidden();
  await enchant(page).check();
  await expect(reflection(page)).toBeVisible();
  await expect(reflection(page)).toBeEnabled();
  await expect(reflection(page)).toHaveValue('50');
  await expect(reflection(page)).toHaveAttribute('aria-valuetext', '50 of 100, Default');
  await reflection(page).press('End');
  expect((await saved(page)).reflection).toBe(100);
  await reflection(page).press('Home');
  await expect(reflection(page)).toHaveAttribute('aria-valuetext', '0 of 100, Off');
  await reflection(page).press('ArrowRight');
  expect((await saved(page)).reflection).toBe(5);
  await openSection(page, 'look');
  await tile(page, 'tunnel').click();
  await openBackgroundEffects(page);
  await expect(reflection(page)).toBeHidden();
  await openSection(page, 'look');
  await tile(page, 'fraser').click();
  await page.reload();
  await openBackgroundEffects(page);
  await expect(reflection(page)).toHaveValue('5');
});

test('below High the Reflection slider is greyed under the Enchant note', async ({ page }) => {
  await seed(page, { quality: 'low', background: 'fraser', enchant: true, reflection: 30 });
  await page.goto('/');
  await openBackgroundEffects(page);
  await expect(reflection(page)).toBeVisible();
  await expect(reflection(page)).toBeDisabled();
  await expect(reflection(page)).toHaveValue('30');
  await expect(lowNote(page)).toBeVisible();
});

test('Reset puts the reflection back in the middle', async ({ page }) => {
  await seed(page, { quality: 'high', background: 'fraser', enchant: true, reflection: 15 });
  // The settings window has no scene and no burger: its pages are always there.
  await page.goto('/?view=settings');
  const effects = async (): Promise<void> => {
    await page.locator('.shell-nav-item[data-page=effects]').click();
    await page
      .locator('#page-effects')
      .getByRole('button', { name: 'Background', exact: true })
      .click();
  };
  await effects();
  await expect(reflection(page)).toHaveValue('15');
  await page.locator('.shell-nav-item[data-page=general]').click();
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(page.getByText('Settings reset.')).toBeVisible();
  expect((await saved(page)).reflection).toBe(50);
  // Reset turns Enchant off, so the slider goes until it is on again.
  await page.locator('.shell-nav-item[data-page=look]').click();
  await tile(page, 'fraser').click();
  await effects();
  await expect(reflection(page)).toBeHidden();
  await enchant(page).check();
  await expect(reflection(page)).toHaveValue('50');
});

test('the Aura tile toggles and saves on the black hole, and greys with its reason elsewhere', async ({
  page,
}) => {
  await seed(page, { quality: 'high', background: 'fraser', enchant: true, object: 'triangle' });
  await page.goto('/');
  await openSection(page, 'effects');
  const aura = page.getByRole('switch', { name: 'Aura', exact: true });
  const auraTile = page.locator('label.effect-tile[for=aura]');
  await expect(aura).toBeEnabled();
  await expect(aura).toBeChecked();
  await auraTile.click();
  await expect(aura).not.toBeChecked();
  await expect.poll(async () => (await saved(page)).aura).toBe(false);

  await openSection(page, 'look');
  await tile(page, 'tunnel').click();
  await openSection(page, 'effects');
  await expect(aura).toBeDisabled();
  await expect(auraTile).toHaveAttribute('title', 'Aura shows with the Fraser spiral and Enchant.');
  await expect(page.locator('#aura-note')).toBeHidden();

  await openSection(page, 'look');
  await tile(page, 'fraser').click();
  await page
    .locator('[role=radiogroup][aria-label="Object"] button.tile[data-id="mobius"]')
    .click();
  await openSection(page, 'effects');
  await expect(aura).toBeDisabled();
  await expect(auraTile).toHaveAttribute('title', 'The Mobius strip has no aura.');
  await expect(page.locator('#aura-note')).toHaveText('The Mobius strip has no aura.');
  expect((await saved(page)).aura).toBe(false);
});
