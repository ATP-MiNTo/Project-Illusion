import { Vector3 } from 'three';
import type { IUniform } from 'three';
import { SCENE_PALETTE_LENGTH, fxRgbToHsl, scenePalette } from '@pi/colour';
import type { ColourFx } from '../../viewport/colour-fx.ts';
import type { RenderTheme } from '../../viewport/theme.ts';

/**
 * The theme colour a layer's hue and strength are read back from: one that is never dimmed, with
 * the saturation the theme gives it at full strength (see `deriveTheme`).
 */
const SOURCE = {
  object: { role: 'top', saturation: 0.85 },
  background: { role: 'fraserMid', saturation: 0.5 },
} as const;

export const PALETTE_GLSL = /* glsl */ `
uniform vec3 uDeep;
uniform vec3 uMid;
uniform vec3 uMain;
uniform vec3 uBright;
uniform vec3 uHot;
// pow() with a negative base is undefined in GLSL (NaN on D3D), so squares go through this.
float sq(float x) { return x * x; }
`;

/**
 * The palette uniforms of one layer (the scenes use the background's colour and animation, the
 * finishes the object's), worked out on the CPU just before a draw, only when an input moved.
 * Allocation free after the constructor.
 */
export class ScenePalette {
  readonly uniforms: Readonly<Record<string, IUniform<Vector3>>>;
  private readonly colours: readonly Vector3[];
  private readonly values = new Array<number>(SCENE_PALETTE_LENGTH).fill(0);
  private readonly hsl = [0, 0, 0];
  private hue = 0;
  private colourStrength = 0;
  private version = -1;
  private turn = NaN;
  private rainbow = NaN;
  private soundHue = NaN;
  private strength = NaN;

  constructor(
    private readonly theme: RenderTheme,
    private readonly fx: ColourFx,
    private readonly layer: 'object' | 'background',
  ) {
    const colours = Array.from({ length: 5 }, () => new Vector3());
    const names = ['uDeep', 'uMid', 'uMain', 'uBright', 'uHot'];
    this.colours = colours;
    this.uniforms = Object.fromEntries(
      names.map((name, i) => [name, { value: colours[i] as Vector3 }]),
    );
  }

  sync(): void {
    const object = this.layer === 'object';
    const fx = this.fx;
    const rainbow = object ? fx.rainbowObject.value : fx.rainbowBackground.value;
    const turn = (object ? fx.hueObject.value : fx.hueBackground.value) * (rainbow > 0 ? 1 : 0);
    const soundHue = object ? fx.soundHueObject.value : fx.soundHueBackground.value;
    const strength = object ? fx.strengthObject.value : fx.strengthBackground.value;
    if (
      this.theme.version === this.version &&
      rainbow === this.rainbow &&
      turn === this.turn &&
      soundHue === this.soundHue &&
      strength === this.strength
    ) {
      return;
    }
    if (this.theme.version !== this.version) this.readTheme();
    this.version = this.theme.version;
    this.rainbow = rainbow;
    this.turn = turn;
    this.soundHue = soundHue;
    this.strength = strength;
    const v = this.values;
    scenePalette(this.hue, this.colourStrength, turn, rainbow, soundHue, strength, v);
    for (let i = 0; i < this.colours.length; i += 1) {
      this.colours[i]?.set(v[i * 3] ?? 0, v[i * 3 + 1] ?? 0, v[i * 3 + 2] ?? 0);
    }
  }

  /** The layer's hue (degrees) and strength (0 to 100), read back from the theme. */
  private readTheme(): void {
    const source = SOURCE[this.layer];
    const c = this.theme[source.role];
    const out = this.hsl;
    fxRgbToHsl(c.r, c.g, c.b, out);
    this.hue = (out[0] ?? 0) * 360;
    this.colourStrength = ((out[1] ?? 0) / source.saturation) * 100;
  }
}
