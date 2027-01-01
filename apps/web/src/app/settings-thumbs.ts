import { deriveTheme } from '@pi/colour';
import type { Look, ModelId } from '@pi/schema';
import type { AppStore } from '../store/state.ts';
import { ColourFx } from '../viewport/colour-fx.ts';
import { Stage } from '../viewport/stage.ts';
import { RenderTheme } from '../viewport/theme.ts';
import { Thumbnails } from '../viewport/thumbnails.ts';
import type { ThumbKind } from '../viewport/thumbnails.ts';
import { Viewport } from '../viewport/viewport.ts';
import type { ThumbSource } from './pickers.ts';

/** What the Presets page asks of whatever draws its look tiles. */
export interface LookThumbSource {
  /** The tile's canvas (pixels bottom row first: the page flips it with CSS). */
  lookCanvas(id: string): HTMLCanvasElement;
  /** The tile shows `look`: drawn now if it shows something else (or nothing) yet. */
  requestLook(id: string, look: Look): void;
  /** The look is gone: forget its tile. */
  forgetLook(id: string): void;
}

interface Runtime {
  readonly viewport: Viewport;
  readonly stage: Stage;
  readonly thumbs: Thumbnails;
  readonly unsubscribe: () => void;
}

/**
 * The settings window has no scene, so its picker tiles are drawn by a renderer made only when a
 * tile is first asked for, and given back (`release`) when the document is hidden. The tiles' own
 * canvases stay, so the images already drawn stay on screen. A small frame loop runs only while
 * a tile waits or a live preview shows, and stops by itself.
 */
export class LazyThumbs implements ThumbSource, LookThumbSource {
  private readonly canvases = new Map<string, HTMLCanvasElement>();
  private runtime: Runtime | null = null;
  private failed = false;
  private raf = 0;
  private last = 0;

  constructor(
    private readonly store: AppStore,
    /** Where the renderer's canvas lives; never shown. */
    private readonly host: HTMLElement,
  ) {}

  canvasFor(kind: ThumbKind, id: string): HTMLCanvasElement {
    const key = `${kind}:${id}`;
    let canvas = this.canvases.get(key);
    if (!canvas) {
      canvas = document.createElement('canvas');
      this.canvases.set(key, canvas);
    }
    return canvas;
  }

  lookCanvas(id: string): HTMLCanvasElement {
    return this.canvasFor('look', id);
  }

  requestLook(id: string, look: Look): void {
    this.ensure()?.thumbs.requestLook(id, look);
    this.kick();
  }

  forgetLook(id: string): void {
    this.runtime?.thumbs.forgetLook(id);
    this.canvases.delete(`look:${id}`);
  }

  request(kind: ThumbKind, id: string): void {
    if (kind === 'look') return;
    this.ensure()?.thumbs.request(kind, id);
    this.kick();
  }

  startPreview(kind: ThumbKind, id: string, canvas: HTMLCanvasElement): void {
    if (kind === 'look') return;
    this.ensure()?.thumbs.startPreview(kind, id, canvas);
    this.kick();
  }

  startLookPreview(look: Look, canvas: HTMLCanvasElement): void {
    this.ensure()?.thumbs.startLookPreview(look, canvas);
    this.kick();
  }

  stopPreview(): void {
    this.runtime?.thumbs.stopPreview();
  }

  /** A colour changed: the tiles of that kind are drawn again. Nothing when no renderer exists. */
  invalidate(kind: ThumbKind): void {
    if (!this.runtime || kind === 'look') return;
    this.runtime.thumbs.invalidate(kind);
    this.kick();
  }

  /** Models of yours changed. Nothing when no renderer exists. */
  modelsChanged(ids: readonly ModelId[] | null): void {
    this.runtime?.thumbs.modelsChanged(ids);
    this.kick();
  }

  /**
   * Every requested tile is drawn again, once (one per frame), the old image staying until then:
   * the window was shown or focused and the browser may have dropped the canvases' pixels. A
   * renderer that failed to start is tried again by the next request.
   */
  redrawAll(): void {
    this.failed = false;
    this.runtime?.thumbs.redrawAll();
    this.kick();
  }

  /** Gives the renderer back (the document is hidden). The next request makes a new one. */
  release(): void {
    this.failed = false;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    const rt = this.runtime;
    this.runtime = null;
    if (!rt) return;
    rt.unsubscribe();
    rt.thumbs.dispose();
    rt.stage.dispose();
    rt.viewport.dispose();
  }

  private ensure(): Runtime | null {
    if (this.runtime) return this.runtime;
    if (this.failed) return null;
    const theme = new RenderTheme();
    const applyTheme = (): void => {
      const s = this.store.get();
      theme.set(
        deriveTheme(
          { hue: s.objectHue, strength: s.objectStrength },
          { hue: s.backgroundHue, strength: s.backgroundStrength },
        ),
      );
    };
    applyTheme();
    let viewport: Viewport;
    try {
      viewport = new Viewport(this.host, {
        onResize: () => undefined,
        onContextLost: () => {
          this.runtime?.thumbs.stopPreview();
        },
        onContextRestored: () => {
          this.runtime?.thumbs.contextRestored();
          this.kick();
        },
      });
    } catch {
      // No WebGL: the tiles stay empty.
      this.failed = true;
      return null;
    }
    const fx = new ColourFx();
    fx.reset(this.store.get());
    const stage = new Stage(viewport, theme, fx);
    const thumbs = new Thumbnails(
      viewport,
      stage,
      theme,
      (kind, id) => this.canvasFor(kind, id),
      () => {
        this.kick();
      },
    );
    const unsubscribe = this.store.subscribe(
      (s) =>
        `${String(s.objectHue)}|${String(s.objectStrength)}|${String(s.backgroundHue)}|${String(s.backgroundStrength)}`,
      applyTheme,
    );
    this.runtime = { viewport, stage, thumbs, unsubscribe };
    return this.runtime;
  }

  private kick(): void {
    if (this.raf !== 0 || !this.runtime) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  private readonly tick = (now: number): void => {
    this.raf = 0;
    const rt = this.runtime;
    if (!rt) return;
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    rt.thumbs.step(dt, true);
    if (rt.thumbs.previewing || rt.thumbs.pending) this.raf = requestAnimationFrame(this.tick);
  };
}
