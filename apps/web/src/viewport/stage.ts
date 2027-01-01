import { Matrix4 } from 'three';
import { isModelId } from '@pi/schema';
import type { BackgroundId, FinishId, ModelId, ObjectId } from '@pi/schema';
import { drawsEnchanted, findBackground } from '../backgrounds/registry.ts';
import type {
  BackgroundEntry,
  BackgroundFrame,
  BackgroundInstance,
  SoundBeat,
} from '../backgrounds/types.ts';
import type { InputSource } from '../input/input-source.ts';
import { DustLayer } from '../objects/finish/dust-layer.ts';
import { FinishFx } from '../objects/finish/finish-fx.ts';
import { findObject } from '../objects/registry.ts';
import { SHADOW_EXTENT, ShadowBaker } from '../objects/shadow.ts';
import { StarFx } from '../objects/star-fx.ts';
import { canSpin } from '../objects/types.ts';
import { LEVELS, dustAmount } from '@pi/quality';
import type { LevelParams } from '@pi/quality';
import type {
  ObjectEntry,
  ObjectEnv,
  ObjectFrame,
  ObjectInstance,
  ObjectPose,
} from '../objects/types.ts';
import { ColourFx } from './colour-fx.ts';
import { ObjectFeed } from './object-feed.ts';
import { PixelBox } from './object-layer.ts';
import type { Placement } from './placement.ts';
import { GravityField } from './gravity.ts';
import { ReflectionField, trailTarget } from './reflection.ts';
import type { RenderTheme } from './theme.ts';
import type { Viewport } from './viewport.ts';

/**
 * How far the object's drawing reaches from its centre, in radii: the shadow and halo quads
 * (`SHADOW_EXTENT`), the shadow's offset (about 0.12) and the bob (0.035), with some margin.
 */
const OBJECT_REACH = SHADOW_EXTENT + 0.2;
/** Room for the glow round the object, in drawing pixels. */
const GLOW_PAD = 48;

/** How fast the scenes feel the object appear and go, per second. */
const PRESENCE_EASE = 4;
/** How fast the shed light's trail grows and loosens, per second: nearly there in 1.5 s. */
const TRAIL_EASE = 2.8;
/** The most the trail changes a second, so that the look does not flip over after a reversal. */
const TRAIL_MOST = 1.2;
/** How fast the aura's lag follows the float, per second: quick, so that fast floating keeps it. */
const LIFT_EASE = 8;
/** The thumbnails' object radius, for a tile's 720 by 540 piece of screen. */
const TILE_RADIUS = 165;

/** One exponential step of `value` towards `aim`, which it takes once within `near`. */
function eased(value: number, aim: number, step: number, near: number): number {
  const gap = aim - value;
  return Math.abs(gap) < near ? aim : value + gap * (1 - Math.exp(-step));
}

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
  /** The live object's mirror image on the black hole's water. */
  readonly reflection = new ReflectionField();
  /** For thumbnails: always off. */
  readonly plainReflection = new ReflectionField();
  /** How strong the reflections of the black hole are, 0 to 1. */
  private reflectionAmount = 0.5;
  /** Where the live object is, for the enchanted backgrounds. */
  private readonly feed = new ObjectFeed();
  /** The object a thumbnail scene answers to: centred and all there. */
  readonly plainFeed = Object.assign(new ObjectFeed(), { radius: TILE_RADIUS });
  private presenceTarget = 1;
  private presenceKnown = false;
  /** The trail amount the shed light is easing to. Not a number until the first frame. */
  private trailAim = Number.NaN;
  /** The float and the Aura setting the shed light is easing to. */
  private liftAim = 0;
  private auraAim = 1;
  private readonly pose: ObjectPose = { angle: 0, offsetY: 0, lift: 0 };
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
  private backgroundEntry: BackgroundEntry | null = null;
  /** The Enchant setting (saved), and whether the live background is the enchanted version. */
  private enchant = false;
  private enchanted = false;
  objectId: ObjectId | null = null;
  backgroundId: BackgroundId | null = null;
  private hasBackgroundDirection = false;
  private slantsBackground = false;
  /** The sound peak that fires the live background's key reaction. */
  beat: SoundBeat = 'bass';
  private detail = 2;
  private params: LevelParams = LEVELS.high;
  /** The chosen finish (saved), and the one built on the live object. */
  private finish: FinishId = 'none';
  private shown: FinishId = 'none';
  private dustDetail = 50;
  private finishFx: FinishFx | null = null;
  private dust: DustLayer | null = null;
  private readonly dustPose = new Matrix4();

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
   * Applies what a level asks of the content: the background's version, the finish, background
   * samples, blur and dither, and the size of the baked fields and the Mobius strip. Only a change
   * of the field size or the strip segments rebuilds the live object: High to Max, Max to Ultra and
   * back, but not Medium to High. The finish is built at most once: before a rebuild it is only
   * cleared and `setObject` puts it on the new object, otherwise it is applied in place. An
   * enchanted background makes its content on the first compile or draw, so it too is built once,
   * and a change between plain and enchanted makes one new instance.
   * The 512 texel baker is shared by Max and Ultra and kept when both ask for it; it is made on
   * the way up from 256 and disposed on the way down, after the object that used it. The new
   * object starts at rest: its turn and bob are not carried over, which is rare and only on a
   * manual change of level (or an Auto step across High and Max).
   */
  setQuality(params: LevelParams): void {
    const previous = this.params;
    this.params = params;
    const rebuild =
      previous.fieldSize !== params.fieldSize ||
      previous.mobiusSegments[0] !== params.mobiusSegments[0] ||
      previous.mobiusSegments[1] !== params.mobiusSegments[1];
    if (rebuild) this.clearFinish();
    this.syncBackground();
    if (!rebuild) this.applyFinish();
    this.background?.setQuality(params.samples, params.motionBlur, params.dither);
    this.setDetail(params.detail);
    if (!rebuild) return;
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
      this.clearFinish();
      this.viewport.objectScene.remove(this.object.root);
      this.object.dispose();
    }
    this.entry = findObject(id);
    this.object = this.entry.create(this.objectEnv);
    this.objectId = id;
    this.viewport.objectScene.add(this.object.root);
    this.syncGravityTexture();
    this.syncReflection();
    this.applyFinish();
  }

  /** These models of yours changed (null: first read): the live object is made again if one. */
  modelsChanged(ids: readonly ModelId[] | null): void {
    const id = this.objectId;
    if (!this.object || !isModelId(id) || ids?.includes(id) === false) return;
    this.clearFinish();
    this.viewport.objectScene.remove(this.object.root);
    this.object.dispose();
    this.object = null;
    this.setObject(id);
  }

  /** The strength of the object's reflection on the black hole and on its Liquid finish. */
  setReflection(amount: number): void {
    this.reflectionAmount = Math.min(1, Math.max(0, amount));
  }

  /** Whether the live background is the black hole. */
  private get blackHole(): boolean {
    return this.enchanted && this.backgroundEntry?.id === 'fraser';
  }

  /**
   * Hands the silhouette to the black hole while it shows: for the reflection and for the light
   * pulled off the object, which stays with the reflection at 0.
   */
  private syncReflection(): void {
    const wanted = this.blackHole;
    this.star.mirror.value = wanted ? 1 : 0;
    if (!wanted) {
      this.reflection.strength.value = 0;
      this.reflection.presence.value = 0;
    } else if (this.object) this.reflection.texture.value = this.object.gravityTexture();
  }

  /** The chosen finish. It is built only at High and above. */
  setFinish(finish: FinishId): void {
    this.finish = finish;
    this.applyFinish();
  }

  /** The dust slider. Only Ultra follows it, and only the amount drawn moves. */
  setDustDetail(detail: number): void {
    this.dustDetail = detail;
    this.dust?.setAmount(this.amount());
  }

  private amount(): ReturnType<typeof dustAmount> {
    const level =
      this.params === LEVELS.ultra ? 'ultra' : this.params.rich === 'full' ? 'max' : 'high';
    return dustAmount(level, this.dustDetail);
  }

  /** Builds what the finish and the level ask for on the live object, and frees what they do not. */
  private applyFinish(): void {
    const object = this.object;
    if (!object) return;
    const want = this.params.rich === 'classic' ? 'none' : this.finish;
    if (want === this.shown) {
      if (!this.dust) return;
      const amount = this.amount();
      // The buffers already hold enough: only the drawn amount moves.
      if (this.dust.capacity === amount.capacity) {
        this.dust.setAmount(amount);
        return;
      }
    }
    this.clearFinish();
    if (want === 'none') return;
    const fx = (this.finishFx ??= new FinishFx(this.theme, this.fx, this.star.face));
    this.shown = want;
    const renderer = this.viewport.renderer;
    if (want === 'liquid') {
      object.setLiquid(fx);
      this.viewport.setFinishLayer(true);
      renderer.compile(this.viewport.objectScene, this.viewport.objectCamera);
    } else {
      const source = object.setDust(true);
      if (!source) return;
      this.dust = new DustLayer(source, fx, this.amount());
      this.viewport.overlay = this.dust;
      this.dust.compile(renderer);
    }
  }

  private clearFinish(): void {
    if (this.shown === 'none') return;
    if (this.shown === 'liquid') {
      this.object?.setLiquid(null);
      this.viewport.setFinishLayer(false);
    } else {
      this.viewport.overlay = null;
      this.dust?.dispose();
      this.dust = null;
      this.object?.setDust(false);
    }
    this.shown = 'none';
  }

  /**
   * Disposes the old background and creates the new one. The Enchant setting comes in the same
   * call, so a change of both (a preset) builds once.
   */
  setBackground(id: BackgroundId, enchant: boolean): void {
    this.enchant = enchant;
    if (id === this.backgroundId && this.background) {
      this.syncBackground();
      return;
    }
    const entry = findBackground(id);
    this.hasBackgroundDirection = entry.direction !== undefined;
    this.slantsBackground = entry.directionMode === 'slant';
    this.backgroundEntry = entry;
    this.beat = entry.beat;
    this.backgroundId = id;
    this.buildBackground(entry);
  }

  /** Whether the chosen background shows enchanted at the current level. */
  private wantsEnchanted(id: BackgroundId): boolean {
    return this.params.rich !== 'classic' && drawsEnchanted(id, this.enchant);
  }

  /**
   * Makes the instance for the chosen background: the enchanted version, or the plain one (also
   * below High, where the saved choice stays). The plain and the enchanted loops have different
   * periods and pictures, so the new one starts its own clock; the Direction is not its state and
   * carries over.
   */
  private buildBackground(entry: BackgroundEntry): void {
    this.removeBackground();
    this.enchanted = this.wantsEnchanted(entry.id);
    const env = {
      theme: this.theme,
      fx: this.fx,
      gravity: this.gravity,
      object: this.feed,
      reflection: this.reflection,
    };
    const background = this.enchanted && entry.enchanted ? entry.enchanted(env) : entry.create(env);
    this.background = background;
    background.setFull?.(this.params.rich === 'full');
    background.setGrade?.(this.grade);
    background.setDetail(this.detail);
    background.setQuality(this.params.samples, this.params.motionBlur, this.params.dither);
    this.syncBackgroundSize();
    if (background.mesh) this.viewport.backgroundScene.add(background.mesh);
    this.viewport.drawer = background.draw ? background : null;
    this.syncReflection();
  }

  private removeBackground(): void {
    const background = this.background;
    if (!background) return;
    if (background.mesh) this.viewport.backgroundScene.remove(background.mesh);
    this.viewport.drawer = null;
    background.dispose();
    this.background = null;
  }

  /**
   * After a change of the level or of Enchant: a new instance only when the version changes,
   * otherwise the enchanted one is told the light or the full version.
   */
  private syncBackground(): void {
    const entry = this.backgroundEntry;
    if (!entry) return;
    if (this.wantsEnchanted(entry.id) !== this.enchanted) this.buildBackground(entry);
    else {
      this.background?.setFull?.(this.params.rich === 'full');
      this.background?.setGrade?.(this.grade);
    }
  }

  private get grade(): 'high' | 'max' | 'ultra' {
    return this.params === LEVELS.ultra ? 'ultra' : this.params === LEVELS.max ? 'max' : 'high';
  }

  /** The graphics context is lost: drawing targets are dropped, and made again when drawn. */
  releaseTargets(): void {
    this.background?.release?.();
    this.dust?.release();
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

  /** Fades the object effects, and the object as the scenes feel it, by `dt` real seconds. */
  stepEffects(dt: number, hidden: boolean, reducedMotion: boolean): void {
    this.star.step(dt, hidden);
    if (reducedMotion) this.finishFx?.rest();
    this.presenceTarget = hidden ? 0 : 1;
    const feed = this.feed;
    const gap = this.presenceTarget - feed.strength;
    if (!this.presenceKnown || Math.abs(gap) < 0.005) feed.strength = this.presenceTarget;
    else feed.strength += gap * (1 - Math.exp(-dt * PRESENCE_EASE));
    this.presenceKnown = true;
  }

  /** The Aura setting: the light the object sheds fades in or out. */
  setAura(on: boolean): void {
    this.auraAim = on ? 1 : 0;
  }

  /**
   * The aura, the light the object sheds: a trail behind its turn and its float, vapour when it
   * stands. `speed` is the object's speed (0 while it stands or is hidden). A reversal eases to
   * vapour first and then grows the other way. The first frame does not ease. `dt` is real
   * seconds. Allocation free.
   */
  stepAura(dt: number, spin: number, speed: number): void {
    const { trail, lift, aura } = this.reflection;
    const target = trailTarget(spin, this.frame.canSpin ? speed : 0);
    this.pose.lift = 0;
    if (speed > 0 && this.frame.floating) this.object?.pose(this.pose);
    this.liftAim = this.pose.lift;
    const first = Number.isNaN(this.trailAim);
    this.trailAim = target;
    if (first) {
      trail.value = target;
      lift.value = this.liftAim;
      aura.value = this.auraAim;
      return;
    }
    // Nearly all vapour (within 0.15) is near enough to set off the other way.
    const aim = trail.value * target < 0 && Math.abs(trail.value) > 0.15 ? 0 : target;
    const turned = eased(trail.value, aim, dt * TRAIL_EASE, 0.02) - trail.value;
    trail.value += Math.min(Math.abs(turned), dt * TRAIL_MOST) * Math.sign(turned);
    lift.value = eased(lift.value, this.liftAim, dt * LIFT_EASE, 0.005);
    aura.value = eased(aura.value, this.auraAim, dt * PRESENCE_EASE, 0.005);
  }

  /** True while an enchanted background is still easing: to a shown or hidden object, or its aura. */
  get sceneSettling(): boolean {
    const r = this.reflection;
    return (
      this.viewport.drawer !== null &&
      (this.feed.strength !== this.presenceTarget ||
        (!Number.isNaN(this.trailAim) &&
          (r.trail.value !== this.trailAim ||
            r.lift.value !== this.liftAim ||
            r.aura.value !== this.auraAim)))
    );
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
    this.finishFx?.step(dt);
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
    this.feed.x = placement.x;
    this.feed.y = placement.y;
    this.feed.radius = placement.radius;
    const root = this.object?.root;
    if (!root) return;
    root.position.set(placement.x, placement.y, 0);
    root.scale.setScalar(placement.radius);
    this.object?.syncEffects(this.star);
    this.placeGravity(placement);
    this.placeBox(placement);
    this.placeFinish(placement);
    this.placeReflection();
  }

  /** The finish's colours, clock and, for the dust, its box. Allocation free. */
  private placeFinish(placement: Placement): void {
    const fx = this.finishFx;
    if (!fx || this.shown === 'none' || !this.object) return;
    const v = this.viewport;
    // Liquid mirrors the rings of the enchanted tunnel.
    const tunnel =
      this.enchanted && this.backgroundId === 'tunnel' ? (this.background?.clock ?? null) : null;
    const hole = this.blackHole ? (this.background?.clock ?? null) : null;
    fx.sync(v.height / 2, tunnel, hole, this.reflectionAmount);
    if (!this.dust) return;
    this.object.dustPose(this.dustPose, fx.time.value);
    this.dust.place(
      placement.x,
      placement.y,
      placement.radius,
      v.width,
      v.height,
      v.pixelRatio,
      this.dustPose,
      this.frame.spin,
    );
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

  /** The reflection's turn, bob and strength. It goes while the dust is away. Allocation free. */
  private placeReflection(): void {
    if (this.star.mirror.value === 0 || !this.object) return;
    this.object.pose(this.pose);
    const r = this.reflection;
    r.rotation.value.set(Math.cos(this.pose.angle), Math.sin(this.pose.angle));
    r.bob.value = this.pose.offsetY;
    r.white.value = this.star.face.value;
    const phase = this.dust ? (this.finishFx?.phase.value ?? 0) : 0;
    // Gone quickly as the dust leaves, and back as it settles.
    const away = Math.min(1, Math.max(0, Math.min(phase, 1 - phase) / 0.18));
    r.presence.value = this.feed.strength * (1 - away);
    r.loose.value = this.objectId === 'mobius' ? 1 : 0;
    r.swivel.value = this.entry?.turn === 'swivel' ? 1 : 0;
    r.strength.value = this.reflectionAmount * r.presence.value;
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
    this.clearFinish();
    this.object?.dispose();
    this.removeBackground();
    if (this.shadow !== this.plainShadow) this.shadow.dispose();
    this.plainShadow.dispose();
  }
}
