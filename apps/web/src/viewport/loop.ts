import type { AppStore } from '../store/state.ts';
import { effectiveBackgroundSpeed, effectiveObjectSpeed } from '../store/state.ts';
import type { InputSource } from '../input/input-source.ts';
import type { Placement } from './placement.ts';
import type { Stage } from './stage.ts';
import type { Viewport } from './viewport.ts';

/** Largest time step one frame may take, so a stall does not make a jump. */
export const MAX_DT_MS = 100;

/** Key effects run no faster than this multiple of real time, whatever the speed. */
export const REACTION_SPEED_CAP = 2;

export interface LoopHooks {
  /** A rendered frame, with the time since the previous rendered frame. Not sent while idle. */
  onFrameSample(dtMs: number, nowMs: number): void;
  /** Runs the one live thumbnail preview, if any. Returns true while it is running. */
  stepPreview(dtSeconds: number): boolean;
}

/**
 * The one frame loop. Time based, with a clamped delta and a frame cap. Each layer's time advances
 * by the delta times its own speed (the background's also by its direction); a layer at 0 is frozen and takes no input, and key presses
 * that nobody read are dropped. With both speeds at 0 the picture is redrawn only when something
 * visible changed.
 */
export class FrameLoop {
  private raf = 0;
  private lastRaf = 0;
  private lastRender = 0;
  private accumulated = 0;
  private interval = 1000 / 60;
  private dirty = true;
  private running = false;

  constructor(
    private readonly store: AppStore,
    private readonly viewport: Viewport,
    private readonly stage: Stage,
    private readonly placement: Placement,
    private readonly input: InputSource,
    private readonly hooks: LoopHooks,
  ) {}

  /** 0 for no cap. */
  setFrameCap(fps: number): void {
    this.interval = fps > 0 ? 1000 / fps : 0;
    this.accumulated = 0;
  }

  /** Something visible changed: draw once even if both speeds are 0. */
  markDirty(): void {
    this.dirty = true;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastRaf = performance.now();
    this.lastRender = this.lastRaf;
    this.raf = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  /** Called on return to the tab, so the first frame does not carry the time spent away. */
  resetClock(): void {
    this.lastRaf = performance.now();
    this.lastRender = this.lastRaf;
    this.accumulated = 0;
  }

  private readonly tick = (now: number): void => {
    this.raf = requestAnimationFrame(this.tick);
    this.accumulated += now - this.lastRaf;
    this.lastRaf = now;
    if (this.interval > 0) {
      if (this.accumulated < this.interval - 1) return;
      this.accumulated = Math.max(0, this.accumulated - this.interval);
      if (this.accumulated > this.interval) this.accumulated = 0;
    } else {
      this.accumulated = 0;
    }

    const elapsed = now - this.lastRender;
    this.lastRender = now;
    const dtMs = Math.min(elapsed, MAX_DT_MS);
    const dt = dtMs / 1000;

    const s = this.store.get();
    const objectSpeed = effectiveObjectSpeed(s);
    const backgroundSpeed = effectiveBackgroundSpeed(s);
    const moving = this.placement.moving;
    const animating = objectSpeed > 0 || backgroundSpeed > 0;

    const previewing = this.hooks.stepPreview(dt);
    if (!animating && !this.dirty && !moving) {
      // Nothing updates, so key presses are dropped now rather than played when motion resumes.
      this.input.clearKeys();
      return;
    }
    this.dirty = false;

    if (moving) this.placement.step(dtMs);
    if (objectSpeed > 0 && !s.hidden) {
      this.stage.updateObject(dt * objectSpeed, s.spin === 'cw' ? 1 : -1);
    }
    if (backgroundSpeed > 0) {
      // The pattern clock follows the speed and the direction. Key effects age at no more than 2x,
      // and the flash gap counts real time.
      this.stage.updateBackground(
        dt * backgroundSpeed * (s.backgroundDirection === 'forward' ? 1 : -1),
        dt * Math.min(backgroundSpeed, REACTION_SPEED_CAP),
        dt,
        s.backgroundDirection === 'forward' ? 1 : -1,
        this.input,
      );
    }
    // Presses are for this frame only. A background at speed 0 was not updated, so they are
    // dropped.
    this.input.clearKeys();
    this.stage.place(this.placement);
    this.viewport.render(!s.hidden);
    if (animating && !previewing) this.hooks.onFrameSample(elapsed, now);
  };
}
