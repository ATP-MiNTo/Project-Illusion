import { Mesh, PlaneGeometry, ShaderMaterial, Vector2 } from 'three';
import type { IUniform } from 'three';
import type { InputSource } from '../input/input-source.ts';
import { GRAVITY_EXTENT } from '../viewport/gravity.ts';
import { FX_GLSL } from '../viewport/fx-glsl.ts';
import { BackgroundFxColour } from './fx-colour.ts';
import { MAX_INSTANCES, ReactionStack } from './reactions.ts';
import type { ReactionSpec } from './reactions.ts';
import type { BackgroundEnv, BackgroundFrame, BackgroundInstance } from './types.ts';

const VERTEX = /* glsl */ `
void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const COMMON = /* glsl */ `
precision highp float;
uniform float uTime;
uniform float uPeriod;
uniform vec2 uRes;
uniform float uDpr;
uniform float uAaScale;
uniform vec2 uPointer;
uniform float uPresence;
// Key effects: x, y, age in reaction seconds (-1 is free), w a per-instance value.
uniform vec4 uKey[${MAX_INSTANCES}];
uniform float uLife;
// A phase offset the CPU drives for the effects that speed a pattern up.
uniform float uPhase;
uniform float uDetail;
// The slant of the lines for the backgrounds whose Direction tilts them: 0 Rising, 1 Falling,
// eased in between.
uniform float uSlant;
// The five role colours (dark, mid, line, accent, Fraser mid): the base colours as HSL, and the
// final colours the CPU worked out while no rainbow runs (uFxCpu is 1).
uniform vec3 uBgHsl[5];
uniform vec3 uBgFinal[5];
uniform float uFxCpu;
// Colour animation: saturation scale, turn of the hue wheel, and how much of it this layer takes.
uniform float uFxStrength;
uniform float uFxHue;
uniform float uFxRainbow;
uniform float uFxSoundHue;
// Smoothed loudness, 0 while Sound level is off. Only the backgrounds that react through the shader read it.
uniform float uSound;
// Gravity: the object's blurred silhouette, its centre and radius in drawing pixels and the
// strength (uGravA), and the cosine and sine of its angle (uGravRot).
uniform sampler2D uGravTex;
uniform vec4 uGravA;
uniform vec2 uGravRot;
// Ultra: samples per pixel (1 or 4), the time span the four samples cover (0 for none, signed like
// the clock), and 1 to add the fixed dither to the output.
uniform float uSamples;
uniform float uBlurSpan;
uniform float uDither;
#define TAU 6.28318530718
${FX_GLSL}
// The theme colours as this pixel sees them. Each shader names its element with fxSetup, and the
// rainbow turns the hue with the continuous index it is given.
vec3 gDark;
vec3 gMid;
vec3 gLine;
vec3 gAccent;
vec3 gFraser;
#define uBgDark gDark
#define uBgMid gMid
#define uBgLine gLine
#define uBgAccent gAccent
#define uFraserMid gFraser
// fxApply for a colour already in HSL: no conversion to HSL per pixel. Only the rainbow needs it.
vec3 fxApplyHsl(vec3 hsl, float hueTurns) {
  float s = mix(hsl.y, max(hsl.y, FX_RAINBOW_FLOOR), uFxRainbow) * uFxStrength;
  float hue = fract(hsl.x + hueTurns * uFxRainbow + uFxSoundHue * (1.0 - uFxRainbow));
  return fxHsl2Rgb(vec3(hue, clamp(s, 0.0, 1.0), hsl.z));
}
void fxSetup(float idx) {
  if (uFxCpu > 0.5) {
    gDark = uBgFinal[0];
    gMid = uBgFinal[1];
    gLine = uBgFinal[2];
    gAccent = uBgFinal[3];
    gFraser = uBgFinal[4];
    return;
  }
  float h = uFxHue + idx * 0.08;
  gDark = fxApplyHsl(uBgHsl[0], h);
  gMid = fxApplyHsl(uBgHsl[1], h);
  gLine = fxApplyHsl(uBgHsl[2], h);
  gAccent = fxApplyHsl(uBgHsl[3], h);
  gFraser = fxApplyHsl(uBgHsl[4], h);
}
// Gravity: how far the sample moves toward the shape, in object radii, where the field is
// steepest (the outline).
#define GRAV_EXTENT ${GRAVITY_EXTENT.toFixed(2)}
#define GRAV_PULL 0.16
#define GRAV_TAP 0.08
float gravField(vec2 q) {
  return texture2D(uGravTex, q * (0.5 / GRAV_EXTENT) + 0.5).r;
}
// The sample position (a window position in drawing pixels) in CSS pixels. With Gravity on, light bends round the outline of the object:
// the position moves toward the shape along the slope of its blurred silhouette, so a triangle
// bends the pattern differently from a square. Outside the field's box nothing moves.
vec2 bendPos(vec2 fragCoord) {
  vec2 f = fragCoord;
  if (uGravA.w > 0.0001) {
    vec2 d = (f - uGravA.xy) / uGravA.z;
    if (dot(d, d) < 2.0 * GRAV_EXTENT * GRAV_EXTENT) {
      // Into object space: undo the object's turn.
      vec2 q = vec2(uGravRot.x * d.x + uGravRot.y * d.y, uGravRot.x * d.y - uGravRot.y * d.x);
      float edge = max(abs(q.x), abs(q.y));
      if (edge < GRAV_EXTENT) {
        vec2 g = vec2(
          gravField(q + vec2(GRAV_TAP, 0.0)) - gravField(q - vec2(GRAV_TAP, 0.0)),
          gravField(q + vec2(0.0, GRAV_TAP)) - gravField(q - vec2(0.0, GRAV_TAP))
        ) / (2.0 * GRAV_TAP);
        // Back to screen axes. The pull falls to 0 at the field's edge.
        vec2 pull = vec2(uGravRot.x * g.x - uGravRot.y * g.y, uGravRot.y * g.x + uGravRot.x * g.y);
        float fade = 1.0 - smoothstep(0.7 * GRAV_EXTENT, GRAV_EXTENT, edge);
        f += pull * (uGravA.z * GRAV_PULL * uGravA.w * fade);
      }
    }
  }
  return f / uDpr;
}
// Below one pixel per logical pixel (a scaled-down tile) one device pixel is wider than that.
float aaw() { return mix(1.3, 0.75, clamp(uDetail / 3.0, 0.0, 1.0)) * uAaScale; }
`;

/**
 * The shared `main`, after the shader's own `bgColour`. At one sample it is a single call. At
 * Ultra it averages four samples on a rotated grid inside the pixel, and when `uBlurSpan` is not 0
 * each sample also takes a different time across the span, so the cost stays four samples. The
 * dither is fixed per pixel (never animated) and about half a step of 8 bit.
 */
const MAIN = /* glsl */ `
void main() {
  vec3 col;
  if (uSamples < 1.5) {
    col = bgColour(gl_FragCoord.xy, uTime);
  } else {
    vec2 offsets[4] = vec2[4](
      vec2(0.125, 0.375), vec2(-0.125, -0.375), vec2(0.375, -0.125), vec2(-0.375, 0.125)
    );
    col = vec3(0.0);
    for (int k = 0; k < 4; k++) {
      float tk = uTime;
      if (uBlurSpan != 0.0) tk = mod(uTime - uBlurSpan * float(k) * 0.25, uPeriod);
      col += bgColour(gl_FragCoord.xy + offsets[k], tk);
    }
    col *= 0.25;
  }
  if (uDither > 0.5) {
    float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    col += (n - 0.5) / 255.0;
  }
  gl_FragColor = vec4(col, 1.0);
}
`;

export interface ShaderBackgroundOptions {
  readonly fragment: string;
  /** Seconds of one seamless loop at 1x. */
  readonly period: number;
  /** What a key press does. */
  readonly reaction: ReactionSpec;
  /**
   * How Sound level moves this background: `time` runs the pattern clock faster, `shader` lets
   * the fragment shader read `uSound`. Both follow the same eased loudness.
   */
  readonly sound: 'time' | 'shader';
}

/** Extra pattern speed at full loudness for the `time` backgrounds: x2.125. */
export const SOUND_SPEED_GAIN = 1.125;
/** How fast the loudness the background uses follows the smoothed level, per second. */
const SOUND_EASE = 2;
/** Seconds the slant of the lines takes to turn from one direction to the other. */
const SLANT_SECONDS = 0.8;

/** `t` into 0 to `period`, also for negative values. */
function wrap(t: number, period: number): number {
  return ((t % period) + period) % period;
}

/** Draws one fragment shader over the whole window. All state is preallocated. */
export class ShaderBackground implements BackgroundInstance {
  readonly mesh: Mesh;
  readonly period: number;
  private readonly geometry = new PlaneGeometry(2, 2);
  private readonly material: ShaderMaterial;
  private readonly uTime: IUniform<number> = { value: 0 };
  private readonly uRes: IUniform<Vector2> = { value: new Vector2(1, 1) };
  private readonly uDpr: IUniform<number> = { value: 1 };
  private readonly uAaScale: IUniform<number> = { value: 1 };
  private readonly uPointer: IUniform<Vector2> = { value: new Vector2(0.5, 0.5) };
  private readonly uPresence: IUniform<number> = { value: 0 };
  private readonly uDetail: IUniform<number> = { value: 2 };
  private readonly uLife: IUniform<number> = { value: 1 };
  private readonly uPhase: IUniform<number> = { value: 0 };
  private readonly uSound: IUniform<number> = { value: 0 };
  private readonly uSlant: IUniform<number> = { value: 0 };
  private readonly uSamples: IUniform<number> = { value: 1 };
  private readonly uBlurSpan: IUniform<number> = { value: 0 };
  private readonly uDither: IUniform<number> = { value: 0 };
  private motionBlur = false;
  /** Linear progress of the slant, 0 Rising to 1 Falling; -1 until the first step snaps it. */
  private slantProgress = -1;
  private readonly reactions: ReactionStack;
  private readonly fxColour: BackgroundFxColour;
  private time = 0;
  private sound = 0;
  private readonly soundMode: 'time' | 'shader';

  constructor(env: BackgroundEnv, options: ShaderBackgroundOptions) {
    this.period = options.period;
    this.soundMode = options.sound;
    this.reactions = new ReactionStack(options.reaction);
    this.uLife.value = this.reactions.life;
    this.fxColour = new BackgroundFxColour(env.theme, env.fx);
    this.material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: COMMON + options.fragment + MAIN,
      uniforms: {
        uTime: this.uTime,
        uPeriod: { value: options.period },
        uRes: this.uRes,
        uDpr: this.uDpr,
        uAaScale: this.uAaScale,
        uPointer: this.uPointer,
        uPresence: this.uPresence,
        uKey: { value: this.reactions.slots },
        uLife: this.uLife,
        uPhase: this.uPhase,
        uSound: this.uSound,
        uDetail: this.uDetail,
        uSlant: this.uSlant,
        uSamples: this.uSamples,
        uBlurSpan: this.uBlurSpan,
        uDither: this.uDither,
        uBgHsl: this.fxColour.hsl,
        uBgFinal: this.fxColour.final,
        uFxCpu: this.fxColour.cpu,
        uFxStrength: env.fx.strengthBackground,
        uFxHue: env.fx.hueBackground,
        uFxRainbow: env.fx.rainbowBackground,
        uFxSoundHue: env.fx.soundHueBackground,
        uGravTex: env.gravity.texture,
        uGravA: env.gravity.area,
        uGravRot: env.gravity.rotation,
      },
      depthTest: false,
      depthWrite: false,
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    // The colours follow the theme and the colour animation whenever the background is drawn.
    this.mesh.onBeforeRender = this.fxColour.sync;
  }

  setSize(cssWidth: number, cssHeight: number, pixelRatio: number): void {
    this.reactions.setSize(cssWidth, cssHeight);
    this.uLife.value = this.reactions.life;
    this.uDpr.value = pixelRatio;
    this.uRes.value.set(cssWidth * pixelRatio, cssHeight * pixelRatio);
  }

  setThumbnail(): void {
    // Thumbnails draw at a small pixel ratio: widen the edge smoothing so thin lines do not speckle.
    this.uAaScale.value = Math.max(1, 1 / this.uDpr.value);
  }

  setDetail(detail: number): void {
    this.uDetail.value = detail;
  }

  setQuality(samples: number, motionBlur: boolean, dither: boolean): void {
    this.uSamples.value = samples;
    this.motionBlur = motionBlur;
    this.uDither.value = dither ? 1 : 0;
    if (!motionBlur) this.uBlurSpan.value = 0;
  }

  clearBlur(): void {
    this.uBlurSpan.value = 0;
  }

  stepSlant(dt: number, falling: boolean): void {
    const target = falling ? 1 : 0;
    if (this.slantProgress === target) return;
    if (this.slantProgress < 0) {
      // A new background starts at its target, with no animation.
      this.slantProgress = target;
    } else {
      const step = dt / SLANT_SECONDS;
      this.slantProgress =
        target > this.slantProgress
          ? Math.min(target, this.slantProgress + step)
          : Math.max(target, this.slantProgress - step);
    }
    const x = this.slantProgress;
    // Smoothstep of the linear progress: it eases in and out, and a change of mind turns around
    // from where it is.
    this.uSlant.value = x * x * (3 - 2 * x);
  }

  slantSettling(falling: boolean): boolean {
    return this.slantProgress !== (falling ? 1 : 0);
  }

  setTime(seconds: number): void {
    this.time = wrap(seconds, this.period);
    this.uTime.value = this.time;
  }

  update(frame: Readonly<BackgroundFrame>, input: InputSource): void {
    // The loudness the background follows eases in and out, so nothing jumps or flashes.
    this.sound += (frame.sound - this.sound) * (1 - Math.exp(-frame.dtReal * SOUND_EASE));
    const boost = this.soundMode === 'time' ? 1 + SOUND_SPEED_GAIN * this.sound : 1;
    // The pattern clock is signed, so a reversed direction runs it backwards without a jump.
    // Loud sound speeds it up; it still wraps at the period, so the loop stays seamless.
    const advance = frame.dt * boost;
    this.time = wrap(this.time + advance, this.period);
    this.uTime.value = this.time;
    // Motion blur: the samples of a pixel spread over the time this frame advanced.
    this.uBlurSpan.value = this.motionBlur && frame.blur ? advance : 0;
    this.uSound.value = this.soundMode === 'shader' ? this.sound : 0;

    // Smoothing and key effects use the capped, never negative clock.
    const dt = frame.dtReact;
    const follow = 1 - Math.exp(-dt * 5);
    const target = this.uPointer.value;
    target.x += (input.x - target.x) * follow;
    target.y += (1 - input.y - target.y) * follow;
    const presence = input.present ? 1 : 0;
    this.uPresence.value += (presence - this.uPresence.value) * (1 - Math.exp(-dt * 3));

    this.reactions.update(frame, this.time, input);
    this.uPhase.value = this.reactions.phase;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
