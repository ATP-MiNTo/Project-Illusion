import {
  LinearSRGBColorSpace,
  ColorManagement,
  OrthographicCamera,
  Scene,
  WebGLRenderer,
} from 'three';
import type { LevelParams } from '@pi/quality';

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

  private levelParams: LevelParams = { frameCap: 60, pixelRatioCap: 2, renderScale: 1, detail: 2 };

  constructor(
    private readonly container: HTMLElement,
    private readonly events: ViewportEvents,
  ) {
    this.renderer = new WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'default',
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
      this.applySize();
      this.events.onContextRestored();
    });
    window.addEventListener('resize', () => {
      this.applySize();
      this.events.onResize();
    });
    this.applySize();
  }

  /** Applies frame cap independent settings: pixel ratio and render scale. */
  setLevel(params: LevelParams): void {
    this.levelParams = params;
    this.applySize();
  }

  private applySize(): void {
    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    const dpr = window.devicePixelRatio || 1;
    const cap = this.levelParams.pixelRatioCap;
    const ratio = (cap === 0 ? dpr : Math.min(dpr, cap)) * this.levelParams.renderScale;
    this.width = w;
    this.height = h;
    this.pixelRatio = ratio;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    const cam = this.objectCamera;
    cam.left = -w / 2;
    cam.right = w / 2;
    cam.top = h / 2;
    cam.bottom = -h / 2;
    cam.updateProjectionMatrix();
  }

  /** Draws the background, then the object (when `drawObject`). Allocation free. */
  render(drawObject: boolean): void {
    if (this.contextLost) return;
    const r = this.renderer;
    r.setRenderTarget(null);
    r.clear();
    r.render(this.backgroundScene, this.backgroundCamera);
    if (drawObject) {
      r.clearDepth();
      r.render(this.objectScene, this.objectCamera);
    }
  }

  dispose(): void {
    this.renderer.dispose();
    this.canvas.remove();
  }
}
