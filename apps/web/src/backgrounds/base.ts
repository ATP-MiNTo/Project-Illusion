import { Mesh, PlaneGeometry, ShaderMaterial, Vector2 } from 'three';
import type { IUniform } from 'three';
import type { InputSource } from '../input/input-source.ts';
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
uniform vec3 uBgDark;
uniform vec3 uBgMid;
uniform vec3 uBgLine;
uniform vec3 uBgAccent;
uniform vec3 uFraserMid;
#define TAU 6.28318530718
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
        uBgDark: { value: t.bgDark },
        uBgMid: { value: t.bgMid },
        uBgLine: { value: t.bgLine },
        uBgAccent: { value: t.bgAccent },
        uFraserMid: { value: t.fraserMid },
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
