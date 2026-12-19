import { LOOK_ID_PATTERN } from '@pi/schema';
import type { Level } from '@pi/quality';

/**
 * What the wallpaper's address says about which screen the window is for (read once, in
 * `main.ts`). The app builds these addresses itself; every value is checked here anyway, and
 * anything wrong means the main screen showing the same look.
 */
export interface WallParams {
  /** 0 is the main screen's window; 1 to 7 are the other screens'. */
  readonly screen: number;
  /** How many wallpaper windows are drawn (or, when spanning, how many screens): 1 to 8. */
  readonly screens: number;
  /** The id of the preset this screen shows, or null for the same look as the main screen. */
  readonly look: string | null;
}

export const MAIN_WALL: WallParams = { screen: 0, screens: 1, look: null };

/** Exact digits only: no sign, no leading zero, no spaces. */
function digit(text: string | null, min: number, max: number): number | null {
  if (text === null || !/^[1-9]$/.test(text)) return null;
  const n = Number(text);
  return n >= min && n <= max ? n : null;
}

export function parseWallParams(search: string): WallParams {
  const params = new URLSearchParams(search);
  const screens = digit(params.get('screens'), 1, 8) ?? 1;
  const screen = digit(params.get('screen'), 1, 7);
  if (screen === null) return { screen: 0, screens, look: null };
  const look = params.get('look');
  return { screen, screens, look: look !== null && LOOK_ID_PATTERN.test(look) ? look : null };
}

/**
 * The highest level Auto may reach on a wallpaper: High with one or two windows, Medium with
 * three or more (every window draws a scene of its own).
 */
export function wallCap(screens: number): Level {
  return screens >= 3 ? 'medium' : 'high';
}
