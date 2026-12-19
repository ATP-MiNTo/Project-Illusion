import { describe, expect, it } from 'vitest';
import { FX_RAINBOW_FLOOR, fxApplyHsl, fxHslToRgb, fxIsIdentity, fxRgbToHsl } from './fx.ts';

function hsl(r: number, g: number, b: number): number[] {
  const out = [0, 0, 0];
  fxRgbToHsl(r, g, b, out);
  return out;
}

function rgb(h: number, s: number, l: number): number[] {
  const out = [0, 0, 0];
  fxHslToRgb(h, s, l, out);
  return out;
}

describe('fxIsIdentity', () => {
  it('holds only with no rainbow, no sound hue and full strength', () => {
    expect(fxIsIdentity(0, 0, 1)).toBe(true);
    expect(fxIsIdentity(0.0005, 0.0001, 1)).toBe(true);
    expect(fxIsIdentity(0.01, 0, 1)).toBe(false);
    expect(fxIsIdentity(0, 0.01, 1)).toBe(false);
    expect(fxIsIdentity(0, -0.01, 1)).toBe(false);
    expect(fxIsIdentity(0, 0, 0.9)).toBe(false);
  });
});

describe('fxRgbToHsl', () => {
  it('gives the known hues of the primaries', () => {
    expect(hsl(1, 0, 0)).toEqual([0, 1, 0.5]);
    const green = hsl(0, 1, 0);
    expect(green[0]).toBeCloseTo(1 / 3, 10);
    const blue = hsl(0, 0, 1);
    expect(blue[0]).toBeCloseTo(2 / 3, 10);
  });

  it('wraps red hues below zero into 0 to 1', () => {
    const h = hsl(1, 0, 0.5)[0] as number;
    expect(h).toBeGreaterThan(0.9);
    expect(h).toBeLessThan(1);
  });

  it('gives zero hue and saturation for greys', () => {
    expect(hsl(0.4, 0.4, 0.4)).toEqual([0, 0, 0.4]);
    expect(hsl(0, 0, 0)).toEqual([0, 0, 0]);
  });
});

describe('fxHslToRgb', () => {
  it('converts the primaries', () => {
    expect(rgb(0, 1, 0.5)).toEqual([1, 0, 0]);
    const g = rgb(1 / 3, 1, 0.5);
    expect(g[0]).toBeCloseTo(0, 10);
    expect(g[1]).toBeCloseTo(1, 10);
    expect(g[2]).toBeCloseTo(0, 10);
  });

  it('gives grey for zero saturation', () => {
    expect(rgb(0.7, 0, 0.3)).toEqual([0.3, 0.3, 0.3]);
  });

  it('round trips with fxRgbToHsl', () => {
    for (const [r, g, b] of [
      [0.8, 0.2, 0.4],
      [0.1, 0.6, 0.9],
      [0.5, 0.9, 0.2],
      [0.3, 0.3, 0.7],
    ] as const) {
      const [h, s, l] = hsl(r, g, b) as [number, number, number];
      const back = rgb(h, s, l);
      expect(back[0]).toBeCloseTo(r, 9);
      expect(back[1]).toBeCloseTo(g, 9);
      expect(back[2]).toBeCloseTo(b, 9);
    }
  });
});

describe('fxApplyHsl', () => {
  const apply = (
    h: number,
    s: number,
    l: number,
    turns: number,
    rainbow: number,
    sound: number,
    scale: number,
  ): number[] => {
    const out = [0, 0, 0];
    fxApplyHsl(h, s, l, turns, rainbow, sound, scale, out);
    return out;
  };

  it('leaves the colour alone when nothing is applied', () => {
    const out = apply(0.3, 0.6, 0.5, 0, 0, 0, 1);
    const expected = rgb(0.3, 0.6, 0.5);
    out.forEach((v, i) => expect(v).toBeCloseTo(expected[i] as number, 10));
  });

  it('turns the hue by the rainbow turns at full rainbow', () => {
    const out = apply(0.1, 0.6, 0.5, 0.25, 1, 0, 1);
    const expected = rgb(0.35, 0.6, 0.5);
    out.forEach((v, i) => expect(v).toBeCloseTo(expected[i] as number, 10));
  });

  it('applies the sound hue only as far as the rainbow is off', () => {
    const full = apply(0.1, 0.6, 0.5, 0, 1, 0.3, 1);
    const none = apply(0.1, 0.6, 0.5, 0, 1, 0, 1);
    expect(full).toEqual(none);
    const sound = apply(0.1, 0.6, 0.5, 0, 0, 0.3, 1);
    const expected = rgb(0.4, 0.6, 0.5);
    sound.forEach((v, i) => expect(v).toBeCloseTo(expected[i] as number, 10));
  });

  it('wraps a hue past 1 and below 0', () => {
    const a = apply(0.9, 0.5, 0.5, 0.3, 1, 0, 1);
    const b = apply(0.2, 0.5, 0.5, 0, 0, 0, 1);
    a.forEach((v, i) => expect(v).toBeCloseTo(b[i] as number, 9));
    const c = apply(0.1, 0.5, 0.5, -0.3, 1, 0, 1);
    const d = apply(0.8, 0.5, 0.5, 0, 0, 0, 1);
    c.forEach((v, i) => expect(v).toBeCloseTo(d[i] as number, 9));
  });

  it('lifts a grey colour to the rainbow floor at full rainbow', () => {
    const out = apply(0, 0, 0.5, 0, 1, 0, 1);
    const expected = rgb(0, FX_RAINBOW_FLOOR, 0.5);
    out.forEach((v, i) => expect(v).toBeCloseTo(expected[i] as number, 10));
    expect(out[0]).not.toBeCloseTo(out[1] as number, 3);
  });

  it('scales saturation by the strength scale and keeps lightness', () => {
    const out = apply(0.3, 0.8, 0.4, 0, 0, 0, 0);
    expect(out[0]).toBeCloseTo(0.4, 10);
    expect(out[1]).toBeCloseTo(0.4, 10);
    expect(out[2]).toBeCloseTo(0.4, 10);
  });
});
