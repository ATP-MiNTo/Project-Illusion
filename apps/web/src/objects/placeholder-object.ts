import { DataTexture, Group } from 'three';
import type { Texture } from 'three';
import type { ObjectInstance, ObjectPose } from './types.ts';

/** Nothing at all: stands in while your own model is being read. */
export class PlaceholderObject implements ObjectInstance {
  readonly root = new Group();
  /** One black texel: no silhouette. */
  private readonly silhouette = new DataTexture(new Uint8Array(4), 1, 1);

  constructor() {
    this.silhouette.needsUpdate = true;
  }

  update(): void {
    // Nothing to do.
  }

  syncEffects(): void {
    // Nothing to do.
  }

  gravityTexture(): Texture {
    return this.silhouette;
  }

  pose(out: ObjectPose): void {
    out.angle = 0;
    out.offsetY = 0;
    out.lift = 0;
  }

  restPose(): void {
    // Nothing to do.
  }

  rebake(): void {
    // Nothing to do.
  }

  setLiquid(): void {
    // Nothing to do.
  }

  setDust(): null {
    return null;
  }

  dustPose(): void {
    // Nothing to do.
  }

  dispose(): void {
    this.silhouette.dispose();
  }
}
