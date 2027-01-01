import { OrthographicCamera, Scene, WebGLRenderTarget } from 'three';
import { deriveTheme } from '@pi/colour';
import type { Theme } from '@pi/colour';
import { lookKey } from '@pi/schema';
import { isModelId } from '@pi/schema';
import type { BackgroundId, Look, ModelId, ObjectId } from '@pi/schema';
import { BACKGROUNDS, drawsEnchanted, findBackground } from '../backgrounds/registry.ts';
import type { BackgroundFrame, BackgroundInstance } from '../backgrounds/types.ts';
import { NullInput } from '../input/input-source.ts';
import { customModel, customModels, modelsLoaded } from '../objects/custom-model.ts';
import { availableObjects, findObject } from '../objects/registry.ts';
import { canSpin } from '../objects/types.ts';
import type { ObjectFrame, ObjectInstance } from '../objects/types.ts';
import { advanceHue } from './colour-fx.ts';
import type { Stage } from './stage.ts';
import type { RenderTheme } from './theme.ts';
import type { Viewport } from './viewport.ts';

/** Twice the largest tile on screen (a 4-column studio tile is about 140 CSS px), so a 2x screen is sharp. */
export const THUMB_WIDTH = 288;
export const THUMB_HEIGHT = 216;
/**
 * A tile shows a 720 by 540 logical pixel piece of the screen (4:3, like the tile), drawn at
 * `THUMB_WIDTH / REF_WIDTH` pixels per logical pixel: small enough to show the pattern's layout,
 * large enough that dots, lines and waves stay readable on a small tile.
 */
const REF_WIDTH = 720;
const REF_HEIGHT = 540;
/** The hue (in turns) a still rainbow tile shows. */
const STILL_HUE = 0.12;
const HALF_HEIGHT = 1.28;
/** The live preview redraws at most this often, in seconds: a readback stalls the GPU pipeline. */
const PREVIEW_INTERVAL = 1 / 30;

/** `look` is a composite tile: a look's background and object in its own colours, in one draw. */
export type ThumbKind = 'object' | 'background' | 'look';
/** The two kinds that have a live instance of their own. */
type ShapeKind = 'object' | 'background';
/** The object's size in a look tile, against the background it stands on. */
const LOOK_OBJECT_SCALE = 0.78;

/** Warm-up falls back to a timer this long (ms) where `requestIdleCallback` is missing. */
const WARM_DELAY_MS = 150;
/** The longest an idle callback may wait (ms) before it runs anyway. */
const WARM_IDLE_TIMEOUT_MS = 2000;

/**
 * One tile: its own small canvas, which holds the latest image (stored as read, bottom row first,
 * so the page shows it with a CSS flip) and is kept as it is while a new image is due.
 */
interface Entry {
  readonly kind: ThumbKind;
  readonly id: string;
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D | null;
  /** The canvas's `contextrestored` listener, removed in `dispose`. */
  readonly onRestored: () => void;
  /** Whether the canvas holds an image yet. */
  drawn: boolean;
  /** Whether the page asked for the tile (the panel has been opened), so it is drawn and redrawn. */
  requested: boolean;
  queued: boolean;
  /** A `look` tile only: what it shows, and the text of those fields that it was drawn from. */
  look: Look | null;
  key: string;
}

interface Preview {
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
  readonly object: ObjectInstance | null;
  readonly background: BackgroundInstance | null;
  /** A look preview only: the look's own colours, put on the shared theme for each draw. */
  readonly theme: Theme | null;
  /** Multiplies the real time of each layer (1 for a shape preview). */
  readonly objectSpeed: number;
  readonly backgroundSpeed: number;
  /** 1 forward, -1 when the look reverses a background that runs its clock backwards. */
  readonly sign: number;
  readonly spin: number;
  readonly canSpin: boolean;
  readonly floating: boolean;
  /** A look preview only: whether each layer runs the rainbow, and its colour speed. */
  readonly rainbowObject: boolean;
  readonly rainbowBackground: boolean;
  readonly colourSpeedObject: number;
  readonly colourSpeedBackground: number;
  /** The two hue clocks, in turns, advanced by each preview frame. */
  hueObject: number;
  hueBackground: number;
}

/** The one live thing a tile is drawn from. Kept for the session, so its shader program stays. */
interface Slot {
  readonly object: ObjectInstance | null;
  readonly background: BackgroundInstance | null;
}

/**
 * Thumbnails through the one renderer. Each is drawn into a small render target, read back and
 * put straight into the tile's own canvas (no image encoding), and drawn again after a colour
 * change, at most one tile per frame while the panel is open and settled, with the old image
 * shown until the new one is ready. Each tile keeps one object or background instance for the
 * session, used for every draw and for the live preview, so no shader program is rebuilt. After
 * start, `warmUp` makes those instances and compiles their programs in idle time, one at a time,
 * so the first menu open has little left to do. One live preview at most, redrawn at 30 per second
 * at most, which reuses one pixel buffer, so a preview frame allocates nothing.
 */
export class Thumbnails {
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(
    -HALF_HEIGHT * (THUMB_WIDTH / THUMB_HEIGHT),
    HALF_HEIGHT * (THUMB_WIDTH / THUMB_HEIGHT),
    HALF_HEIGHT,
    -HALF_HEIGHT,
    -10,
    10,
  );
  private readonly target = new WebGLRenderTarget(THUMB_WIDTH, THUMB_HEIGHT);
  private readonly pixels = new Uint8ClampedArray(THUMB_WIDTH * THUMB_HEIGHT * 4);
  private readonly bytes = new Uint8Array(this.pixels.buffer);
  private readonly image = new ImageData(this.pixels, THUMB_WIDTH, THUMB_HEIGHT);
  private readonly input = new NullInput();
  private readonly frame: ObjectFrame = { spin: 1, canSpin: false, floating: true };
  private readonly backgroundFrame: BackgroundFrame = {
    dt: 0,
    dtReact: 0,
    dtReal: 0,
    sign: 1,
    sound: 0,
    blur: false,
  };
  private readonly entries = new Map<string, Entry>();
  private readonly slots = new Map<string, Slot>();
  /** Tiles waiting to be drawn, oldest first. `head` is the next. Emptied when it is reached. */
  private readonly queue: Entry[] = [];
  private head = 0;
  /** Warm-up: the tiles still to prepare, the next one, and whether a step is running or due. */
  private readonly warmList: { kind: ShapeKind; id: string }[] = [];
  private warmNext = 0;
  private warmActive = false;
  private warmHandle = 0;
  /** True from the start of a step until its programs are compiled: no second step meanwhile. */
  private warmBusy = false;
  private warmIdle = false;
  /** Bumped when the context is restored or the thumbnails are disposed, so a late step stops. */
  private warmEpoch = 0;
  private preview: Preview | null = null;
  private previewTime = 0;

  constructor(
    private readonly viewport: Viewport,
    private readonly stage: Stage,
    private readonly theme: RenderTheme,
    /** Where a tile's canvas comes from; the settings window keeps them across a dispose. */
    private readonly makeCanvas: (kind: ThumbKind, id: string) => HTMLCanvasElement = () =>
      document.createElement('canvas'),
    /** Called when a tile was queued outside a request (a lost image): the owner runs its loop. */
    private readonly onDue: () => void = () => undefined,
  ) {
    this.camera.position.z = 5;
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  private readonly onVisibility = (): void => {
    if (document.visibilityState === 'visible' && this.warmActive && this.warmHandle === 0) {
      this.scheduleWarm();
    }
  };

  get previewing(): boolean {
    return this.preview !== null;
  }

  /** Whether a tile waits to be drawn. */
  get pending(): boolean {
    return this.head < this.queue.length;
  }

  /**
   * A colour changed: every tile of `kind` is due again. Nothing is drawn here; each tile joins
   * the queue once, however often this is called, and keeps its old image until redrawn.
   */
  invalidate(kind: ShapeKind): void {
    for (const entry of this.entries.values()) {
      if (entry.kind === kind && entry.requested) this.enqueue(entry);
    }
  }

  /**
   * Every requested tile is due again, once: it is marked undrawn and queued, and its old image
   * stays until the new one is ready. For a window that may have lost its canvas pixels.
   */
  redrawAll(): void {
    for (const entry of this.entries.values()) {
      if (!entry.requested) continue;
      entry.drawn = false;
      this.enqueue(entry);
    }
  }

  /**
   * After a restored graphics context: the instances held GPU objects that are gone, so they are
   * dropped and made again when next needed. The images are redrawn too, since a context loss
   * may have taken the tiles' pixels with it.
   */
  contextRestored(): void {
    this.stopPreview();
    this.releaseSlots();
    this.redrawAll();
    // The programs are gone too: prepare them again in idle time, if the warm-up had started.
    this.warmEpoch += 1;
    this.warmBusy = false;
    this.cancelWarm();
    if (this.warmActive) {
      this.warmNext = 0;
      this.scheduleWarm();
    }
  }

  /**
   * These models of yours changed (null: first read): their instances are disposed, and only the
   * tiles that show them are due again (their object tiles, and looks that use them). The tile of
   * a model that went is forgotten.
   */
  modelsChanged(ids: readonly ModelId[] | null): void {
    const hit = (id: string): id is ModelId => isModelId(id) && ids?.includes(id) !== false;
    for (const [key, slot] of this.slots) {
      if (!key.startsWith('object:') || !hit(key.slice('object:'.length))) continue;
      if (this.preview?.object === slot.object) this.stopPreview();
      slot.object?.dispose();
      this.slots.delete(key);
    }
    for (const [key, entry] of this.entries) {
      const id = entry.kind === 'look' ? entry.look?.object : entry.id;
      if (entry.kind === 'background' || id === undefined || !hit(id)) continue;
      if (entry.kind === 'object' && modelsLoaded() && !customModel(id)) {
        entry.canvas.removeEventListener('contextrestored', entry.onRestored);
        this.entries.delete(key);
        continue;
      }
      if (!entry.requested) continue;
      entry.drawn = false;
      this.enqueue(entry);
    }
    // Models that came after the warm-up began are prepared too.
    if (this.warmActive) {
      for (const m of customModels()) {
        if (hit(m.id)) this.warmList.push({ kind: 'object', id: m.id });
      }
      this.scheduleWarm();
    }
    this.onDue();
  }

  /** The canvas of one tile, made on first use. It is empty until the tile is drawn. */
  canvasFor(kind: ThumbKind, id: string): HTMLCanvasElement {
    return this.entryFor(kind, id).canvas;
  }

  /**
   * The page wants this tile: it is drawn when the panel is open and settled, and again after
   * each colour change. A tile that is drawn already is left alone.
   */
  request(kind: ShapeKind, id: string): void {
    const entry = this.entryFor(kind, id);
    entry.requested = true;
    if (!entry.drawn) this.enqueue(entry);
  }

  private entryFor(kind: ThumbKind, id: string): Entry {
    const key = `${kind}:${id}`;
    let entry = this.entries.get(key);
    if (!entry) {
      const canvas = this.makeCanvas(kind, id);
      canvas.width = THUMB_WIDTH;
      canvas.height = THUMB_HEIGHT;
      // CPU-backed: a GPU-accelerated 2D canvas can lose its pixels (a hidden window, a device
      // reset), and a tile is written once and read rarely.
      const context = canvas.getContext('2d', { willReadFrequently: true });
      const created: Entry = {
        kind,
        id,
        canvas,
        context,
        onRestored: () => {
          // The canvas was cleared by a 2D context loss: draw the tile again.
          created.drawn = false;
          if (created.requested && this.entries.get(key) === created) {
            this.enqueue(created);
            this.onDue();
          }
        },
        drawn: false,
        requested: false,
        queued: false,
        look: null,
        key: '',
      };
      entry = created;
      canvas.addEventListener('contextrestored', created.onRestored);
      this.entries.set(key, entry);
    }
    return entry;
  }

  private enqueue(entry: Entry): void {
    if (entry.queued) return;
    entry.queued = true;
    this.queue.push(entry);
  }

  /** Draws the next queued tile. Returns true when one was drawn. */
  private drain(): boolean {
    if (this.head >= this.queue.length) return false;
    if (this.viewport.contextLost) return false;
    const entry = this.queue[this.head];
    this.head += 1;
    if (this.head >= this.queue.length) {
      this.queue.length = 0;
      this.head = 0;
    }
    if (!entry) return false;
    entry.queued = false;
    // A tile forgotten while it waited.
    if (this.entries.get(`${entry.kind}:${entry.id}`) !== entry) return false;
    const kind = entry.kind;
    if (kind === 'look') return this.drawLook(entry);
    const slot = this.slotFor(kind, entry.id);
    this.restPose(slot);
    this.attach(slot);
    this.draw(slot.background);
    this.detach(slot);
    // A still is done with its drawing targets: only a live preview keeps them.
    slot.background?.release?.();
    // The pixels are bottom row first, and the page flips the canvas with CSS.
    entry.context?.putImageData(this.image, 0, 0);
    entry.drawn = true;
    return true;
  }

  /**
   * The page wants the look tile `id` to show `look`. It is drawn when it has no image yet or when
   * the fields changed since (an edit); a tile that shows these fields already is left alone.
   */
  requestLook(id: string, look: Look): void {
    const entry = this.entryFor('look', id);
    const key = lookKey(look);
    entry.look = look;
    entry.requested = true;
    if (!entry.drawn || entry.key !== key) {
      entry.key = key;
      this.enqueue(entry);
    }
  }

  /** The look is gone: its tile and its place in the queue are dropped. */
  forgetLook(id: string): void {
    const key = `look:${id}`;
    const entry = this.entries.get(key);
    if (!entry) return;
    entry.look = null;
    entry.requested = false;
    entry.canvas.removeEventListener('contextrestored', entry.onRestored);
    this.entries.delete(key);
  }

  /**
   * One look tile: the look's background and object on one scene, in the look's own colours (the
   * shared theme is set for the draw and put back at once), at rest. Reuses the instances of the
   * two shape tiles, so no new shader program is built. Returns true when it drew.
   */
  private drawLook(entry: Entry): boolean {
    const look = entry.look;
    if (!look || this.entries.get(`look:${entry.id}`) !== entry) return false;
    const previous = this.theme.current;
    this.theme.set(
      deriveTheme(
        { hue: look.objectHue, strength: look.objectStrength },
        { hue: look.backgroundHue, strength: look.backgroundStrength },
      ),
    );
    const object = this.slotFor('object', look.object);
    const background = this.slotFor('background', look.background, look.enchant);
    this.restPose(object);
    this.restPose(background);
    this.attach(background);
    this.attach(object);
    object.object?.root.scale.setScalar(LOOK_OBJECT_SCALE);
    this.setRainbow(look.rainbowObject, look.rainbowBackground, STILL_HUE, STILL_HUE);
    this.draw(background.background);
    background.background?.release?.();
    this.setRainbow(false, false, 0, 0);
    this.detach(object);
    this.detach(background);
    if (previous) this.theme.set(previous);
    entry.context?.putImageData(this.image, 0, 0);
    entry.drawn = true;
    return true;
  }

  /**
   * The instance of one tile, made on first use. `enchant` is for look tiles: on a background that
   * has the effect it gives a second instance, the enchanted one. Picker tiles are always plain.
   */
  private slotFor(kind: ShapeKind, id: string, enchant = false): Slot {
    const enchanted = drawsEnchanted(id as BackgroundId, enchant);
    const key = enchanted ? `${kind}:${id}:enchanted` : `${kind}:${id}`;
    const hit = this.slots.get(key);
    if (hit) return hit;
    const object =
      kind === 'object' ? findObject(id as ObjectId).create(this.stage.plainEnv) : null;
    let background: BackgroundInstance | null = null;
    if (kind === 'background') {
      const entry = findBackground(id as BackgroundId);
      const env = {
        theme: this.theme,
        fx: this.stage.plainFx,
        gravity: this.stage.plainGravity,
        object: this.stage.plainFeed,
        reflection: this.stage.plainReflection,
      };
      background = enchanted && entry.enchanted ? entry.enchanted(env) : entry.create(env);
    }
    // A piece of the screen, scaled down to the tile (see REF_WIDTH).
    background?.setSize(REF_WIDTH, REF_HEIGHT, THUMB_WIDTH / REF_WIDTH);
    background?.setThumbnail();
    background?.setDetail(2);
    // Drawn first when a look tile puts an object in front of it (it writes no depth).
    if (background?.mesh) background.mesh.renderOrder = -1;
    const slot: Slot = { object, background };
    this.slots.set(key, slot);
    return slot;
  }

  /**
   * Back to the state a new instance has, so a tile looks the same after a preview as before it:
   * the background at a fixed time of its loop, the object at rest and in the current colours.
   * A background that never gets a key press or sound keeps nothing else the preview could move.
   */
  private restPose(slot: Slot): void {
    slot.background?.setTime(slot.background.period * 0.17);
    if (slot.object) {
      slot.object.restPose();
      slot.object.syncEffects(this.stage.plainEnv.star);
    }
  }

  /**
   * Puts the rainbow on the shared thumbnail colour animation for one draw (the picker tiles and
   * the look tiles read the same uniforms, which rest at no rainbow). Callers put it back after.
   */
  private setRainbow(object: boolean, background: boolean, hueO: number, hueB: number): void {
    const fx = this.stage.plainFx;
    fx.rainbowObject.value = object ? 1 : 0;
    fx.rainbowBackground.value = background ? 1 : 0;
    fx.hueObject.value = hueO;
    fx.hueBackground.value = hueB;
  }

  private releaseSlots(): void {
    for (const slot of this.slots.values()) {
      slot.object?.dispose();
      slot.background?.dispose();
    }
    this.slots.clear();
  }

  private attach(slot: Slot): void {
    if (slot.background?.mesh) this.scene.add(slot.background.mesh);
    if (slot.object) {
      slot.object.root.scale.setScalar(1);
      slot.object.root.position.set(0, 0, 0);
      this.scene.add(slot.object.root);
    }
  }

  private detach(slot: Slot): void {
    if (slot.object) this.scene.remove(slot.object.root);
    if (slot.background?.mesh) this.scene.remove(slot.background.mesh);
  }

  /**
   * Draws the attached content into the render target and reads it back. A background that draws
   * itself goes first. Allocation free once its targets exist.
   */
  private draw(background: BackgroundInstance | null): void {
    const r = this.viewport.renderer;
    r.setRenderTarget(this.target);
    r.setClearColor(this.theme.bgDark, 1);
    r.clear();
    if (background?.draw) {
      background.draw(r, this.target);
      r.clearDepth();
    }
    r.render(this.scene, this.camera);
    r.readRenderTargetPixels(this.target, 0, 0, THUMB_WIDTH, THUMB_HEIGHT, this.bytes);
    r.setRenderTarget(null);
    r.setClearColor(0x000000, 1);
  }

  /** Starts the live preview in `canvas`, which must show its pixels upside down (CSS flip). */
  startPreview(kind: ShapeKind, id: string, canvas: HTMLCanvasElement): void {
    this.stopPreview();
    const context = canvas.getContext('2d');
    if (!context || this.viewport.contextLost) return;
    canvas.width = THUMB_WIDTH;
    canvas.height = THUMB_HEIGHT;
    const slot = this.slotFor(kind, id);
    this.restPose(slot);
    this.attach(slot);
    this.previewTime = 0;
    this.preview = {
      canvas,
      context,
      object: slot.object,
      background: slot.background,
      theme: null,
      objectSpeed: 1,
      backgroundSpeed: 1,
      sign: 1,
      spin: 1,
      canSpin: kind === 'object' && findObject(id as ObjectId).turn === 'wheel',
      floating: true,
      rainbowObject: false,
      rainbowBackground: false,
      colourSpeedObject: 0,
      colourSpeedBackground: 0,
      hueObject: 0,
      hueBackground: 0,
    };
  }

  /**
   * Starts the live preview of a whole look in `canvas` (pixels upside down, like a tile): its
   * background and object in its own colours, at its own speeds, spin and direction. Effects, the
   * sound and the cursor are left out. The theme of the look is built here, once; each frame puts
   * it on the shared theme for the draw and puts the old one back, so the scene is not touched.
   */
  startLookPreview(look: Look, canvas: HTMLCanvasElement): void {
    this.stopPreview();
    const context = canvas.getContext('2d');
    if (!context || this.viewport.contextLost) return;
    canvas.width = THUMB_WIDTH;
    canvas.height = THUMB_HEIGHT;
    const object = this.slotFor('object', look.object);
    const background = this.slotFor('background', look.background, look.enchant);
    this.restPose(object);
    this.restPose(background);
    this.attach(background);
    this.attach(object);
    object.object?.root.scale.setScalar(LOOK_OBJECT_SCALE);
    const objectEntry = findObject(look.object);
    const backgroundEntry = findBackground(look.background);
    const reverses =
      look.backgroundDirection === 'reverse' &&
      backgroundEntry.direction !== undefined &&
      backgroundEntry.directionMode !== 'slant';
    this.previewTime = 0;
    this.preview = {
      canvas,
      context,
      object: object.object,
      background: background.background,
      theme: deriveTheme(
        { hue: look.objectHue, strength: look.objectStrength },
        { hue: look.backgroundHue, strength: look.backgroundStrength },
      ),
      objectSpeed: look.objectSpeed,
      backgroundSpeed: look.backgroundSpeed,
      sign: reverses ? -1 : 1,
      spin: look.spin === 'cw' ? 1 : -1,
      canSpin: canSpin(objectEntry, look),
      floating: look.floating,
      rainbowObject: look.rainbowObject,
      rainbowBackground: look.rainbowBackground,
      colourSpeedObject: look.objectColourSpeed,
      colourSpeedBackground: look.backgroundColourSpeed,
      hueObject: STILL_HUE,
      hueBackground: STILL_HUE,
    };
  }

  stopPreview(): void {
    const p = this.preview;
    if (!p) return;
    this.preview = null;
    this.detach(p);
    p.background?.release?.();
  }

  /**
   * One frame of work, in real time: the live preview if one runs, otherwise at most one queued
   * tile, and only while `drainAllowed` (the panel is open and its opening transition is over).
   * Returns true when it did something that makes the frame slow, so the quality sampler leaves
   * it out. Allocation free.
   */
  step(dt: number, drainAllowed: boolean): boolean {
    const p = this.preview;
    if (!p) return drainAllowed && this.drain();
    if (this.viewport.contextLost) return true;
    // Real time is collected until a redraw is due, so the preview runs at its true speed.
    this.previewTime += dt;
    if (this.previewTime < PREVIEW_INTERVAL - 0.002) return true;
    const elapsed = this.previewTime;
    this.previewTime = 0;
    const previous = this.theme.current;
    if (p.theme) this.theme.set(p.theme);
    const frame = this.frame;
    frame.spin = p.spin;
    frame.canSpin = p.canSpin;
    frame.floating = p.floating;
    if (p.objectSpeed > 0) {
      p.object?.update(elapsed * p.objectSpeed, frame);
    }
    // The shape follows the theme this frame, even when it stands still: a look in its own colours.
    if (p.theme) p.object?.syncEffects(this.stage.plainEnv.star);
    const bf = this.backgroundFrame;
    bf.dt = elapsed * p.backgroundSpeed * p.sign;
    bf.dtReact = elapsed * Math.min(p.backgroundSpeed, 2);
    bf.dtReal = elapsed;
    bf.sign = p.sign;
    p.background?.update(bf, this.input);
    const rainbow = p.rainbowObject || p.rainbowBackground;
    if (rainbow) {
      p.hueObject = advanceHue(p.hueObject, elapsed, p.colourSpeedObject);
      p.hueBackground = advanceHue(p.hueBackground, elapsed, p.colourSpeedBackground);
      this.setRainbow(p.rainbowObject, p.rainbowBackground, p.hueObject, p.hueBackground);
    }
    this.draw(p.background);
    if (rainbow) this.setRainbow(false, false, 0, 0);
    if (p.theme && previous) this.theme.set(previous);
    p.context.putImageData(this.image, 0, 0);
    return true;
  }

  /**
   * Starts preparing every tile in idle time, one step at a time and never two at once: a step
   * makes the tile's instance and starts compiling its shader programs (`compileAsync`, which
   * uses `KHR_parallel_shader_compile` where there is one), and the next step is scheduled when
   * that is done. It waits while the tab is hidden and stops when every instance exists or the
   * context is lost. There is no readback and no drawing here: the first menu open then only has
   * the draws left. Calling it again does nothing.
   */
  warmUp(): void {
    if (this.warmActive) return;
    this.warmActive = true;
    for (const o of availableObjects()) this.warmList.push({ kind: 'object', id: o.id });
    for (const b of BACKGROUNDS) this.warmList.push({ kind: 'background', id: b.id });
    this.scheduleWarm();
  }

  private scheduleWarm(): void {
    if (
      !this.warmActive ||
      this.warmBusy ||
      this.warmHandle !== 0 ||
      this.warmNext >= this.warmList.length
    )
      return;
    if (document.visibilityState !== 'visible') return;
    const epoch = this.warmEpoch;
    const run = (): void => {
      this.warmHandle = 0;
      if (epoch === this.warmEpoch) this.warmStep(epoch);
    };
    if (typeof window.requestIdleCallback === 'function') {
      this.warmIdle = true;
      this.warmHandle = window.requestIdleCallback(run, { timeout: WARM_IDLE_TIMEOUT_MS });
    } else {
      this.warmIdle = false;
      this.warmHandle = window.setTimeout(run, WARM_DELAY_MS);
    }
  }

  private cancelWarm(): void {
    if (this.warmHandle === 0) return;
    if (this.warmIdle) window.cancelIdleCallback(this.warmHandle);
    else window.clearTimeout(this.warmHandle);
    this.warmHandle = 0;
  }

  private warmStep(epoch: number): void {
    if (this.viewport.contextLost) return;
    if (document.visibilityState !== 'visible') return;
    // Skip tiles that already have an instance (a draw or a preview made it first).
    while (this.warmNext < this.warmList.length) {
      const item = this.warmList[this.warmNext];
      if (!item || !this.slots.has(`${item.kind}:${item.id}`)) break;
      this.warmNext += 1;
    }
    const item = this.warmList[this.warmNext];
    if (!item) return;
    this.warmNext += 1;
    this.warmBusy = true;
    const slot = this.slotFor(item.kind, item.id);
    const r = this.viewport.renderer;
    // Compile as a thumbnail draw would: into the small target, with only this tile in the scene.
    // The programs are requested during this call, so the tile can leave the scene at once.
    this.attach(slot);
    r.setRenderTarget(this.target);
    slot.background?.compile?.(r);
    const done = r.compileAsync(this.scene, this.camera);
    r.setRenderTarget(null);
    this.detach(slot);
    const next = (): void => {
      if (epoch !== this.warmEpoch) return;
      this.warmBusy = false;
      this.scheduleWarm();
    };
    void done.then(next, next);
  }

  dispose(): void {
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.warmEpoch += 1;
    this.warmBusy = false;
    this.warmActive = false;
    this.cancelWarm();
    this.stopPreview();
    this.releaseSlots();
    for (const entry of this.entries.values()) {
      entry.canvas.removeEventListener('contextrestored', entry.onRestored);
    }
    this.target.dispose();
  }
}
