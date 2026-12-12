import { OrthographicCamera, Scene, WebGLRenderTarget } from 'three';
import type { BackgroundId, ObjectId } from '@pi/schema';
import { findBackground } from '../backgrounds/registry.ts';
import type { BackgroundFrame, BackgroundInstance } from '../backgrounds/types.ts';
import { NullInput } from '../input/input-source.ts';
import { findObject } from '../objects/registry.ts';
import type { ObjectFrame, ObjectInstance } from '../objects/types.ts';
import type { Stage } from './stage.ts';
import type { RenderTheme } from './theme.ts';
import type { Viewport } from './viewport.ts';

export const THUMB_WIDTH = 144;
export const THUMB_HEIGHT = 108;
const HALF_HEIGHT = 1.28;
/** The live preview redraws at most this often, in seconds: a readback stalls the GPU pipeline. */
const PREVIEW_INTERVAL = 1 / 30;

export type ThumbKind = 'object' | 'background';

/** Called when one tile's image is ready or has changed. */
export type ThumbListener = (id: string, url: string) => void;

/** One tile: its latest image and whether it waits in the queue to be drawn again. */
interface Entry {
  readonly kind: ThumbKind;
  readonly id: string;
  /** The latest image as a data URL. Empty until the first draw. Kept while a new one is due. */
  url: string;
  queued: boolean;
}

interface Preview {
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
  readonly object: ObjectInstance | null;
  readonly background: BackgroundInstance | null;
}

/** The one live thing a tile is drawn from. Kept for the session, so its shader program stays. */
interface Slot {
  readonly object: ObjectInstance | null;
  readonly background: BackgroundInstance | null;
}

/**
 * Thumbnails through the one renderer. Each is drawn into a small render target, read into a
 * cached image and drawn again after a colour change, at most one tile per frame while the panel
 * is open, with the old image shown until the new one is ready. Each tile keeps one object or
 * background instance for the session, used for every draw and for the live preview, so no
 * shader program is rebuilt. One live preview at most, redrawn at 30 per second at most, which
 * reuses one pixel buffer, so a preview frame allocates nothing.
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
  private readonly listeners: ThumbListener[][] = [[], []];
  /** Tiles waiting to be drawn, oldest first. `head` is the next. Emptied when it is reached. */
  private readonly queue: Entry[] = [];
  private head = 0;
  private flatten: { source: HTMLCanvasElement; target: HTMLCanvasElement } | null = null;
  private preview: Preview | null = null;
  private previewTime = 0;

  constructor(
    private readonly viewport: Viewport,
    private readonly stage: Stage,
    private readonly theme: RenderTheme,
  ) {
    this.camera.position.z = 5;
  }

  get previewing(): boolean {
    return this.preview !== null;
  }

  /** Calls `listener` whenever a tile of `kind` gets a new image. */
  onImage(kind: ThumbKind, listener: ThumbListener): void {
    this.listeners[kind === 'object' ? 0 : 1]?.push(listener);
  }

  /**
   * A colour changed: every tile of `kind` is due again. Nothing is drawn here; each tile joins
   * the queue once, however often this is called, and keeps its old image until redrawn.
   */
  invalidate(kind: ThumbKind): void {
    for (const entry of this.entries.values()) {
      if (entry.kind === kind) this.enqueue(entry);
    }
  }

  /**
   * After a restored graphics context: the instances held GPU objects that are gone, so they are
   * dropped and made again when next needed. Images already drawn stay valid.
   */
  contextRestored(): void {
    this.stopPreview();
    this.releaseSlots();
  }

  /**
   * The latest image of one thumbnail as a data URL, or '' before its first draw. A tile that
   * has none yet joins the queue; the listener gets the image when it is drawn.
   */
  urlFor(kind: ThumbKind, id: string): string {
    const key = `${kind}:${id}`;
    let entry = this.entries.get(key);
    if (!entry) {
      entry = { kind, id, url: '', queued: false };
      this.entries.set(key, entry);
    }
    if (entry.url === '') this.enqueue(entry);
    return entry.url;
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
    const slot = this.slotFor(entry.kind, entry.id);
    this.restPose(slot);
    this.attach(slot);
    this.draw();
    const url = this.toDataUrl();
    this.detach(slot);
    if (url === '' || url === entry.url) return true;
    entry.url = url;
    for (const listener of this.listeners[entry.kind === 'object' ? 0 : 1] ?? []) {
      listener(entry.id, url);
    }
    return true;
  }

  /** The instance of one tile, made on first use. */
  private slotFor(kind: ThumbKind, id: string): Slot {
    const key = `${kind}:${id}`;
    const hit = this.slots.get(key);
    if (hit) return hit;
    const object =
      kind === 'object' ? findObject(id as ObjectId).create(this.stage.plainEnv) : null;
    const background =
      kind === 'background'
        ? findBackground(id as BackgroundId).create({
            theme: this.theme,
            fx: this.stage.plainFx,
            gravity: this.stage.plainGravity,
          })
        : null;
    background?.setSize(THUMB_WIDTH, THUMB_HEIGHT, 1);
    background?.setDetail(2);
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

  private releaseSlots(): void {
    for (const slot of this.slots.values()) {
      slot.object?.dispose();
      slot.background?.dispose();
    }
    this.slots.clear();
  }

  private attach(slot: Slot): void {
    if (slot.background) this.scene.add(slot.background.mesh);
    if (slot.object) {
      slot.object.root.scale.setScalar(1);
      slot.object.root.position.set(0, 0, 0);
      this.scene.add(slot.object.root);
    }
  }

  private detach(slot: Slot): void {
    if (slot.object) this.scene.remove(slot.object.root);
    if (slot.background) this.scene.remove(slot.background.mesh);
  }

  /** Draws the attached content into the render target and reads it back. Allocation free. */
  private draw(): void {
    const r = this.viewport.renderer;
    r.setRenderTarget(this.target);
    r.setClearColor(this.theme.bgDark, 1);
    r.clear();
    r.render(this.scene, this.camera);
    r.readRenderTargetPixels(this.target, 0, 0, THUMB_WIDTH, THUMB_HEIGHT, this.bytes);
    r.setRenderTarget(null);
    r.setClearColor(0x000000, 1);
  }

  private toDataUrl(): string {
    if (!this.flatten) {
      const make = (): HTMLCanvasElement => {
        const c = document.createElement('canvas');
        c.width = THUMB_WIDTH;
        c.height = THUMB_HEIGHT;
        return c;
      };
      this.flatten = { source: make(), target: make() };
    }
    const { source, target } = this.flatten;
    source.getContext('2d')?.putImageData(this.image, 0, 0);
    const ctx = target.getContext('2d');
    if (!ctx) return '';
    // Pixels are read bottom row first: flip them.
    ctx.setTransform(1, 0, 0, -1, 0, THUMB_HEIGHT);
    ctx.drawImage(source, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return target.toDataURL('image/png');
  }

  /** Starts the live preview in `canvas`, which must show its pixels upside down (CSS flip). */
  startPreview(kind: ThumbKind, id: string, canvas: HTMLCanvasElement): void {
    this.stopPreview();
    const context = canvas.getContext('2d');
    if (!context || this.viewport.contextLost) return;
    canvas.width = THUMB_WIDTH;
    canvas.height = THUMB_HEIGHT;
    const slot = this.slotFor(kind, id);
    this.restPose(slot);
    this.frame.canSpin = kind === 'object' && findObject(id as ObjectId).spinning;
    this.attach(slot);
    this.previewTime = 0;
    this.preview = { canvas, context, object: slot.object, background: slot.background };
  }

  stopPreview(): void {
    const p = this.preview;
    if (!p) return;
    this.preview = null;
    this.detach(p);
  }

  /**
   * One frame of work, in real time: the live preview if one runs, otherwise at most one queued
   * tile, and only while the panel is open. Returns true when it did something that makes the
   * frame slow, so the quality sampler leaves it out. Allocation free.
   */
  step(dt: number, panelOpen: boolean): boolean {
    const p = this.preview;
    if (!p) return panelOpen && this.drain();
    if (this.viewport.contextLost) return true;
    // Real time is collected until a redraw is due, so the preview runs at its true speed.
    this.previewTime += dt;
    if (this.previewTime < PREVIEW_INTERVAL - 0.002) return true;
    p.object?.update(this.previewTime, this.frame);
    const bf = this.backgroundFrame;
    bf.dt = this.previewTime;
    bf.dtReact = this.previewTime;
    bf.dtReal = this.previewTime;
    p.background?.update(bf, this.input);
    this.previewTime = 0;
    this.draw();
    p.context.putImageData(this.image, 0, 0);
    return true;
  }

  dispose(): void {
    this.stopPreview();
    this.releaseSlots();
    this.target.dispose();
  }
}
