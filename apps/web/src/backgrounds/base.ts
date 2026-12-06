import { Mesh, PlaneGeometry, ShaderMaterial, Vector2, Vector3 } from 'three';
import type { IUniform } from 'three';
import type { InputSource } from '../input/input-source.ts';
import type { BackgroundEnv, BackgroundInstance } from './types.ts';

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
uniform vec3 uPulse[4];
uniform float uDetail;
uniform vec3 uBgDark;
uniform vec3 uBgMid;
uniform vec3 uBgLine;
uniform vec3 uBgAccent;
uniform vec3 uFraserMid;
#define TAU 6.28318530718
float aaw() { return mix(1.3, 0.75, clamp(uDetail / 3.0, 0.0, 1.0)); }
`;

export type PulseKind = 'none' | 'centre' | 'random' | 'custom';

export interface ShaderBackgroundOptions {
  readonly fragment: string;
  /** Seconds of one seamless loop at 1x. */
  readonly period: number;
  readonly pulses: PulseKind;
  /** Seconds a pulse lives. */
  readonly pulseLife?: number;
  /** For `custom` pulses: writes where the pulse starts. */
  readonly placePulse?: (slot: Vector3, time: number, width: number, height: number) => void;
}

const SLOTS = 4;
/** Two pulses are at least this far apart, in scaled seconds: at 2x that is 3 per second at most. */
const MIN_PULSE_GAP = 0.7;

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
  private readonly pulses: Vector3[] = [];
  private time = 0;
  private sincePulse = MIN_PULSE_GAP;
  private cssWidth = 1;
  private cssHeight = 1;

  constructor(
    env: BackgroundEnv,
    private readonly options: ShaderBackgroundOptions,
  ) {
    this.period = options.period;
    for (let i = 0; i < SLOTS; i += 1) this.pulses.push(new Vector3(0.5, 0.5, -1));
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
        uPulse: { value: this.pulses },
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
    this.cssWidth = cssWidth;
    this.cssHeight = cssHeight;
    this.uDpr.value = pixelRatio;
    this.uRes.value.set(cssWidth * pixelRatio, cssHeight * pixelRatio);
  }

  setDetail(detail: number): void {
    this.uDetail.value = detail;
  }

  setTime(seconds: number): void {
    this.time = seconds % this.period;
    this.uTime.value = this.time;
  }

  update(dt: number, input: InputSource): void {
    this.time = (this.time + dt) % this.period;
    this.uTime.value = this.time;

    const follow = 1 - Math.exp(-dt * 5);
    const target = this.uPointer.value;
    target.x += (input.x - target.x) * follow;
    target.y += (1 - input.y - target.y) * follow;
    const presence = input.present ? 1 : 0;
    this.uPresence.value += (presence - this.uPresence.value) * (1 - Math.exp(-dt * 3));

    const life = this.options.pulseLife ?? 2.6;
    const pulses = this.pulses;
    // An indexed loop on purpose: for-of would allocate an iterator on every frame.
    // eslint-disable-next-line @typescript-eslint/prefer-for-of
    for (let i = 0; i < pulses.length; i += 1) {
      const p = pulses[i];
      if (p && p.z >= 0) {
        p.z += dt;
        if (p.z > life) p.z = -1;
      }
    }
    this.sincePulse += dt;
    if (input.pulses > 0 && this.options.pulses !== 'none' && this.sincePulse >= MIN_PULSE_GAP) {
      this.spawnPulse();
    }
  }

  private spawnPulse(): void {
    for (const p of this.pulses) {
      if (p.z >= 0) continue;
      this.sincePulse = 0;
      p.z = 0;
      if (this.options.pulses === 'random') {
        p.x = 0.2 + Math.random() * 0.6;
        p.y = 0.2 + Math.random() * 0.6;
      } else if (this.options.pulses === 'custom') {
        this.options.placePulse?.(p, this.time, this.cssWidth, this.cssHeight);
      }
      return;
    }
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
