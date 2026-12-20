import type { Group, Texture, WebGLRenderer } from 'three';
import type { ObjectId } from '@pi/schema';
import type { ColourFx } from '../viewport/colour-fx.ts';
import type { RenderTheme } from '../viewport/theme.ts';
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
}

export interface ObjectFrame {
  /** 1 for clockwise, -1 for counter-clockwise. */
  spin: number;
  /** Whether the object turns now. One answer for the Rotation button and the motion. */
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
  dispose(): void;
}

export interface ObjectEntry {
  readonly id: ObjectId;
  readonly label: string;
  /** Always spins (in the picture plane), so the Rotation button applies. */
  readonly spinning: boolean;
  /** Spins when the Spin setting is on (the cube). */
  readonly spinOptional: boolean;
  /** Name of the object direction button: "Spin direction" for a turntable, "Rotation" for a wheel. */
  readonly spinName: string;
  /** Direction button text for the saved `spin` values `cw` and `ccw`. */
  readonly spinLabels: readonly [string, string];
  /** Bobs, so the Floating setting applies. The Mobius strip moves on its own. */
  readonly floats: boolean;
  create(env: ObjectEnv): ObjectInstance;
}

/** The one answer to "does this object turn now", for the Rotation button and the motion. */
export function canSpin(entry: ObjectEntry, cubeSpin: boolean): boolean {
  return entry.spinning || (entry.spinOptional && cubeSpin);
}
