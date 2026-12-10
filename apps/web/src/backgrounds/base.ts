import { Mesh, PlaneGeometry, ShaderMaterial, Vector2 } from 'three';
import type { IUniform } from 'three';
import type { InputSource } from '../input/input-source.ts';
import { GRAVITY_EXTENT } from '../viewport/gravity.ts';
import { FX_GLSL } from '../viewport/fx-glsl.ts';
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
uniform vec2 uPointer;
uniform float uPresence;
// Key effects: x, y, age in reaction seconds (-1 is free), w a per-instance value.
uniform vec4 uKey[${MAX_INSTANCES}];
uniform float uLife;
// A phase offset the CPU drives for the effects that speed a pattern up.
uniform float uPhase;
uniform float uDetail;
uniform vec3 uBgDarkBase;
uniform vec3 uBgMidBase;
uniform vec3 uBgLineBase;
uniform vec3 uBgAccentBase;
uniform vec3 uFraserMidBase;
// Colour animation: saturation scale, turn of the hue wheel, and how much of it this layer takes.
uniform float uFxStrength;
uniform float uFxHue;
uniform float uFxRainbow;
// Gravity: the object's blurred silhouette, its centre and radius in drawing pixels and the
// strength (uGravA), and the cosine and sine of its angle (uGravRot).
uniform sampler2D uGravTex;
uniform vec4 uGravA;
uniform vec2 uGravRot;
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
void fxSetup(float idx) {
  float h = uFxHue + idx * 0.08;
  gDark = fxApply(uBgDarkBase, h, uFxRainbow, uFxStrength, 0.0, 0.0, 1.0);
  gMid = fxApply(uBgMidBase, h, uFxRainbow, uFxStrength, 0.0, 0.0, 1.0);
  gLine = fxApply(uBgLineBase, h, uFxRainbow, uFxStrength, 0.0, 0.0, 1.0);
  gAccent = fxApply(uBgAccentBase, h, uFxRainbow, uFxStrength, 0.0, 0.0, 1.0);
  gFraser = fxApply(uFraserMidBase, h, uFxRainbow, uFxStrength, 0.0, 0.0, 1.0);
}
// Gravity: how far the sample moves toward the shape, in object radii, where the field is
// steepest (the outline).
#define GRAV_EXTENT ${GRAVITY_EXTENT.toFixed(2)}
#define GRAV_PULL 0.16
#define GRAV_TAP 0.08
float gravField(vec2 q) {
  return texture2D(uGravTex, q * (0.5 / GRAV_EXTENT) + 0.5).r;
}
// The pixel position in CSS pixels. With Gravity on, light bends round the outline of the object:
// the position moves toward the shape along the slope of its blurred silhouette, so a triangle
// bends the pattern differently from a square. Outside the field's box nothing moves.
vec2 bendPos() {
  vec2 f = gl_FragCoord.xy;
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
float aaw() { return mix(1.3, 0.75, clamp(uDetail / 3.0, 0.0, 1.0)); }
`;

export interface ShaderBackgroundOptions {
  readonly fragment: string;
  /** Seconds of one seamless loop at 1x. */
  readonly period: number;
  /** What a key press does. */
  readonly reaction: ReactionSpec;
}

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
  private readonly uPointer: IUniform<Vector2> = { value: new Vector2(0.5, 0.5) };
  private readonly uPresence: IUniform<number> = { value: 0 };
  private readonly uDetail: IUniform<number> = { value: 2 };
  private readonly uLife: IUniform<number> = { value: 1 };
  private readonly uPhase: IUniform<number> = { value: 0 };
  private readonly reactions: ReactionStack;
  private time = 0;

  constructor(env: BackgroundEnv, options: ShaderBackgroundOptions) {
    this.period = options.period;
    this.reactions = new ReactionStack(options.reaction);
    this.uLife.value = this.reactions.life;
    const t = env.theme;
    this.material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: COMMON + options.fragment,
      uniforms: {
        uTime: this.uTime,
        uPeriod: { value: options.period },
        uRes: this.uRes,
        uDpr: this.uDpr,
        uPointer: this.uPointer,
        uPresence: this.uPresence,
        uKey: { value: this.reactions.slots },
        uLife: this.uLife,
        uPhase: this.uPhase,
        uDetail: this.uDetail,
        uBgDarkBase: { value: t.bgDark },
        uBgMidBase: { value: t.bgMid },
        uBgLineBase: { value: t.bgLine },
        uBgAccentBase: { value: t.bgAccent },
        uFraserMidBase: { value: t.fraserMid },
        uFxStrength: env.fx.strengthBackground,
        uFxHue: env.fx.hueBackground,
        uFxRainbow: env.fx.rainbowBackground,
        uGravTex: env.gravity.texture,
        uGravA: env.gravity.area,
        uGravRot: env.gravity.rotation,
      },
      depthTest: false,
      depthWrite: false,
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
  }

  setSize(cssWidth: number, cssHeight: number, pixelRatio: number): void {
    this.reactions.setSize(cssWidth, cssHeight);
    this.uLife.value = this.reactions.life;
    this.uDpr.value = pixelRatio;
    this.uRes.value.set(cssWidth * pixelRatio, cssHeight * pixelRatio);
  }

  setDetail(detail: number): void {
    this.uDetail.value = detail;
  }

  setTime(seconds: number): void {
    this.time = wrap(seconds, this.period);
    this.uTime.value = this.time;
  }

  update(frame: Readonly<BackgroundFrame>, input: InputSource): void {
    // The pattern clock is signed, so a reversed direction runs it backwards without a jump.
    this.time = wrap(this.time + frame.dt, this.period);
    this.uTime.value = this.time;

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
