/**
 * The colour animation maths of the background shaders, on the CPU. It mirrors `fxApply` in
 * `apps/web/src/viewport/fx-glsl.ts` step for step (same floor, clamp, fract and mod rules), so a
 * colour worked out here equals the one the shader would work out per pixel. Pure: results go into
 * a caller's array, so a frame allocates nothing.
 */

/** A grey theme still shows a rainbow: the saturation is lifted to this floor. */
export const FX_RAINBOW_FLOOR = 0.5;
/** Below this rainbow the hue turn does not apply, and `fxIsIdentity` may hold. */
export const FX_RAINBOW_EPSILON = 0.001;

/** GLSL `mod`: the result has the sign of `y`, unlike `%`. */
function glMod(x: number, y: number): number {
  return x - y * Math.floor(x / y);
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** True when the colour is left exactly as it is: the shader returns it without any conversion. */
export function fxIsIdentity(rainbow: number, soundHue: number, strengthScale: number): boolean {
  return rainbow < FX_RAINBOW_EPSILON && Math.abs(soundHue) < 0.0005 && strengthScale > 0.999;
}

/** Writes hue (0 to 1), saturation and lightness of the colour into `out[0..2]`. */
export function fxRgbToHsl(r: number, g: number, b: number, out: number[]): void {
  const mx = Math.max(r, Math.max(g, b));
  const mn = Math.min(r, Math.min(g, b));
  const l = (mx + mn) * 0.5;
  const d = mx - mn;
  if (d < 0.00001) {
    out[0] = 0;
    out[1] = 0;
    out[2] = l;
    return;
  }
  const s = d / Math.max(1 - Math.abs(2 * l - 1), 0.00001);
  let h: number;
  if (mx === r) h = glMod((g - b) / d, 6);
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  out[0] = h / 6;
  out[1] = s;
  out[2] = l;
}

/** One channel of the HSL to RGB conversion; `offset` is 0 for red, 4 for green and 2 for blue. */
function channel(h: number, s: number, l: number, offset: number): number {
  const k = clamp01(Math.abs(glMod(h * 6 + offset, 6) - 3) - 1);
  return l + s * (k - 0.5) * (1 - Math.abs(2 * l - 1));
}

/** Writes the colour of an HSL triple (hue in turns) into `out[0..2]`. */
export function fxHslToRgb(h: number, s: number, l: number, out: number[]): void {
  out[0] = channel(h, s, l, 0);
  out[1] = channel(h, s, l, 4);
  out[2] = channel(h, s, l, 2);
}

/**
 * The shader's `fxApply` for a colour given as HSL (what a layer without the white dwarf needs):
 * the hue moves by `hueTurns x rainbow` plus `soundHue x (1 - rainbow)`, the saturation is lifted
 * towards the rainbow floor and multiplied by `strengthScale`. The lightness is kept. The identity
 * early-out is the caller's, with `fxIsIdentity`, because it needs the unconverted colour.
 */
export function fxApplyHsl(
  h: number,
  s: number,
  l: number,
  hueTurns: number,
  rainbow: number,
  soundHue: number,
  strengthScale: number,
  out: number[],
): void {
  const sat = (s * (1 - rainbow) + Math.max(s, FX_RAINBOW_FLOOR) * rainbow) * strengthScale;
  const raw = h + hueTurns * rainbow + soundHue * (1 - rainbow);
  const hue = raw - Math.floor(raw);
  fxHslToRgb(hue, clamp01(sat), l, out);
}
