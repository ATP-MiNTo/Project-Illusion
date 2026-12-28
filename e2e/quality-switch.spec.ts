import type { Page } from '@playwright/test';
import { expect, seedSettings, test } from './fixtures.ts';

// Changing the canvas size clears it. A draw must follow before the browser shows the next frame,
// or the picture flashes black.

type Entry = 'size' | 'draw' | 'frame';

/** Records real size changes of the main canvas, draws straight to it, and animation frames. */
async function watchCanvas(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const log: string[] = [];
    Object.assign(window, { canvasLog: log });
    interface Side {
      get(this: HTMLCanvasElement): number;
      set(this: HTMLCanvasElement, value: number): void;
    }
    for (const side of ['width', 'height'] as const) {
      const own = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, side) as Side;
      Object.defineProperty(HTMLCanvasElement.prototype, side, {
        configurable: true,
        get(this: HTMLCanvasElement): number {
          return own.get.call(this);
        },
        set(this: HTMLCanvasElement, value: number) {
          const before = own.get.call(this);
          own.set.call(this, value);
          if (this.className === 'stage' && before !== value) log.push('size');
        },
      });
    }
    type Draw = (this: WebGL2RenderingContext, ...args: number[]) => void;
    const gl = WebGL2RenderingContext.prototype;
    for (const name of ['drawArrays', 'drawElements'] as const) {
      const draw: unknown = Reflect.get(gl, name);
      Reflect.set(gl, name, function (this: WebGL2RenderingContext, ...args: number[]) {
        const main = (this.canvas as HTMLCanvasElement).className === 'stage';
        if (main && this.getParameter(this.FRAMEBUFFER_BINDING) === null) log.push('draw');
        (draw as Draw).apply(this, args);
      });
    }
    const frame = (): void => {
      // Only the mark between a change and its draw matters.
      if (log.at(-1) !== 'frame') log.push('frame');
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
}

const takeLog = (page: Page): Promise<Entry[]> =>
  page.evaluate(() => (window as unknown as { canvasLog: Entry[] }).canvasLog.splice(0));

/** Waits for a size change, then checks that each one is drawn over before the next frame. */
async function expectDrawnAfterResize(page: Page, what: string): Promise<void> {
  const log: Entry[] = [];
  await expect
    .poll(
      async () => {
        log.push(...(await takeLog(page)));
        const last = log.lastIndexOf('size');
        return last >= 0 && log.slice(last).includes('frame');
      },
      { message: `${what}: the canvas changed size` },
    )
    .toBe(true);
  const blank = log.filter((entry, i) => {
    if (entry !== 'size') return false;
    const next = log.slice(i + 1).find((e) => e !== 'size');
    return next !== 'draw';
  });
  expect(blank, `${what}: size changes shown with nothing drawn`).toEqual([]);
}

test('a change of quality or window size never shows an empty canvas', async ({ page }) => {
  await seedSettings(page);
  await watchCanvas(page);
  await page.goto('/');
  await page.locator('button.burger').click();
  await page.locator('button.customise-btn').click();
  await page.locator('.shell-nav-item[data-page="performance"]').click();
  const choose = (name: string): Promise<void> =>
    page.locator('#page-performance').getByRole('button', { name, exact: true }).click();

  // The page starts on Auto, which may have stepped down already: choose High first and wait for
  // it to be drawn, so that each step below changes the level.
  await choose('High');
  await expect(
    page.locator('#page-performance').getByRole('button', { name: 'High', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  // High draws at full size, and the canvas takes a new size only in the task that draws it.
  await expect(page.locator('canvas.stage')).toHaveJSProperty('width', 1280);

  // Medium and Low draw at a smaller render scale than High, so each step changes the size.
  for (const name of ['Medium', 'Low', 'High']) {
    await takeLog(page);
    await choose(name);
    await expectDrawnAfterResize(page, name);
  }

  await takeLog(page);
  await page.setViewportSize({ width: 1000, height: 700 });
  await expectDrawnAfterResize(page, 'window resize');
});
