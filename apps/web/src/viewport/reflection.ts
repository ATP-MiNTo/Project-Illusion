import { Vector2 } from 'three';
import type { Texture } from 'three';

/**
 * The veil's trail amount for an object turning at `speed` (0 when it stands): signed like `spin`
 * (1 clockwise), 0 to 1 in size. 0.5 at 1x, full from 4x up.
 */
export function trailTarget(spin: number, speed: number): number {
  if (speed <= 0) return 0;
  return spin * Math.min(1, Math.max(0.25, 0.5 + 0.25 * Math.log2(speed)));
}

/**
 * What the black hole reads to lay the object's reflection on its water: the blurred silhouette
 * (the same texture Gravity bends by), the object's turn and bob, how strong the reflection is and
 * how pale the White dwarf has made the object. Unlike the Gravity field it is placed with Gravity
 * off too. The stage writes it each frame, in place. Thumbnails use one that stays at strength 0.
 */
export class ReflectionField {
  readonly texture: { value: Texture | null } = { value: null };
  /** Cosine and sine of the silhouette's angle. */
  readonly rotation = { value: new Vector2(1, 0) };
  /** The bob, in object radii, y up. */
  readonly bob = { value: 0 };
  /** 0 (nothing to draw) to 1. */
  readonly strength = { value: 0 };
  /** The White dwarf's face value. */
  readonly white = { value: 0 };
  /** How much of the object is there, whatever the reflection strength: for the veil of light pulled off it. */
  readonly presence = { value: 0 };
  /** 1 for a shape with no baked outline (the Mobius strip): it sheds no veil. */
  readonly loose = { value: 0 };
  /** The veil's trail: see `trailTarget`, eased by the stage. 0 is vapour in all directions. */
  readonly trail = { value: 0 };
  /** 1 for a shape that turns about its vertical axis (the cube): its trail lies sideways. */
  readonly sideways = { value: 0 };
}
