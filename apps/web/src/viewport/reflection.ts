import { Vector2 } from 'three';
import type { Texture } from 'three';

/** How far the light pulled off the object curls. Positive trails a clockwise turn. */
export const VEIL_SWIRL = 1.15;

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
  /** The veil's curl: `VEIL_SWIRL` behind a clockwise turn, its negative behind the other. */
  readonly swirl = { value: VEIL_SWIRL };
}
