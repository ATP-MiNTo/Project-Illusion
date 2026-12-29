import type { AppStore } from '../store/state.ts';
import {
  effectiveBackgroundSpeed,
  effectiveBackgroundColourSpeed,
  effectiveObjectColourSpeed,
  effectiveObjectSpeed,
} from '../store/state.ts';
import type { ColourSettings } from './colour-fx.ts';
import type { InputSource } from '../input/input-source.ts';
import { wantsSound } from '../sound/sound-controller.ts';
import type { SoundController } from '../sound/sound-controller.ts';
import type { Placement } from './placement.ts';
import type { Stage } from './stage.ts';
import type { Viewport } from './viewport.ts';

/** Largest time step one frame may take, so a stall does not make a jump. */
export const MAX_DT_MS = 100;

/**
 * A frame that took longer than this is not a quality sample. It is a stall (a shader compile, a
 * tab or window pause, a long idle gap, a debugger), not sustained load, and one such frame would
 * otherwise add its whole length to the governor's overload time and drop Auto a step.
 */
export const MAX_SAMPLE_MS = 1000;

/** Key effects run no faster than this multiple of real time, whatever the speed. */
export const REACTION_SPEED_CAP = 2;

/** Ultra blurs the background across a frame only above this speed. */
const BLUR_SPEED = 2;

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
  /** The quality level's cap, as milliseconds per frame (0 for none). */
  private baseInterval = 1000 / 60;
  /** A lower cap held by the wallpaper while a window covers the desktop (0 for none). */
  private slowInterval = 0;
  private interval = 1000 / 60;
  private dirty = true;
  private running = false;
  private readonly colour: ColourSettings = {
    breatheObject: false,
    breatheBackground: false,
    rainbowObject: false,
    rainbowBackground: false,
    speedObject: 0,
    speedBackground: 0,
    soundPulseObject: false,
    soundHueObject: false,
    soundPulseBackground: false,
    soundHueBackground: false,
    sensitivityObject: 1,
    sensitivityBackground: 1,
    listeningObject: false,
    listeningBackground: false,
    level: 0,
    bass: 0,
    treble: 0,
  };

  constructor(
    private readonly store: AppStore,
    private readonly viewport: Viewport,
    private readonly stage: Stage,
    private readonly placement: Placement,
    private readonly input: InputSource,
    private readonly sound: SoundController,
    private readonly hooks: LoopHooks,
  ) {}

  /** 0 for no cap. */
  setFrameCap(fps: number): void {
    this.baseInterval = fps > 0 ? 1000 / fps : 0;
    this.applyCaps();
  }

  /** A second, lower cap on top of the quality level's one (0 lifts it). */
  setSlowCap(fps: number): void {
    const next = fps > 0 ? 1000 / fps : 0;
    if (next === this.slowInterval) return;
    this.slowInterval = next;
    this.applyCaps();
  }

  private applyCaps(): void {
    this.interval = Math.max(this.baseInterval, this.slowInterval);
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
    const c = this.colour;
    c.breatheObject = s.breatheObject;
    c.breatheBackground = s.breatheBackground;
    c.rainbowObject = s.rainbowObject;
    c.rainbowBackground = s.rainbowBackground;
    c.speedObject = effectiveObjectColourSpeed(s);
    c.speedBackground = effectiveBackgroundColourSpeed(s);
    c.soundPulseObject = s.soundPulseObject;
    c.soundHueObject = s.soundHueObject;
    c.soundPulseBackground = s.soundPulseBackground;
    c.soundHueBackground = s.soundHueBackground;
    c.sensitivityObject = s.soundSensitivityObject;
    c.sensitivityBackground = s.soundSensitivityBackground;
    // Sound: smoothed numbers for this frame, one step. A held colour (reduced motion) is not
    // moved by sound either, and a hidden object does not listen, so it never keeps the loop awake.
    this.sound.step(now, dt);
    const heard = this.sound.levels;
    c.listeningObject = heard.fresh && !s.objectColourHeld && !s.hidden;
    c.listeningBackground = heard.fresh && !s.backgroundColourHeld;
    c.level = heard.level;
    c.bass = heard.bass;
    c.treble = heard.treble;
    const fx = this.stage.fx;
    // The colour has its own clock: it moves while the layers are stopped, and the loop must not
    // idle while it does. The star look counts too while it fades, and so does a background
    // slant that is still turning (a Direction change counts at once, so it needs no dirty mark).
    const reversed = s.backgroundDirection === 'reverse';
    const animating =
      objectSpeed > 0 ||
      backgroundSpeed > 0 ||
      fx.animating(c) ||
      this.stage.starSettling ||
      this.stage.sceneSettling ||
      this.stage.backgroundSettling(reversed) ||
      this.viewport.bloomSettling;

    const previewing = this.hooks.stepPreview(dt);
    if (!animating && !this.dirty && !moving) {
      // Nothing updates, so key presses are dropped now rather than played when motion resumes.
      this.input.clearKeys();
      return;
    }
    this.dirty = false;

    if (moving) this.placement.step(dtMs);
    // A slanted background turns to its direction even while its pattern is stopped.
    this.stage.stepBackgroundDirection(dt, reversed);
    fx.step(dt, c);
    this.stage.stepEffects(dt, s.hidden, s.reducedMotion);
    // Ultra glow: the mid band only while sound is fresh and motion is allowed; else the base.
    // The stream also runs for Match pace alone, so the glow asks for a sound effect.
    this.viewport.stepBloom(dt, heard.fresh && wantsSound(s) && !s.reducedMotion ? heard.mid : 0);
    const spin = s.spin === 'cw' ? 1 : -1;
    const turning = objectSpeed > 0 && !s.hidden;
    // Match pace moves the two motion clocks only; colour, aura and key effects keep theirs.
    const pace = this.sound.pace;
    if (turning) this.stage.updateObject(dt * objectSpeed * pace, spin, s, s.floating);
    this.stage.stepAura(dt, spin, turning ? objectSpeed : 0);
    if (backgroundSpeed > 0) {
      // Sound frequency: a beat starts the background's own key reaction in the middle of the
      // screen. The beat detector allows at most two a second.
      if (
        s.soundFrequency &&
        heard.fresh &&
        (this.stage.beat === 'bass' ? heard.beat : heard.trebleBeat)
      ) {
        this.input.pushBeat(0.3 + Math.random() * 0.4, 0.3 + Math.random() * 0.4);
      }
      // The pattern clock follows the speed and the direction. Key effects age at no more than 2x,
      // and the flash gap counts real time.
      // A background without direction labels always runs forward, whatever is saved.
      const sign = reversed && this.stage.backgroundReversesTime ? -1 : 1;
      this.stage.updateBackground(
        dt * backgroundSpeed * pace * sign,
        dt * Math.min(backgroundSpeed, REACTION_SPEED_CAP),
        dt,
        sign,
        s.soundLevel && heard.fresh ? heard.level : 0,
        this.input,
        // Motion blur only while the pattern runs fast, and never with reduced motion.
        backgroundSpeed > BLUR_SPEED && !s.reducedMotion,
      );
    } else {
      this.stage.stopBackgroundBlur();
    }
    // Presses are for this frame only. A background at speed 0 was not updated, so they are
    // dropped.
    this.input.clearKeys();
    this.stage.place(this.placement);
    this.viewport.render(!s.hidden, this.stage.box);
    // Frames held back by the slow cap (a covered wallpaper) say nothing about the load.
    const slowed = this.slowInterval > this.baseInterval;
    if (animating && !previewing && !slowed && elapsed <= MAX_SAMPLE_MS)
      this.hooks.onFrameSample(elapsed, now);
  };
}
