export type Rgb = readonly [number, number, number];

export interface Theme {
  /** Object face shades, light to dark. */
  readonly top: Rgb;
  readonly left: Rgb;
  readonly right: Rgb;
  readonly dark: Rgb;
  /** Moving light on the cube edges and trident prongs. */
  readonly highlight: Rgb;
  /** Background palette, already dimmed (except `fraserMid`). */
  readonly bgDark: Rgb;
  readonly bgMid: Rgb;
  readonly bgLine: Rgb;
  readonly bgAccent: Rgb;
  /** Flat middle tone of the Fraser spiral, `#999` at strength 0. Never dimmed. */
  readonly fraserMid: Rgb;
  /** Interface colours. */
  readonly accent: Rgb;
  readonly panel: Rgb;
  readonly text: Rgb;
  readonly textMuted: Rgb;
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
  accent: 0.66,
  panel: 0.08,
  text: 0.95,
  textMuted: 0.72,
} as const;

/** Saturation scale per role, multiplied by strength (0 to 1). */
const S = {
  shade: 0.85,
  highlight: 0.5,
  bg: 0.8,
  fraserMid: 0.5,
  accent: 0.9,
  panel: 0.35,
  text: 0.12,
} as const;

function hslToRgb(h: number, s: number, l: number): Rgb {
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
  return [ch(hh + 1 / 3), ch(hh), ch(hh - 1 / 3)];
}

function dim(c: Rgb, base: Rgb, amount: number): Rgb {
  return [
    base[0] + (c[0] - base[0]) * amount,
    base[1] + (c[1] - base[1]) * amount,
    base[2] + (c[2] - base[2]) * amount,
  ];
}

export function deriveTheme(hue: number, strength: number): Theme {
  const k = Math.min(1, Math.max(0, strength / 100));
  const role = (l: number, s: number): Rgb => hslToRgb(hue, s * k, l);
  const bgDark = role(L.bgDark, S.bg);
  return {
    top: role(L.top, S.shade),
    left: role(L.left, S.shade),
    right: role(L.right, S.shade),
    dark: role(L.dark, S.shade),
    highlight: role(L.highlight, S.highlight),
    bgDark,
    bgMid: dim(role(L.bgMid, S.bg), bgDark, BACKGROUND_DIM),
    bgLine: dim(role(L.bgLine, S.bg), bgDark, BACKGROUND_DIM),
    bgAccent: dim(role(L.bgAccent, S.accent), bgDark, BACKGROUND_DIM),
    fraserMid: role(L.fraserMid, S.fraserMid),
    accent: role(L.accent, S.accent),
    panel: role(L.panel, S.panel),
    text: role(L.text, S.text),
    textMuted: role(L.textMuted, S.text),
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
