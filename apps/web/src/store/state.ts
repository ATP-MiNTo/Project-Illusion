import type { Level, Power } from '@pi/quality';
import type { Settings } from '@pi/schema';
import { Store } from './store.ts';

/** The two panel pages. Runtime only; the panel always starts on the first. */
export type PanelPage = 'shapes' | 'motion';

export type WakeStatus = 'pending' | 'on' | 'off' | 'refused' | 'unsupported';

/** Settings plus runtime state. Only the settings part is ever saved. */
export interface AppState extends Settings {
  panelOpen: boolean;
  page: PanelPage;
  /** Reduced motion stops a layer for the session without touching its saved speed. */
  reducedMotion: boolean;
  objectHeld: boolean;
  backgroundHeld: boolean;
  level: Level;
  maxAllowed: boolean;
  maxDegraded: boolean;
  power: Power;
  cpu: number | null;
  memory: number | null;
  wake: WakeStatus;
  wakeNote: string;
  fullscreen: boolean;
  fullscreenNote: string;
}

export type AppStore = Store<AppState>;

export function createAppStore(settings: Settings, reducedMotion: boolean): AppStore {
  return new Store<AppState>({
    ...settings,
    panelOpen: false,
    page: 'shapes',
    reducedMotion,
    objectHeld: reducedMotion,
    backgroundHeld: reducedMotion,
    level: 'high',
    maxAllowed: false,
    maxDegraded: false,
    power: 'unknown',
    cpu: null,
    memory: null,
    wake: 'pending',
    wakeNote: '',
    fullscreen: false,
    fullscreenNote: '',
  });
}

export function pickSettings(s: Readonly<AppState>): Settings {
  return {
    object: s.object,
    background: s.background,
    preset: s.preset,
    hue: s.hue,
    strength: s.strength,
    objectSpeed: s.objectSpeed,
    backgroundSpeed: s.backgroundSpeed,
    spin: s.spin,
    backgroundDirection: s.backgroundDirection,
    cursorReactions: s.cursorReactions,
    keyboardReactions: s.keyboardReactions,
    hidden: s.hidden,
    autoHide: s.autoHide,
    size: s.size,
    quality: s.quality,
    interval: s.interval,
  };
}

/** Fastest speed kept while quality is Low. Saved speeds above it come back with the level. */
export const LOW_SPEED_CAP = 2;

/** The speed the frame loop uses: 0 while reduced motion holds the layer, capped while Low. */
function effectiveSpeed(saved: number, held: boolean, level: Level): number {
  if (held) return 0;
  return level === 'low' ? Math.min(saved, LOW_SPEED_CAP) : saved;
}

export function effectiveObjectSpeed(s: Readonly<AppState>): number {
  return effectiveSpeed(s.objectSpeed, s.objectHeld, s.level);
}

export function effectiveBackgroundSpeed(s: Readonly<AppState>): number {
  return effectiveSpeed(s.backgroundSpeed, s.backgroundHeld, s.level);
}
