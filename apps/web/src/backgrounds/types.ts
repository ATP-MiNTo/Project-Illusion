import type { Mesh } from 'three';
import type { BackgroundId } from '@pi/schema';
import type { InputSource } from '../input/input-source.ts';
import type { RenderTheme } from '../viewport/theme.ts';

export interface BackgroundEnv {
  readonly theme: RenderTheme;
}

/** A full-screen illusion. Reads `InputSource`, never DOM events. */
export interface BackgroundInstance {
  readonly mesh: Mesh;
  /** `dt` is seconds already multiplied by the background's speed. */
  update(dt: number, input: InputSource): void;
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
  create(env: BackgroundEnv): BackgroundInstance;
}
