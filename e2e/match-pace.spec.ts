import { SETTINGS_KEY, expect, seedSettings, test } from './fixtures.ts';
import type { Page } from '@playwright/test';

/**
 * Match pace. A faked audio stream plays a beat at a slow or a fast tempo, and the test reads the
 * `uTime` clock the page sends to WebGL: slower than real time for the slow song, faster for the
 * fast one, and real time when the tile is off.
 */

const FRAME_CAP_MS = 100;

test.describe.configure({ timeout: 90_000 });

interface Probe {
  clock: number;
  real: number;
  /** Audio streams opened, and how many are open now. */
  opened: number;
  open: number;
}

async function fakeSoundAndProbe(page: Page, bpm: number): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.route('**/api/audio', (route) =>
    route.fulfill({ contentType: 'application/json', body: '{"available":true,"reason":null}' }),
  );
  await page.addInitScript(
    ([tempo, cap]) => {
      const probe = { clock: 0, real: 0, opened: 0, open: 0 };
      Object.assign(window, { paceProbe: probe });
      const beat = 60_000 / tempo;
      const line = (at: number): string => {
        const hit = Math.exp((-(at % beat) / 1000) * 14);
        const even = Math.floor(at / beat) % 2 === 0;
        const b = 0.1 + (even ? 0.8 : 0.1) * hit;
        const m = 0.2 + (even ? 0.1 : 0.6) * hit;
        const t = 0.05 + 0.5 * Math.exp((-(at % (beat / 2)) / 1000) * 40);
        return `{"l":0.7,"b":${b.toFixed(3)},"m":${m.toFixed(3)},"t":${t.toFixed(3)}}\n`;
      };
      const realFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        if (input !== '/api/audio/stream') return realFetch(input, init);
        let timer = 0;
        probe.opened += 1;
        probe.open += 1;
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            const start = performance.now();
            let sent = 0;
            // A slow page delays the timer, so every frame that is due goes out, one per chunk.
            timer = window.setInterval(() => {
              const due = Math.floor((performance.now() - start) / 16);
              for (; sent < due; sent += 1) {
                controller.enqueue(new TextEncoder().encode(line(sent * 16)));
              }
            }, 16);
            init?.signal?.addEventListener('abort', () => {
              probe.open -= 1;
              window.clearInterval(timer);
              controller.error(new DOMException('aborted', 'AbortError'));
            });
          },
        });
        return Promise.resolve(new Response(body));
      };

      let now = 0;
      const realFrame = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (callback) =>
        realFrame((t) => {
          now = t;
          callback(t);
        });

      const times = new WeakMap<WebGLUniformLocation, WebGLProgram>();
      const last = new WeakMap<WebGLProgram, { time: number; now: number }>();
      const proto = WebGL2RenderingContext.prototype;
      const real = Object.getOwnPropertyDescriptors(proto);
      const locate = real.getUniformLocation.value as typeof proto.getUniformLocation;
      const send = real.uniform1f.value as typeof proto.uniform1f;
      proto.getUniformLocation = function (program, name) {
        const location = locate.call(this, program, name);
        if (location && name === 'uTime') times.set(location, program);
        return location;
      };
      proto.uniform1f = function (location, value) {
        send.call(this, location, value);
        const program = location ? times.get(location) : undefined;
        if (!program) return;
        const before = last.get(program);
        last.set(program, { time: value, now });
        // A step back is the loop's seam.
        if (!before || value <= before.time) return;
        probe.clock += value - before.time;
        probe.real += Math.min(now - before.now, cap) / 1000;
      };
    },
    [bpm, FRAME_CAP_MS] as const,
  );
}

const SCENE = { quality: 'medium', background: 'tunnel' };

async function open(page: Page, bpm: number, settings: Record<string, unknown>): Promise<void> {
  // A small picture keeps each frame cheap under software WebGL.
  await page.setViewportSize({ width: 640, height: 400 });
  await fakeSoundAndProbe(page, bpm);
  await page.addInitScript(
    ([key, value]) => {
      window.localStorage.setItem(key, value);
    },
    [SETTINGS_KEY, JSON.stringify({ version: 1, settings: { ...SCENE, ...settings } })] as const,
  );
  await page.goto('/');
}

/** The same light scene with the settings left as the page saves them, across a reload. */
async function openSeeded(page: Page): Promise<void> {
  await page.setViewportSize({ width: 640, height: 400 });
  await fakeSoundAndProbe(page, 120);
  // A fixed level: Auto steps down to Low on a slow machine, and Low turns the sound tiles off.
  await seedSettings(page, { version: 1, settings: SCENE });
  await page.goto('/');
}

const probe = (page: Page): Promise<Probe> =>
  page.evaluate(() => ({ ...(window as unknown as { paceProbe: Probe }).paceProbe }));

/** Pattern-clock seconds per real second, over the next two seconds of frames. */
async function clockRate(page: Page): Promise<number> {
  const from = await probe(page);
  await page.waitForTimeout(2000);
  const to = await probe(page);
  return (to.clock - from.clock) / (to.real - from.real);
}

async function openEffects(page: Page): Promise<void> {
  await page.locator('button.burger').click();
  await page.locator('button.customise-btn').click();
  await page.locator('.shell-nav-item[data-page="effects"]').click();
}

const tile = (page: Page) => page.locator('#sound-pace');

test('sits between Sound level and Sound frequency, off by default, and is saved', async ({
  page,
}) => {
  await openSeeded(page);
  await openEffects(page);
  const names = page.getByRole('group', { name: 'Reactions' }).first().locator('.effect-name');
  await expect(names).toHaveText([
    'Cursor',
    'Keyboard',
    'Sound level',
    'Match pace',
    'Sound frequency',
  ]);
  await expect(tile(page)).not.toBeChecked();
  expect((await probe(page)).opened).toBe(0);
  await tile(page).click();
  await page.reload();
  await openEffects(page);
  await expect(tile(page)).toBeChecked();
});

test('alone opens the stream with no sensitivity slider, and off closes it', async ({ page }) => {
  await openSeeded(page);
  await openEffects(page);
  await tile(page).click();
  await expect.poll(async () => (await probe(page)).open).toBe(1);
  await expect(page.getByText('Listening', { exact: true })).toBeVisible();
  await expect(page.getByRole('slider', { name: 'Sound sensitivity', exact: true })).toBeHidden();
  await tile(page).click();
  await expect.poll(async () => (await probe(page)).open).toBe(0);
});

// Sound level keeps the stream open when Match pace is switched off.
test('a slow beat runs slower than the slider, and off is 1x', async ({ page }) => {
  await open(page, 66, { soundPace: true, soundLevel: true });
  await expect.poll(() => clockRate(page), { timeout: 45_000 }).toBeLessThan(0.8);

  await openEffects(page);
  await tile(page).click();
  await expect(tile(page)).not.toBeChecked();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(3000);
  const off = await clockRate(page);
  expect(off).toBeGreaterThan(0.9);
  expect(off).toBeLessThan(1.1);
  expect(await probe(page)).toMatchObject({ opened: 1, open: 1 });
});

for (const background of ['tunnel', 'fraser']) {
  test(`a fast beat runs faster than the slider on ${background}`, async ({ page }) => {
    await open(page, 168, { soundPace: true, background });
    await expect.poll(() => clockRate(page), { timeout: 45_000 }).toBeGreaterThan(1.2);
  });
}
