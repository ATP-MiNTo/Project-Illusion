import type { Camera, IUniform, Scene, Vector3 } from 'three';

/** How many particles and how fine a mesh a scene makes. `tile` is a thumbnail. */
export type SceneDetail = 'tile' | 'light' | 'full';

/** What a scene reads for one draw. One object, reused. */
export interface SceneFrame {
  /** Seconds inside the loop. Everything that moves by itself is a pure function of this. */
  time: number;
  /** Smoothed pointer, -1 to 1, y up, and how much it is there, 0 to 1. */
  px: number;
  py: number;
  presence: number;
  /** Eased loudness, 0 to 1. */
  sound: number;
  /** Ages in seconds of the running key effects; only the first `count` are set. */
  readonly ages: Float32Array;
  count: number;
  /** The object's centre on screen, 0 to 1 from the left and from the bottom. */
  u: number;
  v: number;
  /** The object's radius against the shorter side and against the height of the screen. */
  size: number;
  tall: number;
  /** How much of the object is there, 0 (hidden) to 1. */
  strength: number;
}

/** One enchanted scene: its own three.js scene and camera, fed once per draw. */
export interface RichScene {
  readonly scene: Scene;
  readonly camera: Camera;
  /** Rebuilds what depends on the detail: particle buffers and meshes. */
  setDetail(detail: SceneDetail): void;
  /** The size of the target the scene is drawn into, in pixels. */
  resize(width: number, height: number): void;
  update(frame: Readonly<SceneFrame>): void;
  dispose(): void;
}

export interface RichOptions {
  /** Seconds of one seamless loop at 1x. Every motion has a whole number of cycles in it. */
  readonly period: number;
  /** The time a new scene starts at: a good frame to rest on with reduced motion. */
  readonly still: number;
  readonly bloom: number;
  readonly exposure: number;
  /** Whether the scene needs a depth buffer. */
  readonly depth: boolean;
  /** Reaction seconds one key effect lives. */
  readonly life: number;
  /** What Sound level moves: the pattern clock, or the scene itself. */
  readonly sound: 'time' | 'shader';
  create(palette: Readonly<Record<string, IUniform<Vector3>>>, detail: SceneDetail): RichScene;
}
