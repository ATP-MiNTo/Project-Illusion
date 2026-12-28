import type { Mesh, WebGLRenderer, WebGLRenderTarget } from 'three';
import type { BackgroundId } from '@pi/schema';
import type { InputSource } from '../input/input-source.ts';
import type { ColourFx } from '../viewport/colour-fx.ts';
import type { GravityField } from '../viewport/gravity.ts';
import type { ObjectFeed } from '../viewport/object-feed.ts';
import type { ReflectionField } from '../viewport/reflection.ts';
import type { RenderTheme } from '../viewport/theme.ts';

export interface BackgroundEnv {
  readonly theme: RenderTheme;
  /** The colour animation. Thumbnails pass one that never moves. */
  readonly fx: ColourFx;
  /** The Gravity uniforms of the object. Thumbnails pass a field that stays off. */
  readonly gravity: GravityField;
  /** Where the object is, for the scenes that answer to it. Thumbnails pass one that stays put. */
  readonly object: ObjectFeed;
  /** The object's mirror image, for the black hole. Thumbnails pass one that stays off. */
  readonly reflection: ReflectionField;
}

/**
 * The three clocks of one background frame. One object is reused, so a frame allocates nothing.
 * Time and speed are separate: the pattern follows the speed, the key effects are capped.
 */
export interface BackgroundFrame {
  /** Seconds times the background's speed, negative when the direction is reversed. */
  dt: number;
  /** Seconds times the speed, capped at 2x and never negative. Ages key effects. */
  dtReact: number;
  /** Real seconds. The flash gap is measured with this. */
  dtReal: number;
  /** 1 forward, -1 reversed. Phase-driven key effects (speed burst, spin kick) follow it. */
  sign: number;
  /** Smoothed loudness, 0 to 1. Always 0 while Sound level is off. */
  sound: number;
  /** True while the speed is high enough for motion blur and reduced motion is off. */
  blur: boolean;
}

/** A full-screen illusion. Reads `InputSource`, never DOM events. */
export interface BackgroundInstance {
  /** The one quad of a plain background, in the background scene. Null when it draws itself. */
  readonly mesh: Mesh | null;
  /**
   * A background that draws itself: called in place of the background scene, it draws the whole
   * picture into `target` (null is the canvas) and leaves that target bound.
   */
  draw?(renderer: WebGLRenderer, target: WebGLRenderTarget | null): void;
  /** Self drawn backgrounds only: seconds inside the loop. */
  readonly clock?: number;
  /** Self drawn backgrounds only: the full version (true) or the light one. */
  setFull?(full: boolean): void;
  /** Self drawn backgrounds only: which of High, Very high and Ultra. */
  setGrade?(grade: 'high' | 'max' | 'ultra'): void;
  /** Self drawn backgrounds only: frees the drawing targets; the next draw makes them again. */
  release?(): void;
  /** Self drawn backgrounds only: compiles the shader programs before the first draw. */
  compile?(renderer: WebGLRenderer): void;
  /** Advances the pattern by `frame.dt` and the key effects by `frame.dtReact`. */
  update(frame: Readonly<BackgroundFrame>, input: InputSource): void;
  /** Sets the time inside the loop, for thumbnails. */
  setTime(seconds: number): void;
  /** Size in CSS pixels and the ratio of drawing pixels to CSS pixels. */
  setSize(cssWidth: number, cssHeight: number, pixelRatio: number): void;
  /** Thumbnails only, after `setSize`: widens the edge smoothing for a small pixel ratio. */
  setThumbnail(): void;
  setDetail(detail: number): void;
  /** Ultra: samples per pixel (1 or 4), motion blur on or off, and the output dither. */
  setQuality(samples: number, motionBlur: boolean, dither: boolean): void;
  /** Stops any motion blur, for frames drawn while the pattern is not advancing. */
  clearBlur(): void;
  /**
   * Eases the slant of the lines towards Rising (false) or Falling (true) by `dt` seconds. Only
   * the backgrounds with `directionMode: 'slant'` use it. The first step snaps to the target.
   */
  stepSlant(dt: number, falling: boolean): void;
  /** Whether the slant has not reached `falling` yet, so the loop must keep drawing. */
  slantSettling(falling: boolean): boolean;
  /** Seconds of one seamless loop at 1x. */
  readonly period: number;
  dispose(): void;
}

/** Which sound peak starts a background's key reaction: a bass beat, or a treble peak. */
export type SoundBeat = 'bass' | 'treble';

export interface BackgroundEntry {
  readonly id: BackgroundId;
  readonly label: string;
  /** The sound peak that fires this background's key reaction when Sound frequency is on. */
  readonly beat: SoundBeat;
  /** What the direction button says for each saved direction. Absent: no direction. */
  readonly direction?: { readonly forward: string; readonly reverse: string };
  /**
   * What the reverse direction does: `time` runs the pattern clock backwards (the default),
   * `slant` eases the slant of the lines between its two directions and keeps the clock running
   * forward.
   */
  readonly directionMode?: 'time' | 'slant';
  create(env: BackgroundEnv): BackgroundInstance;
  /** Makes the Enchant version, which draws itself. Absent: Enchant does nothing here. */
  readonly enchanted?: (env: BackgroundEnv) => BackgroundInstance;
}
