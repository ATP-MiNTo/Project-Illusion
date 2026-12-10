import type { Mesh } from 'three';
import type { BackgroundId } from '@pi/schema';
import type { InputSource } from '../input/input-source.ts';
import type { ColourFx } from '../viewport/colour-fx.ts';
import type { GravityField } from '../viewport/gravity.ts';
import type { RenderTheme } from '../viewport/theme.ts';

export interface BackgroundEnv {
  readonly theme: RenderTheme;
  /** The colour animation. Thumbnails pass one that never moves. */
  readonly fx: ColourFx;
  /** The Gravity uniforms of the object. Thumbnails pass a field that stays off. */
  readonly gravity: GravityField;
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
}

/** A full-screen illusion. Reads `InputSource`, never DOM events. */
export interface BackgroundInstance {
  readonly mesh: Mesh;
  /** Advances the pattern by `frame.dt` and the key effects by `frame.dtReact`. */
  update(frame: Readonly<BackgroundFrame>, input: InputSource): void;
  /** Sets the time inside the loop, for thumbnails. */
  setTime(seconds: number): void;
  /** Size in CSS pixels and the ratio of drawing pixels to CSS pixels. */
  setSize(cssWidth: number, cssHeight: number, pixelRatio: number): void;
  setDetail(detail: number): void;
  /** Seconds of one seamless loop at 1x. */
  readonly period: number;
  dispose(): void;
}

export interface BackgroundEntry {
  readonly id: BackgroundId;
  readonly label: string;
  /** What the direction button says for each saved direction. Absent: no direction. */
  readonly direction?: { readonly forward: string; readonly reverse: string };
  create(env: BackgroundEnv): BackgroundInstance;
}
