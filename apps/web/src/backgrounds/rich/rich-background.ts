import { Color, Vector2, Vector4 } from 'three';
import type { WebGLRenderer, WebGLRenderTarget } from 'three';
import type { InputSource } from '../../input/input-source.ts';
import { SOUND_SPEED_GAIN } from '../base.ts';
import { MAX_INSTANCES, ReactionStack } from '../reactions.ts';
import type { BackgroundEnv, BackgroundFrame, BackgroundInstance } from '../types.ts';
import { ScenePalette } from './palette.ts';
import { ScenePost, sceneComposite } from './post.ts';
import type { RichOptions, RichScene, SceneDetail, SceneFrame } from './scene.ts';

/** The light version draws its scene at this share of the output size. */
const LIGHT_SCALE = 0.7;
const FULL_SAMPLES = 4;
/** How fast the loudness the scene uses follows the smoothed level, per second. */
const SOUND_EASE = 2;
/** Real seconds between two key effects, so nothing pulses more than 3 times a second. */
const REACTION_GAP = 0.34;

/**
 * An enchanted scene as a background: it draws itself (its 3D scene into its own HDR target, its own
 * glow, then one composite onto the canvas or a tile). The light version draws at 70% of the output
 * size without multisampling, the full one at full size with 4x MSAA. Key effects, sound, pointer
 * and clock work as in the shader backgrounds. A frame allocates nothing.
 */
export class RichBackground implements BackgroundInstance {
  readonly mesh = null;
  readonly period: number;
  private readonly palette: ScenePalette;
  private readonly post: ScenePost;
  /** Made on the first compile or draw, so it is built once, at the detail then wanted. */
  private scene: RichScene | null = null;
  private readonly reactions: ReactionStack;
  private readonly frame: SceneFrame = {
    time: 0,
    px: 0,
    py: 0,
    presence: 0,
    cursorX: 0,
    cursorY: 0,
    cursor: false,
    clock: 0,
    sound: 0,
    ages: new Float32Array(MAX_INSTANCES),
    count: 0,
    u: 0.5,
    v: 0.5,
    size: 0.3,
    tall: 0.3,
    strength: 1,
  };
  private readonly outSize = new Vector2();
  private readonly clearColour = new Color();
  private cssWidth = 1;
  private cssHeight = 1;
  private sceneWidth = 0;
  private sceneHeight = 0;
  private detail: SceneDetail = 'light';
  private grade: 'high' | 'max' | 'ultra' = 'high';
  /** All zero: no mask. A new Vector4 has 1 in `w`, which would switch it on. */
  private readonly glowMask = { value: new Vector4(0, 0, 0, 0) };

  constructor(
    private readonly env: BackgroundEnv,
    private readonly options: RichOptions,
  ) {
    this.period = options.period;
    this.palette = new ScenePalette(env.theme, env.fx, 'background');
    this.post = new ScenePost(sceneComposite(env.gravity, this.glowMask), options.depth);
    this.reactions = new ReactionStack({ life: options.life, gap: REACTION_GAP });
    this.frame.time = options.still;
  }

  /** Seconds inside the loop, for what reflects this scene. */
  get clock(): number {
    return this.frame.time;
  }

  private built(): RichScene {
    if (!this.scene) {
      this.scene = this.options.create(this.palette.uniforms, this.detail, this.env);
      this.scene.setGrade?.(this.grade);
    }
    return this.scene;
  }

  setGrade(grade: 'high' | 'max' | 'ultra'): void {
    this.grade = grade;
    this.scene?.setGrade?.(grade);
  }

  private rebuild(detail: SceneDetail): void {
    if (detail === this.detail) return;
    this.detail = detail;
    this.scene?.setDetail(detail);
    this.post.release();
    this.sceneWidth = 0;
  }

  setFull(full: boolean): void {
    this.rebuild(full ? 'full' : 'light');
  }

  setSize(cssWidth: number, cssHeight: number): void {
    this.cssWidth = Math.max(1, cssWidth);
    this.cssHeight = Math.max(1, cssHeight);
    this.reactions.setSize(cssWidth, cssHeight);
  }

  setThumbnail(): void {
    this.rebuild('tile');
  }

  setDetail(): void {
    // The detail follows `setFull` and `setThumbnail`.
  }

  setQuality(): void {
    // Samples follow the version; there is no motion blur, and the dither is always on.
  }

  clearBlur(): void {
    // No motion blur.
  }

  stepSlant(): void {
    // No slant.
  }

  slantSettling(): boolean {
    return false;
  }

  setTime(seconds: number): void {
    this.frame.time = ((seconds % this.period) + this.period) % this.period;
  }

  update(frame: Readonly<BackgroundFrame>, input: InputSource): void {
    const f = this.frame;
    f.sound += (frame.sound - f.sound) * (1 - Math.exp(-frame.dtReal * SOUND_EASE));
    const boost = this.options.sound === 'time' ? 1 + SOUND_SPEED_GAIN * f.sound : 1;
    this.setTime(f.time + frame.dt * boost);
    const dt = frame.dtReact;
    const follow = 1 - Math.exp(-dt * 4);
    f.px += (input.x * 2 - 1 - f.px) * follow;
    f.py += (1 - input.y * 2 - f.py) * follow;
    f.presence += ((input.present ? 1 : 0) - f.presence) * follow;
    f.cursorX = input.x * 2 - 1;
    f.cursorY = 1 - input.y * 2;
    f.cursor = input.present;
    f.clock += Math.max(0, dt);
    this.reactions.update(frame, f.time, input);
  }

  compile(renderer: WebGLRenderer): void {
    const scene = this.built();
    renderer.compile(scene.scene, scene.camera);
    this.post.compile(renderer);
  }

  draw(renderer: WebGLRenderer, target: WebGLRenderTarget | null): void {
    const out = this.outSize;
    if (target) out.set(target.width, target.height);
    else renderer.getDrawingBufferSize(out);
    const light = this.detail === 'light';
    const scale = light ? LIGHT_SCALE : 1;
    const width = Math.max(1, Math.round(out.x * scale));
    const height = Math.max(1, Math.round(out.y * scale));
    const samples =
      this.detail === 'full' && this.options.samples !== false
        ? Math.min(FULL_SAMPLES, renderer.capabilities.maxSamples)
        : 0;
    const to = this.post.target(renderer, width, height, samples);
    const scene = this.built();
    if (width !== this.sceneWidth || height !== this.sceneHeight) {
      this.sceneWidth = width;
      this.sceneHeight = height;
      scene.resize(width, height);
    }
    this.palette.sync();
    this.feed();
    scene.update(this.frame);
    scene.mask?.(this.glowMask.value);

    const alpha = renderer.getClearAlpha();
    renderer.getClearColor(this.clearColour);
    renderer.setClearColor(0x000000, 1);
    renderer.setRenderTarget(to);
    renderer.clear();
    renderer.render(scene.scene, scene.camera);
    const bloom = scene.bloom ?? this.options.bloom;
    this.post.finish(renderer, target, out.x, out.y, bloom, this.options.exposure);
    renderer.setClearColor(this.clearColour, alpha);
  }

  /** The object's place and the running key effects, into the frame. */
  private feed(): void {
    const f = this.frame;
    const object = this.env.object;
    f.u = 0.5 + object.x / this.cssWidth;
    f.v = 0.5 + object.y / this.cssHeight;
    f.size = object.radius / Math.min(this.cssWidth, this.cssHeight);
    f.tall = object.radius / this.cssHeight;
    f.strength = object.strength;
    let count = 0;
    for (let i = 0; i < MAX_INSTANCES; i += 1) {
      const age = this.reactions.slots[i]?.z ?? -1;
      if (age < 0) continue;
      f.ages[count] = age;
      count += 1;
    }
    f.count = count;
  }

  release(): void {
    this.post.release();
  }

  dispose(): void {
    this.scene?.dispose();
    this.post.dispose();
  }
}
