import type { BackgroundId, ObjectId } from '@pi/schema';
import { findBackground } from '../backgrounds/registry.ts';
import type { BackgroundFrame, BackgroundInstance } from '../backgrounds/types.ts';
import type { InputSource } from '../input/input-source.ts';
import { findObject } from '../objects/registry.ts';
import { ShadowBaker } from '../objects/shadow.ts';
import type { ObjectEnv, ObjectFrame, ObjectInstance } from '../objects/types.ts';
import type { Placement } from './placement.ts';
import type { RenderTheme } from './theme.ts';
import type { Viewport } from './viewport.ts';

/** The live object and background, and how they are placed in the scenes. */
export class Stage {
  readonly shadow: ShadowBaker;
  readonly objectEnv: ObjectEnv;
  readonly frame: ObjectFrame = { spin: 1 };
  private readonly backgroundFrame: BackgroundFrame = { dt: 0, dtReact: 0, dtReal: 0, sign: 1 };
  object: ObjectInstance | null = null;
  background: BackgroundInstance | null = null;
  objectId: ObjectId | null = null;
  backgroundId: BackgroundId | null = null;
  private detail = 2;

  constructor(
    private readonly viewport: Viewport,
    private readonly theme: RenderTheme,
  ) {
    this.shadow = new ShadowBaker(viewport.renderer);
    this.objectEnv = { renderer: viewport.renderer, shadow: this.shadow, theme };
  }

  /** Disposes the old object and creates the new one. */
  setObject(id: ObjectId): void {
    if (id === this.objectId && this.object) return;
    if (this.object) {
      this.viewport.objectScene.remove(this.object.root);
      this.object.dispose();
    }
    this.object = findObject(id).create(this.objectEnv);
    this.objectId = id;
    this.viewport.objectScene.add(this.object.root);
  }

  /** Disposes the old background and creates the new one. */
  setBackground(id: BackgroundId): void {
    if (id === this.backgroundId && this.background) return;
    if (this.background) {
      this.viewport.backgroundScene.remove(this.background.mesh);
      this.background.dispose();
    }
    this.background = findBackground(id).create({ theme: this.theme });
    this.backgroundId = id;
    this.background.setDetail(this.detail);
    this.syncBackgroundSize();
    this.viewport.backgroundScene.add(this.background.mesh);
  }

  setDetail(detail: number): void {
    this.detail = detail;
    this.background?.setDetail(detail);
  }

  syncBackgroundSize(): void {
    this.background?.setSize(this.viewport.width, this.viewport.height, this.viewport.pixelRatio);
  }

  updateObject(dt: number, spin: number): void {
    this.frame.spin = spin;
    this.object?.update(dt, this.frame);
  }

  /** `dt` is signed by direction, `dtReact` is capped at 2x, `dtReal` is unscaled, `sign` is the direction. */
  updateBackground(
    dt: number,
    dtReact: number,
    dtReal: number,
    sign: number,
    input: InputSource,
  ): void {
    const f = this.backgroundFrame;
    f.dt = dt;
    f.dtReact = dtReact;
    f.dtReal = dtReal;
    f.sign = sign;
    this.background?.update(f, input);
  }

  place(placement: Placement): void {
    const root = this.object?.root;
    if (!root) return;
    root.position.set(placement.x, placement.y, 0);
    root.scale.setScalar(placement.radius);
  }

  rebake(): void {
    this.object?.rebake();
  }

  dispose(): void {
    this.object?.dispose();
    this.background?.dispose();
    this.shadow.dispose();
  }
}
