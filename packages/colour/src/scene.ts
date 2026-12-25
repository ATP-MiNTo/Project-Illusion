import { FX_RAINBOW_EPSILON, fxApplyHsl, fxHslToRgb } from './fx.ts';

/**
 * The five colours of an enchanted background or a finish, from near black to near white, all from one theme
 * hue: deep, mid, main, bright and hot. Three numbers each, in linear light.
 */
export const SCENE_PALETTE_LENGTH = 15;

/** The strength the saturations below were tuned at (the Midnight preset). */
const TUNED_STRENGTH = 55;

/** Hue offset in degrees, saturation and lightness of each of the five colours. */
const STEPS = [
  [8, 0.75, 0.085],
  [6, 0.72, 0.26],
  [0, 0.78, 0.5],
  [-14, 0.9, 0.68],
  [-22, 0.95, 0.9],
] as const;

const rgb = [0, 0, 0];

/** A full saturation can leave a channel a rounding error below 0, which has no 2.2 power. */
function linear(v: number | undefined): number {
  return Math.max(0, v ?? 0) ** 2.2;
}

/**
 * Writes the palette into `out` (15 numbers). `hue` is in degrees and `strength` from 0 to 100:
 * the saturation follows the strength, so 0 gives greys. The rest are the colour animation, as in
 * `fxApplyHsl`: the turn of the wheel and how much of it applies, the Sound hue shift and the
 * saturation scale of Breathe and Sound pulse. Allocation free.
 */
export function scenePalette(
  hue: number,
  strength: number,
  hueTurns: number,
  rainbow: number,
  soundHue: number,
  strengthScale: number,
  out: number[],
): void {
  const scale = Math.max(0, strength) / TUNED_STRENGTH;
  const turns = (((hue % 360) + 360) % 360) / 360;
  for (let i = 0; i < STEPS.length; i += 1) {
    const step = STEPS[i];
    if (!step) continue;
    const [offset, saturation, lightness] = step;
    const s = Math.min(1, saturation * scale);
    const h = turns + offset / 360;
    if (rainbow < FX_RAINBOW_EPSILON && soundHue === 0) {
      fxHslToRgb(h - Math.floor(h), Math.min(1, s * strengthScale), lightness, rgb);
    } else {
      fxApplyHsl(h, s, lightness, hueTurns, rainbow, soundHue, strengthScale, rgb);
    }
    out[i * 3] = linear(rgb[0]);
    out[i * 3 + 1] = linear(rgb[1]);
    out[i * 3 + 2] = linear(rgb[2]);
  }
}
