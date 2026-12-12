import { Vector3 } from 'three';
import type { IUniform } from 'three';
import { FX_RAINBOW_EPSILON, fxApplyHsl, fxIsIdentity, fxRgbToHsl } from '@pi/colour';
import type { ColourFx } from '../viewport/colour-fx.ts';
import type { RenderTheme } from '../viewport/theme.ts';

/** The five role colours a background shader reads, in the order of the shader's arrays. */
const ROLES = 5;

/**
 * The colour animation of one background's five role colours, worked out as little as possible.
 * The shader used to convert each role to HSL for every pixel. Now the HSL of the base colours
 * is worked out here only when the theme changes and sent as uniforms, and while the rainbow is
 * off (the usual case, with Breathe, Sound pulse and Sound hue too) the five final colours are
 * worked out here as well, only when their inputs moved, and the shader just reads them. Only a
 * running rainbow, which gives each pixel its own hue, costs the shader anything.
 */
export class BackgroundFxColour {
  /** Base colours as hue, saturation and lightness. Changes with the theme. */
  readonly hsl: IUniform<Vector3[]>;
  /** Final colours, valid while `cpu` is 1. */
  readonly final: IUniform<Vector3[]>;
  /** 1 while the final colours are used as they are, 0 while the shader works per pixel. */
  readonly cpu: IUniform<number> = { value: 1 };
  private readonly roles: readonly { readonly r: number; readonly g: number; readonly b: number }[];
  private readonly scratch = [0, 0, 0];
  private themeVersion = -1;
  private dirty = true;
  private strength = NaN;
  private soundHue = NaN;
  private rainbow = NaN;
  private turn = NaN;

  constructor(
    private readonly theme: RenderTheme,
    private readonly fx: ColourFx,
  ) {
    const make = (): Vector3[] => Array.from({ length: ROLES }, () => new Vector3());
    this.hsl = { value: make() };
    this.final = { value: make() };
    this.roles = [theme.bgDark, theme.bgMid, theme.bgLine, theme.bgAccent, theme.fraserMid];
  }

  /**
   * Brings the uniforms up to date. Runs just before the background is drawn, so it also runs
   * when the frame loop does not step the background. Allocation free.
   */
  readonly sync = (): void => {
    const hsl = this.hsl.value;
    const final = this.final.value;
    if (this.theme.version !== this.themeVersion) {
      this.themeVersion = this.theme.version;
      this.dirty = true;
      for (let i = 0; i < ROLES; i += 1) {
        const c = this.roles[i];
        const v = hsl[i];
        if (!c || !v) continue;
        fxRgbToHsl(c.r, c.g, c.b, this.scratch);
        v.set(this.scratch[0] ?? 0, this.scratch[1] ?? 0, this.scratch[2] ?? 0);
      }
    }
    const rainbow = this.fx.rainbowBackground.value;
    if (rainbow >= FX_RAINBOW_EPSILON) {
      this.cpu.value = 0;
      return;
    }
    this.cpu.value = 1;
    const strength = this.fx.strengthBackground.value;
    const soundHue = this.fx.soundHueBackground.value;
    // With no rainbow the hue clock only matters through this product.
    const turn = this.fx.hueBackground.value * rainbow;
    if (
      !this.dirty &&
      strength === this.strength &&
      soundHue === this.soundHue &&
      rainbow === this.rainbow &&
      turn === this.turn
    ) {
      return;
    }
    this.dirty = false;
    this.strength = strength;
    this.soundHue = soundHue;
    this.rainbow = rainbow;
    this.turn = turn;
    const identity = fxIsIdentity(rainbow, soundHue, strength);
    const out = this.scratch;
    for (let i = 0; i < ROLES; i += 1) {
      const base = this.roles[i];
      const h = hsl[i];
      const f = final[i];
      if (!base || !h || !f) continue;
      if (identity) {
        f.set(base.r, base.g, base.b);
      } else {
        // The shader's index term is at most a few thousandths of a turn here and is left out.
        fxApplyHsl(h.x, h.y, h.z, this.fx.hueBackground.value, rainbow, soundHue, strength, out);
        f.set(out[0] ?? 0, out[1] ?? 0, out[2] ?? 0);
      }
    }
  };
}
