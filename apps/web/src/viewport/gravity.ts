import { Vector2, Vector4 } from 'three';
import type { Texture } from 'three';

/** The gravity field covers this many object units each side of the object centre. */
export { SHADOW_EXTENT as GRAVITY_EXTENT } from '../objects/shadow.ts';

/**
 * The uniforms every background shader reads for Gravity, shared by reference. `texture` is the
 * object's blurred silhouette (1 inside the shape, falling to 0 about half a radius outside).
 * `area` is the object centre in drawing pixels (y up, bob included), its radius in drawing
 * pixels, and the strength 0 to 1. `rotation` is the cosine and sine of the object's angle.
 * Thumbnails use a field that stays at strength 0.
 */
export class GravityField {
  readonly texture: { value: Texture | null } = { value: null };
  readonly area = { value: new Vector4(0, 0, 1, 0) };
  readonly rotation = { value: new Vector2(1, 0) };

  /** Allocation free. Positions are in drawing pixels. */
  place(x: number, y: number, radius: number, strength: number, angle: number): void {
    this.area.value.set(x, y, radius, strength);
    this.rotation.value.set(Math.cos(angle), Math.sin(angle));
  }
}
