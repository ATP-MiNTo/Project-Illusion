import { describe, expect, it } from 'vitest';
import { SCENE_PALETTE_LENGTH, scenePalette } from './scene.ts';

function palette(
  hue: number,
  strength: number,
  turns = 0,
  rainbow = 0,
  soundHue = 0,
  scale = 1,
): number[] {
  const out = new Array<number>(SCENE_PALETTE_LENGTH).fill(-1);
  scenePalette(hue, strength, turns, rainbow, soundHue, scale, out);
  return out;
}

const close = (a: number[], b: number[]): void => {
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i] ?? NaN, 6));
};

describe('scenePalette', () => {
  it('matches the tuned colours at the default hue and strength', () => {
    // main: hue 225, saturation 0.78, lightness 0.5.
    const main = palette(225, 55).slice(6, 9);
    close(main, [0.11 ** 2.2, 0.305 ** 2.2, 0.89 ** 2.2]);
  });

  it('gives greys at strength 0', () => {
    const p = palette(100, 0);
    for (let i = 0; i < 5; i += 1) {
      expect(p[i * 3]).toBeCloseTo(p[i * 3 + 1] ?? NaN, 6);
      expect(p[i * 3]).toBeCloseTo(p[i * 3 + 2] ?? NaN, 6);
    }
  });

  it('gets brighter from deep to hot', () => {
    const p = palette(225, 0);
    for (let i = 1; i < 5; i += 1) expect(p[i * 3]).toBeGreaterThan(p[(i - 1) * 3] ?? 1);
  });

  it('wraps the hue and stays in range at full strength', () => {
    close(palette(-135, 100), palette(225, 100));
    for (const v of palette(18, 100)) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('turns with the rainbow and the sound hue, and dims with the strength scale', () => {
    close(palette(225, 55, 0.25, 1), palette(315, 55, 0, 1));
    close(palette(225, 55, 0, 0, 0.25), palette(315, 55));
    close(palette(225, 55, 0, 0, 0, 0), palette(225, 0));
  });
});
