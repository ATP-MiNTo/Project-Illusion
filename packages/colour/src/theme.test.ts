import { describe, expect, it } from 'vitest';
import { BACKGROUND_DIM, contrastRatio, deriveTheme, luminance, toHex } from './theme.ts';
import type { Rgb } from './theme.ts';

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [1, 1, 1];

function isGrey(c: Rgb): boolean {
  return Math.abs(c[0] - c[1]) < 1e-9 && Math.abs(c[1] - c[2]) < 1e-9;
}

describe('toHex', () => {
  it('formats and pads', () => {
    expect(toHex(BLACK)).toBe('#000000');
    expect(toHex(WHITE)).toBe('#ffffff');
    expect(toHex([1, 0, 0.5])).toBe('#ff0080');
    expect(toHex([0.02, 0, 0])).toBe('#050000');
  });

  it('clamps out of range channels', () => {
    expect(toHex([2, -1, 0.5])).toBe('#ff0080');
  });
});

describe('luminance and contrast', () => {
  it('gives 0 for black and 1 for white', () => {
    expect(luminance(BLACK)).toBe(0);
    expect(luminance(WHITE)).toBeCloseTo(1, 10);
  });

  it('weights green most and blue least', () => {
    expect(luminance([0, 1, 0])).toBeGreaterThan(luminance([1, 0, 0]));
    expect(luminance([1, 0, 0])).toBeGreaterThan(luminance([0, 0, 1]));
  });

  it('uses the linear segment for very dark channels', () => {
    expect(luminance([0.03, 0.03, 0.03])).toBeCloseTo(0.03 / 12.92, 10);
  });

  it('gives 21 for black on white, either way round, and 1 for equal colours', () => {
    expect(contrastRatio(BLACK, WHITE)).toBeCloseTo(21, 6);
    expect(contrastRatio(WHITE, BLACK)).toBeCloseTo(21, 6);
    expect(contrastRatio([0.4, 0.5, 0.6], [0.4, 0.5, 0.6])).toBe(1);
  });
});

describe('deriveTheme', () => {
  const faces = ['top', 'left', 'right', 'dark'] as const;

  it('keeps every channel within 0 to 1 over the whole hue and strength range', () => {
    for (let hue = -360; hue <= 720; hue += 45) {
      for (const strength of [-20, 0, 33, 100, 150]) {
        const t = deriveTheme({ hue, strength }, { hue: hue + 90, strength });
        for (const c of Object.values(t)) {
          for (const v of c) {
            expect(v).toBeGreaterThanOrEqual(-1e-9);
            expect(v).toBeLessThanOrEqual(1 + 1e-9);
          }
        }
      }
    }
  });

  it('orders the object faces light to dark at every hue', () => {
    for (let hue = 0; hue < 360; hue += 30) {
      const t = deriveTheme({ hue, strength: 80 }, { hue, strength: 80 });
      const lum = faces.map((f) => luminance(t[f]));
      expect(lum[0]).toBeGreaterThan(lum[1] as number);
      expect(lum[1]).toBeGreaterThan(lum[2] as number);
      expect(lum[2]).toBeGreaterThan(lum[3] as number);
    }
  });

  it('keeps the object clearly visible against the background at every hue', () => {
    for (let hue = 0; hue < 360; hue += 15) {
      const t = deriveTheme({ hue, strength: 100 }, { hue, strength: 100 });
      expect(contrastRatio(t.top, t.bgDark)).toBeGreaterThan(4.5);
    }
  });

  it('makes every colour grey at strength 0, with the Fraser middle tone at #999', () => {
    const t = deriveTheme({ hue: 200, strength: 0 }, { hue: 40, strength: 0 });
    for (const c of Object.values(t) as Rgb[]) expect(isGrey(c)).toBe(true);
    expect(toHex(t.fraserMid)).toBe('#999999');
  });

  it('takes the object roles from the object colour and the background roles from the background', () => {
    const a = deriveTheme({ hue: 10, strength: 90 }, { hue: 200, strength: 40 });
    const b = deriveTheme({ hue: 10, strength: 90 }, { hue: 300, strength: 70 });
    const c = deriveTheme({ hue: 120, strength: 20 }, { hue: 200, strength: 40 });
    for (const role of [...faces, 'highlight'] as const) expect(a[role]).toEqual(b[role]);
    for (const role of ['bgDark', 'bgMid', 'bgLine', 'bgAccent', 'fraserMid'] as const) {
      expect(a[role]).toEqual(c[role]);
    }
    expect(a.top).not.toEqual(c.top);
    expect(a.bgDark).not.toEqual(b.bgDark);
  });

  it('wraps hue so that 0, 360 and -360 are the same colour', () => {
    const a = deriveTheme({ hue: 0, strength: 60 }, { hue: 0, strength: 60 });
    const b = deriveTheme({ hue: 360, strength: 60 }, { hue: -360, strength: 60 });
    for (const k of Object.keys(a) as (keyof typeof a)[]) {
      a[k].forEach((v, i) => expect(b[k][i]).toBeCloseTo(v, 9));
    }
  });

  it('clamps strength outside 0 to 100', () => {
    const lo = deriveTheme({ hue: 50, strength: -5 }, { hue: 50, strength: -5 });
    const zero = deriveTheme({ hue: 50, strength: 0 }, { hue: 50, strength: 0 });
    const hi = deriveTheme({ hue: 50, strength: 500 }, { hue: 50, strength: 500 });
    const full = deriveTheme({ hue: 50, strength: 100 }, { hue: 50, strength: 100 });
    expect(lo).toEqual(zero);
    expect(hi).toEqual(full);
  });

  it('dims backgrounds towards bgDark but not the Fraser middle tone', () => {
    expect(BACKGROUND_DIM).toBeGreaterThan(0);
    expect(BACKGROUND_DIM).toBeLessThan(1);
    const t = deriveTheme({ hue: 90, strength: 100 }, { hue: 90, strength: 100 });
    expect(luminance(t.bgMid)).toBeGreaterThan(luminance(t.bgDark));
    expect(luminance(t.bgLine)).toBeGreaterThan(luminance(t.bgMid));
    expect(luminance(t.fraserMid)).toBeGreaterThan(luminance(t.bgMid));
  });

  it('is deterministic', () => {
    const args = [
      { hue: 77, strength: 66 },
      { hue: 11, strength: 22 },
    ] as const;
    expect(deriveTheme(...args)).toEqual(deriveTheme(...args));
  });
});
