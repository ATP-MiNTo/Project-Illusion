import {
  LinearSRGBColorSpace,
  ColorManagement,
  OrthographicCamera,
  Scene,
  WebGLRenderer,
} from 'three';
import { LEVELS } from '@pi/quality';
import type { LevelParams } from '@pi/quality';
import type { BackgroundInstance } from '../backgrounds/types.ts';
import { ObjectLayer } from './object-layer.ts';
import type { PixelBox } from './object-layer.ts';

// Colours are given as the sRGB values to show, with no conversion in the pipeline.
ColorManagement.enabled = false;

export interface ViewportEvents {
  onResize(): void;
  onContextLost(): void;
  onContextRestored(): void;
}

/** The one renderer, the two scenes and the canvas. */
export class Viewport {
  readonly renderer: WebGLRenderer;
  readonly canvas: HTMLCanvasElement;
  readonly backgroundScene = new Scene();
  readonly backgroundCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly objectScene = new Scene();
  readonly objectCamera = new OrthographicCamera(-1, 1, 1, -1, -2000, 2000);
  /** Size in CSS pixels. */
  width = 1;
  height = 1;
  /** Device pixel ratio used for drawing, including the render scale. */
  pixelRatio = 1;
  contextLost = false;
  /** A background that draws itself, in place of the background scene. The stage sets it. */
  drawer: Pick<BackgroundInstance, 'draw'> | null = null;

  /** Drawn over the object, on its own: the dust finish. The stage sets it. */
  overlay: { draw(renderer: WebGLRenderer): void } | null = null;
  /** A finish that shades the object is on: it wants the object layer, with its glow. */
  private finish = false;

  /** Size of the drawing buffer in pixels (the canvas size times the pixel ratio). */
  drawWidth = 1;
  drawHeight = 1;

  private levelParams: LevelParams = LEVELS.high;
  /** The multisampled object path (Max and Ultra): set only while the level asks for it. */
  private layer: ObjectLayer | null = null;
  /** The canvas has yet to take the new size and colour space: done in the next `render`. */
  private bufferDue = false;

  constructor(
    private readonly container: HTMLElement,
    private readonly events: ViewportEvents,
    /**
     * Ask for the high performance graphics card. Only Ultra does, chosen from the saved level at
     * start: the context is made once, so a switch to Ultra later keeps the card it has.
     */
    highPerformance = false,
  ) {
    this.renderer = new WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: highPerformance ? 'high-performance' : 'default',
    });
    this.renderer.outputColorSpace = LinearSRGBColorSpace;
    this.renderer.autoClear = false;
    this.renderer.setClearColor(0x000000, 1);
    this.canvas = this.renderer.domElement;
    this.canvas.className = 'stage';
    this.canvas.setAttribute('aria-hidden', 'true');
    container.append(this.canvas);

    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
      this.events.onContextLost();
    });
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      // A new context starts in sRGB, so the wide colour is asked for again.
      this.applySize();
      this.applyBuffer();
      this.events.onContextRestored();
    });
    window.addEventListener('resize', this.onWindowResize);
    this.applySize();
    this.applyBuffer();
  }

  private readonly onWindowResize = (): void => {
    this.applySize();
    this.events.onResize();
  };

  /** Applies frame cap independent settings: pixel ratio and render scale. */
  setLevel(params: LevelParams): void {
    this.levelParams = params;
    this.applyLayer();
    this.applySize();
  }

  /** The object's finish shader is on or off. */
  setFinishLayer(on: boolean): void {
    if (on === this.finish) return;
    this.finish = on;
    this.applyLayer();
    this.layer?.resize(this.drawWidth, this.drawHeight);
  }

  /**
   * Makes, keeps or frees the object layer for the level and the finish. A finish draws through it
   * at High too, with at least 4 samples and the glow.
   */
  private applyLayer(): void {
    const params = this.levelParams;
    const samples = this.finish ? Math.max(params.objectSamples, 4) : params.objectSamples;
    if (samples > 0) {
      // The sample count is fixed in a layer, so Max (4) and Ultra (8) swap it for a new one. A
      // card that offers fewer samples gives both the same count, and then it is kept.
      if (this.layer && this.layer.samples !== ObjectLayer.samplesFor(this.renderer, samples)) {
        this.layer.dispose();
        this.layer = null;
      }
      this.layer ??= new ObjectLayer(
        this.renderer,
        samples,
        this.drawWidth,
        this.drawHeight,
        params.bloom,
      );
      this.layer.setDither(params.dither || this.finish);
      this.layer.setBloom(params.bloom || this.finish);
      this.layer.setFinishGlow(this.finish);
    } else if (this.layer) {
      this.layer.dispose();
      this.layer = null;
    }
  }

  /**
   * Ultra asks for the Display P3 drawing buffer where the screen is wide gamut and the browser
   * lets the page choose. Colours are written as they are, so black, white and greys stay the same
   * and saturated hues get more vivid. Anywhere else (or outside Ultra) it stays sRGB.
   */
  private applyGamut(): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext & {
      drawingBufferColorSpace?: string;
    };
    const wide =
      this.levelParams.wideGamut &&
      'drawingBufferColorSpace' in gl &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(color-gamut: p3)').matches;
    const want = wide ? 'display-p3' : 'srgb';
    if (!('drawingBufferColorSpace' in gl)) return;
    if (gl.drawingBufferColorSpace !== want) {
      try {
        gl.drawingBufferColorSpace = want;
      } catch {
        // Not allowed here: stay as it is.
      }
    }
  }

  /** Ultra (the only level with the glow): moves the glow strength towards the base plus the mid band (0 when there is no sound). */
  stepBloom(dt: number, mid: number): void {
    if (!this.layer) return;
    this.layer.setMid(mid);
    this.layer.step(dt);
  }

  /** True while the glow strength is still easing, so the loop keeps drawing. */
  get bloomSettling(): boolean {
    return this.layer?.settling ?? false;
  }

  /**
   * Works out the sizes at once, for placement and the targets. The canvas itself changes later in
   * `applyBuffer`: changing it clears it, so a frame must be drawn in the same task.
   */
  private applySize(): void {
    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    const dpr = window.devicePixelRatio || 1;
    const cap = this.levelParams.pixelRatioCap;
    const ratio = (cap === 0 ? dpr : Math.min(dpr, cap)) * this.levelParams.renderScale;
    this.width = w;
    this.height = h;
    this.pixelRatio = ratio;
    const cam = this.objectCamera;
    cam.left = -w / 2;
    cam.right = w / 2;
    cam.top = h / 2;
    cam.bottom = -h / 2;
    cam.updateProjectionMatrix();
    // The same rounding as three uses for the canvas.
    this.drawWidth = Math.floor(w * ratio);
    this.drawHeight = Math.floor(h * ratio);
    this.layer?.resize(this.drawWidth, this.drawHeight);
    this.bufferDue = true;
  }

  /** Gives the canvas its colour space, size and viewport. This clears it. The style is untouched. */
  private applyBuffer(): void {
    this.bufferDue = false;
    this.applyGamut();
    this.renderer.setDrawingBufferSize(this.width, this.height, this.pixelRatio);
  }

  /**
   * Draws the background, then the object (when `drawObject`). `box` is where the object is, in
   * drawing pixels: Ultra draws only that part. Allocation free.
   */
  render(drawObject: boolean, box: PixelBox): void {
    if (this.contextLost) return;
    if (this.bufferDue) this.applyBuffer();
    const r = this.renderer;
    r.setRenderTarget(null);
    r.clear();
    if (this.drawer?.draw) this.drawer.draw(r, null);
    else r.render(this.backgroundScene, this.backgroundCamera);
    if (drawObject) {
      if (this.layer) {
        this.layer.render(this.objectScene, this.objectCamera, box);
      } else {
        r.clearDepth();
        r.render(this.objectScene, this.objectCamera);
      }
      this.overlay?.draw(r);
    }
  }

  dispose(): void {
    window.removeEventListener('resize', this.onWindowResize);
    this.layer?.dispose();
    this.renderer.dispose();
    // Gives the graphics context back now.
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}
