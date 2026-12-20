import type { BackgroundId, ObjectId } from '@pi/schema';
import { findBackground } from '../backgrounds/registry.ts';
import type { BackgroundFrame, BackgroundInstance, SoundBeat } from '../backgrounds/types.ts';
import type { InputSource } from '../input/input-source.ts';
import { findObject } from '../objects/registry.ts';
import { SHADOW_EXTENT, ShadowBaker } from '../objects/shadow.ts';
import { StarFx } from '../objects/star-fx.ts';
import { canSpin } from '../objects/types.ts';
import { LEVELS } from '@pi/quality';
import type { LevelParams } from '@pi/quality';
import type {
  ObjectEntry,
  ObjectEnv,
  ObjectFrame,
  ObjectInstance,
  ObjectPose,
} from '../objects/types.ts';
import { ColourFx } from './colour-fx.ts';
import { PixelBox } from './object-layer.ts';
import type { Placement } from './placement.ts';
import { GravityField } from './gravity.ts';
import type { RenderTheme } from './theme.ts';
import type { Viewport } from './viewport.ts';

/**
 * How far the object's drawing reaches from its centre, in radii: the shadow and halo quads
 * (`SHADOW_EXTENT`), the shadow's offset (about 0.12) and the bob (0.035), with some margin.
 */
const OBJECT_REACH = SHADOW_EXTENT + 0.2;
/** Room for the glow round the object, in drawing pixels. */
const GLOW_PAD = 48;

/** The live object and background, and how they are placed in the scenes. */
export class Stage {
  /** The baker of the live object: 256 texels, or 512 at Max and Ultra. */
  shadow: ShadowBaker;
  /** The 256 texel baker: thumbnails always use it, and the live object does below Max. */
  private readonly plainShadow: ShadowBaker;
  /** The live object: it follows the colour animation and the object effects. */
  objectEnv: ObjectEnv;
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
    blur: false,
  };
  /** Where the object is on screen in drawing pixels, from the top left. Rewritten by `place`. */
  readonly box = new PixelBox();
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
  private params: LevelParams = LEVELS.high;

  constructor(
    private readonly viewport: Viewport,
    private readonly theme: RenderTheme,
    readonly fx: ColourFx,
    /** Colour animation that never moves, for thumbnails. */
    readonly plainFx: ColourFx = new ColourFx(),
  ) {
    this.plainShadow = new ShadowBaker(viewport.renderer, 256);
    this.shadow = this.plainShadow;
    this.objectEnv = this.makeEnv(this.plainShadow, LEVELS.high.mobiusSegments);
    this.plainEnv = {
      renderer: viewport.renderer,
      shadow: this.plainShadow,
      theme,
      fx: plainFx,
      star: new StarFx(),
      mobiusSegments: LEVELS.high.mobiusSegments,
    };
  }

  private makeEnv(shadow: ShadowBaker, mobiusSegments: readonly [number, number]): ObjectEnv {
    return {
      renderer: this.viewport.renderer,
      shadow,
      theme: this.theme,
      fx: this.fx,
      star: this.star,
      mobiusSegments,
    };
  }

  /**
   * Applies what a level asks of the content: background samples, blur and dither, and the
   * size of the baked fields and the Mobius strip. Only a change of the field size or the strip
   * segments rebuilds the live object: High to Max, Max to Ultra and back, but not Medium to High.
   * The 512 texel baker is shared by Max and Ultra and kept when both ask for it; it is made on
   * the way up from 256 and disposed on the way down, after the object that used it. The new
   * object starts at rest: its turn and bob are not carried over, which is rare and only on a
   * manual change of level (or an Auto step across High and Max).
   */
  setQuality(params: LevelParams): void {
    const previous = this.params;
    this.params = params;
    this.background?.setQuality(params.samples, params.motionBlur, params.dither);
    this.setDetail(params.detail);
    if (
      previous.fieldSize === params.fieldSize &&
      previous.mobiusSegments[0] === params.mobiusSegments[0] &&
      previous.mobiusSegments[1] === params.mobiusSegments[1]
    ) {
      return;
    }
    const oldShadow = this.shadow;
    this.shadow =
      params.fieldSize === this.shadow.size
        ? this.shadow
        : params.fieldSize === this.plainShadow.size
          ? this.plainShadow
          : new ShadowBaker(this.viewport.renderer, params.fieldSize);
    this.objectEnv = this.makeEnv(this.shadow, params.mobiusSegments);
    const id = this.objectId;
    if (id) {
      if (this.object) {
        this.viewport.objectScene.remove(this.object.root);
        this.object.dispose();
        this.object = null;
      }
      this.setObject(id);
    }
    if (oldShadow !== this.plainShadow && oldShadow !== this.shadow) oldShadow.dispose();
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
    this.background.setQuality(this.params.samples, this.params.motionBlur, this.params.dither);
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
    if (detail === this.detail) return;
    const wanted = this.star.gravityWanted;
    this.detail = detail;
    this.background?.setDetail(detail);
    this.star.setDetail(detail);
    // The silhouette is handed over (and baked) only when Gravity starts to be needed.
    if (this.star.gravityWanted && !wanted) this.syncGravityTexture();
  }

  setWhiteDwarf(on: boolean): void {
    this.star.setWhiteDwarf(on);
  }

  setGravity(on: boolean): void {
    const wanted = this.star.gravityWanted;
    this.star.setGravity(on);
    if (this.star.gravityWanted && !wanted) this.syncGravityTexture();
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

  updateObject(
    dt: number,
    spin: number,
    turns: { readonly cubeSpin: boolean; readonly wheelSpin: boolean },
    floating: boolean,
  ): void {
    const f = this.frame;
    f.spin = spin;
    f.canSpin = this.entry !== null && canSpin(this.entry, turns);
    f.floating = floating;
    this.object?.update(dt, f);
  }

  /**
   * `dt` is signed by direction, `dtReact` is capped at 2x, `dtReal` is unscaled, `sign` is the
   * direction and `sound` is the smoothed loudness the background may react to (0 when off). `blur`
   * allows Ultra's motion blur this frame.
   */
  updateBackground(
    dt: number,
    dtReact: number,
    dtReal: number,
    sign: number,
    sound: number,
    input: InputSource,
    blur: boolean,
  ): void {
    const f = this.backgroundFrame;
    f.dt = dt;
    f.dtReact = dtReact;
    f.dtReal = dtReal;
    f.sign = sign;
    f.sound = sound;
    f.blur = blur;
    this.background?.update(f, input);
  }

  /** The pattern is not advancing: any motion blur from the last frame goes. */
  stopBackgroundBlur(): void {
    this.background?.clearBlur();
  }

  place(placement: Placement): void {
    const root = this.object?.root;
    if (!root) return;
    root.position.set(placement.x, placement.y, 0);
    root.scale.setScalar(placement.radius);
    this.object?.syncEffects(this.star);
    this.placeGravity(placement);
    this.placeBox(placement);
  }

  /** The screen box of the object in drawing pixels, clamped to the drawing buffer. */
  private placeBox(placement: Placement): void {
    const v = this.viewport;
    const dw = v.drawWidth;
    const dh = v.drawHeight;
    const sx = dw / v.width;
    const sy = dh / v.height;
    const cx = dw * 0.5 + placement.x * sx;
    const cy = dh * 0.5 - placement.y * sy;
    const rx = placement.radius * OBJECT_REACH * sx + GLOW_PAD;
    const ry = placement.radius * OBJECT_REACH * sy + GLOW_PAD;
    const x0 = Math.max(0, Math.floor(cx - rx));
    const y0 = Math.max(0, Math.floor(cy - ry));
    const x1 = Math.min(dw, Math.ceil(cx + rx));
    const y1 = Math.min(dh, Math.ceil(cy + ry));
    const b = this.box;
    b.x = x0;
    b.y = y0;
    b.w = Math.max(0, x1 - x0);
    b.h = Math.max(0, y1 - y0);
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
    if (this.shadow !== this.plainShadow) this.shadow.dispose();
    this.plainShadow.dispose();
  }
}
