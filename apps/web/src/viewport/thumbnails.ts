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

interface Preview {
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
  readonly object: ObjectInstance | null;
  readonly background: BackgroundInstance | null;
}

/**
 * Thumbnails through the one renderer. Each is drawn once into a small render target, read into
 * a cached image, and rebuilt after a colour change. One live preview at most, redrawn at 30 per
 * second at most, which reuses one pixel buffer, so a preview frame allocates nothing.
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
  };
  private readonly cache = new Map<string, string>();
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

  /**
   * Forgets cached images, after a lost graphics context (all of them) or after a colour change
   * (only the kind whose colour changed: object thumbnails use the object colour, backgrounds the
   * background colour).
   */
  clear(kind?: ThumbKind): void {
    if (kind === undefined) {
      this.cache.clear();
      return;
    }
    const prefix = `${kind}:`;
    for (const key of this.cache.keys()) {
      if (key.startsWith(prefix)) this.cache.delete(key);
    }
  }

  /** The cached image of one thumbnail as a data URL. Draws it first when needed. */
  urlFor(kind: ThumbKind, id: string): string {
    const key = `${kind}:${id}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const url = this.bake(kind, id);
    this.cache.set(key, url);
    return url;
  }

  private bake(kind: ThumbKind, id: string): string {
    if (this.viewport.contextLost) return '';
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
    background?.setTime(background.period * 0.17);
    this.attach(object, background);
    this.draw();
    const url = this.toDataUrl();
    this.detach(object, background);
    object?.dispose();
    background?.dispose();
    return url;
  }

  private attach(object: ObjectInstance | null, background: BackgroundInstance | null): void {
    if (background) this.scene.add(background.mesh);
    if (object) {
      object.root.scale.setScalar(1);
      object.root.position.set(0, 0, 0);
      this.scene.add(object.root);
    }
  }

  private detach(object: ObjectInstance | null, background: BackgroundInstance | null): void {
    if (object) this.scene.remove(object.root);
    if (background) this.scene.remove(background.mesh);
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
    background?.setTime(background.period * 0.17);
    this.frame.canSpin = kind === 'object' && findObject(id as ObjectId).spinning;
    this.attach(object, background);
    this.previewTime = 0;
    this.preview = { canvas, context, object, background };
  }

  stopPreview(): void {
    const p = this.preview;
    if (!p) return;
    this.preview = null;
    this.detach(p.object, p.background);
    p.object?.dispose();
    p.background?.dispose();
  }

  /** One preview frame, in real time. Returns true while a preview runs. Allocation free. */
  step(dt: number): boolean {
    const p = this.preview;
    if (!p) return false;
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
    this.target.dispose();
  }
}
