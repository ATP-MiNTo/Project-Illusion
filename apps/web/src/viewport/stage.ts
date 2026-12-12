import type { BackgroundId, ObjectId } from '@pi/schema';
import { findBackground } from '../backgrounds/registry.ts';
import type { BackgroundFrame, BackgroundInstance, SoundBeat } from '../backgrounds/types.ts';
import type { InputSource } from '../input/input-source.ts';
import { findObject } from '../objects/registry.ts';
import { ShadowBaker } from '../objects/shadow.ts';
import { StarFx } from '../objects/star-fx.ts';
import { canSpin } from '../objects/types.ts';
import type {
  ObjectEntry,
  ObjectEnv,
  ObjectFrame,
  ObjectInstance,
  ObjectPose,
} from '../objects/types.ts';
import { ColourFx } from './colour-fx.ts';
import type { Placement } from './placement.ts';
import { GravityField } from './gravity.ts';
import type { RenderTheme } from './theme.ts';
import type { Viewport } from './viewport.ts';

/** The live object and background, and how they are placed in the scenes. */
export class Stage {
  readonly shadow: ShadowBaker;
  /** The live object: it follows the colour animation and the object effects. */
  readonly objectEnv: ObjectEnv;
  /** For thumbnails: the base colour and no object effects, always. */
  readonly plainEnv: ObjectEnv;
  readonly star = new StarFx();
  /** Gravity uniforms shared by every live background. */
  readonly gravity = new GravityField();
  /** Gravity uniforms that stay off, for thumbnails. */
  readonly plainGravity = new GravityField();
  private readonly pose: ObjectPose = { angle: 0, offsetY: 0 };
  readonly frame: ObjectFrame = { spin: 1, canSpin: false, floating: true };
  private readonly backgroundFrame: BackgroundFrame = {
    dt: 0,
    dtReact: 0,
    dtReal: 0,
    sign: 1,
    sound: 0,
  };
  object: ObjectInstance | null = null;
  private entry: ObjectEntry | null = null;
  background: BackgroundInstance | null = null;
  objectId: ObjectId | null = null;
  backgroundId: BackgroundId | null = null;
  private hasBackgroundDirection = false;
  private slantsBackground = false;
  /** The sound peak that fires the live background's key reaction. */
  beat: SoundBeat = 'bass';
  private detail = 2;

  constructor(
    private readonly viewport: Viewport,
    private readonly theme: RenderTheme,
    readonly fx: ColourFx,
    /** Colour animation that never moves, for thumbnails. */
    readonly plainFx: ColourFx = new ColourFx(),
  ) {
    this.shadow = new ShadowBaker(viewport.renderer);
    this.objectEnv = {
      renderer: viewport.renderer,
      shadow: this.shadow,
      theme,
      fx,
      star: this.star,
    };
    this.plainEnv = {
      renderer: viewport.renderer,
      shadow: this.shadow,
      theme,
      fx: plainFx,
      star: new StarFx(),
    };
  }

  /** Disposes the old object and creates the new one. */
  setObject(id: ObjectId): void {
    if (id === this.objectId && this.object) return;
    if (this.object) {
      this.viewport.objectScene.remove(this.object.root);
      this.object.dispose();
    }
    this.entry = findObject(id);
    this.object = this.entry.create(this.objectEnv);
    this.objectId = id;
    this.viewport.objectScene.add(this.object.root);
    this.syncGravityTexture();
  }

  /** Disposes the old background and creates the new one. */
  setBackground(id: BackgroundId): void {
    if (id === this.backgroundId && this.background) return;
    if (this.background) {
      this.viewport.backgroundScene.remove(this.background.mesh);
      this.background.dispose();
    }
    const entry = findBackground(id);
    this.hasBackgroundDirection = entry.direction !== undefined;
    this.slantsBackground = entry.directionMode === 'slant';
    this.background = entry.create({
      theme: this.theme,
      fx: this.fx,
      gravity: this.gravity,
    });
    this.beat = entry.beat;
    this.backgroundId = id;
    this.background.setDetail(this.detail);
    this.syncBackgroundSize();
    this.viewport.backgroundScene.add(this.background.mesh);
  }

  /** Whether the active background has direction labels. Set with the background, so it is free to read per frame. */
  get backgroundHasDirection(): boolean {
    return this.hasBackgroundDirection;
  }

  /** Whether the reverse direction runs the pattern clock backwards on the active background. */
  get backgroundReversesTime(): boolean {
    return this.hasBackgroundDirection && !this.slantsBackground;
  }

  /** Eases the slant of the active background towards its Direction, when Direction slants it. */
  stepBackgroundDirection(dt: number, reversed: boolean): void {
    if (this.slantsBackground) this.background?.stepSlant(dt, reversed);
  }

  /** True while the slant is still turning (or a new background has yet to take its first step), so the loop keeps drawing. */
  backgroundSettling(reversed: boolean): boolean {
    return this.slantsBackground && (this.background?.slantSettling(reversed) ?? false);
  }

  setDetail(detail: number): void {
    this.detail = detail;
    this.background?.setDetail(detail);
    this.star.setDetail(detail);
    this.syncGravityTexture();
  }

  setWhiteDwarf(on: boolean): void {
    this.star.setWhiteDwarf(on);
  }

  setGravity(on: boolean): void {
    this.star.setGravity(on);
    this.syncGravityTexture();
  }

  /** Hands the object's silhouette to the backgrounds while Gravity can run. Bakes it once. */
  private syncGravityTexture(): void {
    if (this.object && this.star.gravityWanted) {
      this.gravity.texture.value = this.object.gravityTexture();
    }
  }

  /** True while an object effect is fading, so the loop keeps drawing. */
  get starSettling(): boolean {
    return this.star.settling;
  }

  /** Fades the object effects by `dt` real seconds. */
  stepEffects(dt: number, hidden: boolean): void {
    this.star.step(dt, hidden);
  }

  syncBackgroundSize(): void {
    this.background?.setSize(this.viewport.width, this.viewport.height, this.viewport.pixelRatio);
  }

  updateObject(dt: number, spin: number, cubeSpin: boolean, floating: boolean): void {
    const f = this.frame;
    f.spin = spin;
    f.canSpin = this.entry !== null && canSpin(this.entry, cubeSpin);
    f.floating = floating;
    this.object?.update(dt, f);
  }

  /**
   * `dt` is signed by direction, `dtReact` is capped at 2x, `dtReal` is unscaled, `sign` is the
   * direction and `sound` is the smoothed loudness the background may react to (0 when off).
   */
  updateBackground(
    dt: number,
    dtReact: number,
    dtReal: number,
    sign: number,
    sound: number,
    input: InputSource,
  ): void {
    const f = this.backgroundFrame;
    f.dt = dt;
    f.dtReact = dtReact;
    f.dtReal = dtReal;
    f.sign = sign;
    f.sound = sound;
    this.background?.update(f, input);
  }

  place(placement: Placement): void {
    const root = this.object?.root;
    if (!root) return;
    root.position.set(placement.x, placement.y, 0);
    root.scale.setScalar(placement.radius);
    this.object?.syncEffects(this.star);
    this.placeGravity(placement);
  }

  /** Where the silhouette is on screen, in drawing pixels, bob and turn included. */
  private placeGravity(placement: Placement): void {
    const strength = this.star.bend.value;
    if (strength <= 0 || !this.object) {
      // Off: the strength alone says so, and the backgrounds skip the field.
      this.gravity.area.value.w = 0;
      return;
    }
    const v = this.viewport;
    const dpr = v.pixelRatio;
    this.object.pose(this.pose);
    this.gravity.place(
      v.width * 0.5 * dpr + placement.x * dpr,
      v.height * 0.5 * dpr + (placement.y + this.pose.offsetY * placement.radius) * dpr,
      placement.radius * dpr,
      strength,
      this.pose.angle,
    );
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
