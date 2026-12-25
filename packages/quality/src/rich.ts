import { LEVELS } from './levels.ts';
import type { Level, RichMode } from './levels.ts';

/** The frame cap while an enchanted background or a finish is in use, and the one Max and Ultra can ask for. */
export const RICH_CAP = 30;
export const RICH_CAP_HIGH_RATE = 60;
export type RichFps = 30 | 60;

/** How Enchant and the finishes are drawn at a level. */
export function richMode(level: Level): RichMode {
  return LEVELS[level].rich;
}

/**
 * Whether Enchant or a finish is in use: the background is drawn enchanted, or a finish is chosen
 * and the object shows.
 */
export function richActive(enchanted: boolean, finish: boolean, hidden: boolean): boolean {
  return enchanted || (finish && !hidden);
}

/**
 * The frame cap of a level, 0 for none. Enchant or a finish is held at 30, or at `fps` on the
 * levels that draw the full version (Max and Ultra). Levels that draw plain keep
 * their own cap.
 */
export function frameCapFor(level: Level, rich: boolean, fps: RichFps = RICH_CAP): number {
  const mode = richMode(level);
  if (!rich || mode === 'classic') return LEVELS[level].frameCap;
  return mode === 'full' ? fps : RICH_CAP;
}
