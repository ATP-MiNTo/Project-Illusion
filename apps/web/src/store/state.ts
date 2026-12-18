import type { Level, Power } from '@pi/quality';
import type { Settings } from '@pi/schema';
import type {
  UpdateEntry,
  UpdateMode,
  UpdateProgress,
  UpdateStateName,
  UpdateWhatsNew,
} from '../update/update-client.ts';
import { Store } from './store.ts';

/** The two panel pages. Runtime only; the panel always starts on the first. */
export type PanelPage = 'shapes' | 'motion';

/** Which layer the colour controls on the first page edit. Runtime only; starts on both. */
export type ColourLayer = 'object' | 'background' | 'both';

/** Why system audio is not available, as the helper reports it. */
export type SoundReason = 'unsupported' | 'needs-permission' | 'needs-swiftc' | null;

export type WakeStatus = 'pending' | 'on' | 'off' | 'refused' | 'unsupported';

/** Settings plus runtime state. Only the settings part is ever saved. */
export interface AppState extends Settings {
  panelOpen: boolean;
  page: PanelPage;
  colourLayer: ColourLayer;
  /** Reduced motion stops a layer for the session without touching its saved speed. */
  reducedMotion: boolean;
  objectHeld: boolean;
  objectColourHeld: boolean;
  backgroundColourHeld: boolean;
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
  /** The player, as last reported by the helper. */
  mediaAvailable: boolean;
  mediaActive: boolean;
  mediaPlaying: boolean;
  mediaTitle: string | null;
  mediaArtist: string | null;
  mediaApp: string | null;
  mediaPosition: number | null;
  mediaDuration: number | null;
  mediaCanSeek: boolean;
  /** Whether the helper can capture system audio, and why not. */
  soundAvailable: boolean;
  soundReason: SoundReason;
  /** True while the audio stream is open and delivering. */
  soundListening: boolean;
  /** Whether the helper has a HomeBase token, so notices can arrive. */
  notifyAvailable: boolean;
  /** True while the notice stream is open. */
  notifyConnected: boolean;
  /** Whether this app can update itself (the desktop app only). Everything below is hidden if not. */
  updateSupported: boolean;
  /** Whether it may install an update. False under HomeBase unless it is a managed run. */
  updateInstallable: boolean;
  /** True on a managed HomeBase run: HomeBase stops and restarts the app to install. */
  updateManaged: boolean;
  updateState: UpdateStateName;
  /** The version on offer, as `x.y.z`, and its notes (newest first). Stable between changes. */
  updateLatest: string | null;
  updateEntries: readonly UpdateEntry[];
  /** A short error from the last download or install try, or ''. */
  updateMessage: string;
  /** Whether the download is for now or for the next start; null when none is under way. */
  updateMode: UpdateMode | null;
  /** Bytes so far while downloading, else null. */
  updateProgress: UpdateProgress | null;
  /** Download speed in bytes per second, smoothed over the polls; 0 until known. */
  updateSpeed: number;
  /** What the footer pill shows for 3 s after a manual check. */
  updateFlash: 'none' | 'uptodate' | 'failed';
  /** Seconds left before the downloaded update installs; null when no countdown runs. */
  updateCountdown: number | null;
  /** The notes of the update just installed, until the person has seen them. */
  updateWhatsNew: UpdateWhatsNew | null;
  /** Whether the update dialog is open (the pill, a check or a finished download open it). */
  updateDialogOpen: boolean;
}

export type AppStore = Store<AppState>;

export function createAppStore(settings: Settings, reducedMotion: boolean): AppStore {
  return new Store<AppState>({
    ...settings,
    panelOpen: false,
    page: 'shapes',
    colourLayer: 'both',
    reducedMotion,
    objectHeld: reducedMotion,
    objectColourHeld: reducedMotion,
    backgroundColourHeld: reducedMotion,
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
    mediaAvailable: false,
    mediaActive: false,
    mediaPlaying: false,
    mediaTitle: null,
    mediaArtist: null,
    mediaApp: null,
    mediaPosition: null,
    mediaDuration: null,
    mediaCanSeek: false,
    soundAvailable: false,
    soundReason: null,
    soundListening: false,
    notifyAvailable: false,
    notifyConnected: false,
    updateSupported: false,
    updateInstallable: false,
    updateManaged: false,
    updateState: 'idle',
    updateLatest: null,
    updateEntries: [],
    updateMessage: '',
    updateMode: null,
    updateProgress: null,
    updateSpeed: 0,
    updateFlash: 'none',
    updateCountdown: null,
    updateWhatsNew: null,
    updateDialogOpen: false,
  });
}

export function pickSettings(s: Readonly<AppState>): Settings {
  return {
    object: s.object,
    background: s.background,
    objectPreset: s.objectPreset,
    objectHue: s.objectHue,
    objectStrength: s.objectStrength,
    backgroundPreset: s.backgroundPreset,
    backgroundHue: s.backgroundHue,
    backgroundStrength: s.backgroundStrength,
    objectSpeed: s.objectSpeed,
    backgroundSpeed: s.backgroundSpeed,
    spin: s.spin,
    cubeSpin: s.cubeSpin,
    floating: s.floating,
    whiteDwarf: s.whiteDwarf,
    gravity: s.gravity,
    breatheObject: s.breatheObject,
    breatheBackground: s.breatheBackground,
    rainbowObject: s.rainbowObject,
    rainbowBackground: s.rainbowBackground,
    objectColourSpeed: s.objectColourSpeed,
    backgroundColourSpeed: s.backgroundColourSpeed,
    backgroundDirection: s.backgroundDirection,
    cursorReactions: s.cursorReactions,
    keyboardReactions: s.keyboardReactions,
    soundLevel: s.soundLevel,
    soundFrequency: s.soundFrequency,
    soundSensitivity: s.soundSensitivity,
    soundSensitivityObject: s.soundSensitivityObject,
    soundSensitivityBackground: s.soundSensitivityBackground,
    soundPulseObject: s.soundPulseObject,
    soundHueObject: s.soundHueObject,
    soundPulseBackground: s.soundPulseBackground,
    soundHueBackground: s.soundHueBackground,
    notifications: s.notifications,
    notificationReactions: s.notificationReactions,
    hidden: s.hidden,
    autoHide: s.autoHide,
    showBubble: s.showBubble,
    bubbleAutoHide: s.bubbleAutoHide,
    bubblePosition: s.bubblePosition,
    size: s.size,
    quality: s.quality,
    interval: s.interval,
    updateCheck: s.updateCheck,
    screenAwake: s.screenAwake,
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

export function effectiveObjectColourSpeed(s: Readonly<AppState>): number {
  return effectiveSpeed(s.objectColourSpeed, s.objectColourHeld, s.level);
}

export function effectiveBackgroundColourSpeed(s: Readonly<AppState>): number {
  return effectiveSpeed(s.backgroundColourSpeed, s.backgroundColourHeld, s.level);
}

export function effectiveBackgroundSpeed(s: Readonly<AppState>): number {
  return effectiveSpeed(s.backgroundSpeed, s.backgroundHeld, s.level);
}
