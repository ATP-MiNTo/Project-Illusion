export type Rgb = readonly [number, number, number];

export interface Theme {
  /** Object face shades, light to dark. */
  readonly top: Rgb;
  readonly left: Rgb;
  readonly right: Rgb;
  readonly dark: Rgb;
  /** Moving light on the cube edges. */
  readonly highlight: Rgb;
  /** Background palette, already dimmed (except `fraserMid`). */
  readonly bgDark: Rgb;
  readonly bgMid: Rgb;
  readonly bgLine: Rgb;
  readonly bgAccent: Rgb;
  /** Flat middle tone of the Fraser spiral, `#999` at strength 0. Never dimmed. */
  readonly fraserMid: Rgb;
}

// PLACEHOLDER(owner): how far backgrounds are dimmed (1 = full brightness). One constant.
export const BACKGROUND_DIM = 0.55;

/** Lightness per colour role. Fixed so that contrast holds at every hue and strength. */
const L = {
  top: 0.84,
  left: 0.68,
  right: 0.5,
  dark: 0.34,
  highlight: 0.96,
  bgDark: 0.07,
  bgMid: 0.3,
  bgLine: 0.62,
  bgAccent: 0.58,
  fraserMid: 0.6,
} as const;

/** Saturation scale per role, multiplied by strength (0 to 1). */
const S = {
  shade: 0.85,
  highlight: 0.5,
  bg: 0.8,
  fraserMid: 0.5,
  accent: 0.9,
} as const;

/** Writes the colour of an HSL triple into `out`. */
function hslInto(out: number[], h: number, s: number, l: number): void {
  const hh = (((h % 360) + 360) % 360) / 360;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const ch = (t: number): number => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  out[0] = ch(hh + 1 / 3);
  out[1] = ch(hh);
  out[2] = ch(hh - 1 / 3);
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  const out = [0, 0, 0];
  hslInto(out, h, s, l);
  return [out[0] ?? 0, out[1] ?? 0, out[2] ?? 0];
}

function dim(c: Rgb, base: Rgb, amount: number): Rgb {
  return [
    base[0] + (c[0] - base[0]) * amount,
    base[1] + (c[1] - base[1]) * amount,
    base[2] + (c[2] - base[2]) * amount,
  ];
}

/** A colour layer: the hue in degrees and the strength from 0 to 100. */
export interface LayerColour {
  readonly hue: number;
  readonly strength: number;
}

/**
 * The colours of the scenes. The object roles (faces and highlight) come from the object colour,
 * the background roles from the background colour. The interface uses neither: the panel has one
 * fixed neutral look of its own.
 */
export function deriveTheme(object: LayerColour, background: LayerColour): Theme {
  const ko = Math.min(1, Math.max(0, object.strength / 100));
  const kb = Math.min(1, Math.max(0, background.strength / 100));
  const obj = (l: number, s: number): Rgb => hslToRgb(object.hue, s * ko, l);
  const bg = (l: number, s: number): Rgb => hslToRgb(background.hue, s * kb, l);
  const bgDark = bg(L.bgDark, S.bg);
  return {
    top: obj(L.top, S.shade),
    left: obj(L.left, S.shade),
    right: obj(L.right, S.shade),
    dark: obj(L.dark, S.shade),
    highlight: obj(L.highlight, S.highlight),
    bgDark,
    bgMid: dim(bg(L.bgMid, S.bg), bgDark, BACKGROUND_DIM),
    bgLine: dim(bg(L.bgLine, S.bg), bgDark, BACKGROUND_DIM),
    bgAccent: dim(bg(L.bgAccent, S.accent), bgDark, BACKGROUND_DIM),
    fraserMid: bg(L.fraserMid, S.fraserMid),
  };
}

export function toHex(c: Rgb): string {
  const part = (v: number): string =>
    Math.round(Math.min(1, Math.max(0, v)) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${part(c[0])}${part(c[1])}${part(c[2])}`;
}

/** WCAG relative luminance of an sRGB colour. */
export function luminance(c: Rgb): number {
  const lin = (v: number): number => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
