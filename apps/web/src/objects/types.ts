import type { Group, Matrix4, Texture, WebGLRenderer } from 'three';
import type { ObjectId } from '@pi/schema';
import type { ColourFx } from '../viewport/colour-fx.ts';
import type { RenderTheme } from '../viewport/theme.ts';
import type { DustSource } from './finish/dust-layer.ts';
import type { FinishFx } from './finish/finish-fx.ts';
import type { ShadowBaker } from './shadow.ts';
import type { StarFx } from './star-fx.ts';

export interface ObjectEnv {
  readonly renderer: WebGLRenderer;
  readonly shadow: ShadowBaker;
  readonly theme: RenderTheme;
  /** Colour animation and object effects. Thumbnails pass ones that never move. */
  readonly fx: ColourFx;
  readonly star: StarFx;
  /** Mobius strip segments along and across the strip. Higher at Ultra. */
  readonly mobiusSegments: readonly [number, number];
}

/** Where the object's silhouette is, for Gravity. Refilled by `ObjectInstance.pose`. */
export interface ObjectPose {
  /** Turn of the silhouette round the object centre, in radians. */
  angle: number;
  /** The bob: the vertical offset of the body from the object centre, in object units. */
  offsetY: number;
  /** How the bob moves: 1 at its fastest rise, -1 at its fastest sink, 0 at the ends or with no bob. */
  lift: number;
}

export interface ObjectFrame {
  /** 1 for clockwise, -1 for counter-clockwise. */
  spin: number;
  /** Whether the object turns now. One answer for the direction button and the motion. */
  canSpin: boolean;
  /** Whether the object bobs. Off eases the bob back to rest. */
  floating: boolean;
}

/**
 * One object. Its geometry fits a circle of radius 1 around the origin of `root`. The app moves
 * and scales `root` to place it.
 */
export interface ObjectInstance {
  readonly root: Group;
  /** `dt` is seconds already multiplied by the object's speed. */
  update(dt: number, frame: ObjectFrame): void;
  /** Brings colour and white dwarf pieces up to date. Called every drawn frame; allocation free. */
  syncEffects(star: StarFx): void;
  /**
   * The blurred silhouette Gravity bends the background round: 1 inside the shape, falling to 0
   * about half a radius outside, covering `SHADOW_EXTENT` object units each side of the centre.
   * Baked on the first call, again after a lost graphics context.
   */
  gravityTexture(): Texture;
  /** The silhouette's current angle and bob. Allocation free. */
  pose(out: ObjectPose): void;
  /**
   * Back to the state a new instance starts in: no turn, the bob at its start, the light at the
   * start of its path. Thumbnails reuse one instance and call this before each draw.
   */
  restPose(): void;
  /** Redraws anything that lives in render targets, after a lost graphics context. */
  rebake(): void;
  /** Shades the surface with the Liquid finish, or with its own materials again (null). */
  setLiquid(fx: FinishFx | null): void;
  /**
   * The Stardust finish takes the place of the surface and its shadow (true), or gives them back.
   * The white dwarf's halo stays.
   */
  setDust(on: boolean): DustSource | null;
  /**
   * Writes where the dust's sample space sits under `root` now: turn and bob, or for the strip
   * its own sway at `time` (the finish clock). Allocation free.
   */
  dustPose(out: Matrix4, time: number): void;
  dispose(): void;
}

/** The two ways an object turns. Each has its own on/off setting. */
export type Turn = 'swivel' | 'wheel';

export interface ObjectEntry {
  readonly id: ObjectId;
  readonly label: string;
  /** How it turns: "swivel" (the cube, left and right), "wheel" (in the picture plane), or not at all. */
  readonly turn: Turn | null;
  /** Name of the object direction button: "Swivel" for the cube, "Wheel" for the wheel shapes. */
  readonly spinName: string;
  /** Direction button text for the saved `spin` values `cw` and `ccw`. */
  readonly spinLabels: readonly [string, string];
  /** Bobs, so the Floating setting applies. The Mobius strip moves on its own. */
  readonly floats: boolean;
  /** Can take the Liquid and Stardust finishes. The person's own model cannot. */
  readonly finishes: boolean;
  create(env: ObjectEnv): ObjectInstance;
}

/** The one answer to "does this object turn now", for the direction button and the motion. */
export function canSpin(
  entry: ObjectEntry,
  s: { readonly cubeSpin: boolean; readonly wheelSpin: boolean },
): boolean {
  if (entry.turn === 'swivel') return s.cubeSpin;
  if (entry.turn === 'wheel') return s.wheelSpin;
  return false;
}
