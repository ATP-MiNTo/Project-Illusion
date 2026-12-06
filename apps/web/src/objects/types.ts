import type { Group, WebGLRenderer } from 'three';
import type { ObjectId } from '@pi/schema';
import type { RenderTheme } from '../viewport/theme.ts';
import type { ShadowBaker } from './shadow.ts';

export interface ObjectEnv {
  readonly renderer: WebGLRenderer;
  readonly shadow: ShadowBaker;
  readonly theme: RenderTheme;
}

export interface ObjectFrame {
  /** 1 for clockwise, -1 for counter-clockwise. */
  spin: number;
}

/**
 * One object. Its geometry fits a circle of radius 1 around the origin of `root`. The app moves
 * and scales `root` to place it.
 */
export interface ObjectInstance {
  readonly root: Group;
  /** `dt` is seconds already multiplied by the object's speed. */
  update(dt: number, frame: ObjectFrame): void;
  /** Redraws anything that lives in render targets, after a lost graphics context. */
  rebake(): void;
  dispose(): void;
}

export interface ObjectEntry {
  readonly id: ObjectId;
  readonly label: string;
  /** Spins like a wheel, so the Rotation button applies. */
  readonly spinning: boolean;
  create(env: ObjectEnv): ObjectInstance;
}
