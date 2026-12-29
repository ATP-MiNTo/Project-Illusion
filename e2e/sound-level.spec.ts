import { SETTINGS_KEY, expect, test } from './fixtures.ts';
import type { Page } from '@playwright/test';

/**
 * Sound level changes how strong a background looks, never how fast it moves. The page is left as
 * it is: the test reads the `uTime` and loudness uniforms it sends to WebGL. The loudness must
 * arrive, and the clock must keep pace with the time between frames. The loop caps one frame at
 * 100 ms, so the test caps it too.
 */

const PLAIN = [
  'tunnel',
  'grid',
  'moire',
  'waves',
  'cafe',
  'scintillating',
  'zollner',
  'fraser',
] as const;
const ENCHANTABLE = ['tunnel', 'grid', 'waves', 'fraser'] as const;
const FRAME_CAP_MS = 100;
/** The loudness eases in: by now it is close to full. */
const EASE_MS = 1500;

// Software WebGL draws slowly, the enchanted scenes most of all.
test.describe.configure({ timeout: 90_000 });
// A small picture keeps each frame cheap.
test.use({ viewport: { width: 640, height: 400 } });

interface Probe {
  /** Seconds the pattern clock advanced while loud, and the capped seconds that passed. */
  clock: number;
  real: number;
  frames: number;
  /** The highest loudness a shader was given. */
  loudest: number;
}

/** A loud sound that never ends, and a record of the clock as the page sends it to WebGL. */
async function fakeSoundAndProbe(page: Page): Promise<void> {
  await page.route('**/api/audio', (route) =>
    route.fulfill({ contentType: 'application/json', body: '{"available":true,"reason":null}' }),
  );
  await page.addInitScript(
    ([cap, ease]) => {
      const realFetch = window.fetch.bind(window);
      // A routed reply ends at once and the page then drops the levels, so the stream is faked here.
      let heard = Infinity;
      window.fetch = (input, init) => {
        if (input !== '/api/audio/stream') return realFetch(input, init);
        let timer = 0;
        heard = Math.min(heard, performance.now());
        const line = new TextEncoder().encode('{"l":0.9,"b":0.5,"m":0.5,"t":0.3}\n');
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            timer = window.setInterval(() => controller.enqueue(line), 30);
            init?.signal?.addEventListener('abort', () => {
              window.clearInterval(timer);
              controller.error(new DOMException('aborted', 'AbortError'));
            });
          },
          cancel() {
            window.clearInterval(timer);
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

      const probe = { clock: 0, real: 0, frames: 0, loudest: 0 };
      Object.assign(window, { soundProbe: probe });
      const names = new WeakMap<WebGLUniformLocation, [WebGLProgram, string]>();
      const last = new WeakMap<WebGLProgram, { time: number; now: number }>();
      const proto = WebGL2RenderingContext.prototype;
      // The originals, always called with the context they belong to.
      const real = Object.getOwnPropertyDescriptors(proto);
      const locate = real.getUniformLocation.value as typeof proto.getUniformLocation;
      const send = real.uniform1f.value as typeof proto.uniform1f;
      proto.getUniformLocation = function (program, name) {
        const location = locate.call(this, program, name);
        if (location) names.set(location, [program, name]);
        return location;
      };
      proto.uniform1f = function (location, value) {
        send.call(this, location, value);
        const named = location ? names.get(location) : undefined;
        if (!named) return;
        const [program, name] = named;
        if (name === 'uSound' || name === 'uLoud') probe.loudest = Math.max(probe.loudest, value);
        if (name !== 'uTime') return;
        const before = last.get(program);
        last.set(program, { time: value, now });
        // Only loud frames count. A step back is the loop's seam.
        if (!before || now - heard < ease || value <= before.time) return;
        probe.clock += value - before.time;
        probe.real += Math.min(now - before.now, cap) / 1000;
        probe.frames += 1;
      };
    },
    [FRAME_CAP_MS, EASE_MS] as const,
  );
}

async function open(page: Page, settings: Record<string, unknown>): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await fakeSoundAndProbe(page);
  await page.addInitScript(
    ([key, value]) => {
      window.localStorage.setItem(key, value);
    },
    [
      SETTINGS_KEY,
      JSON.stringify({ version: 1, settings: { soundLevel: true, ...settings } }),
    ] as const,
  );
  await page.goto('/');
}

const probe = (page: Page): Promise<Probe> =>
  page.evaluate(() => (window as unknown as { soundProbe: Probe }).soundProbe);

/** Waits for loud frames, then checks the loudness arrived and the clock ran at its own speed. */
async function expectSteadyClock(page: Page): Promise<void> {
  await expect.poll(async () => (await probe(page)).frames, { timeout: 60_000 }).toBeGreaterThan(8);
  const { clock, real, loudest } = await probe(page);
  expect(clock / real).toBeGreaterThan(0.9);
  expect(clock / real).toBeLessThan(1.1);
  expect(loudest).toBeGreaterThan(0.5);
}

// A fixed level: Auto steps down under software WebGL, and Low pauses the sound.
for (const background of PLAIN) {
  test(`full loudness does not speed up ${background}`, async ({ page }) => {
    await open(page, { quality: 'medium', background });
    await expectSteadyClock(page);
  });
}

for (const background of ENCHANTABLE) {
  test(`full loudness does not speed up the enchanted ${background}`, async ({ page }) => {
    await open(page, { quality: 'high', background, enchant: true });
    await expectSteadyClock(page);
  });
}
