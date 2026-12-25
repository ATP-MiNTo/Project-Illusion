import { PRESETS, PRESET_IDS } from '@pi/colour';
import type { PresetId } from '@pi/colour';
import { buildTriangle } from '@pi/geometry';
import {
  DUST_DETAIL_STEP,
  INTERVALS,
  LOOKS_MAX,
  LOOK_NAME_MAX,
  QUALITY_IDS,
  SIZE_MAX,
  SIZE_MIN,
  SIZE_STEP,
  SOUND_SENSITIVITY_MAX,
  SOUND_SENSITIVITY_MIN,
  SOUND_SENSITIVITY_STEP,
  SPEEDS,
  lookKey,
  lookOf,
} from '@pi/schema';
import type { BubblePosition, FinishId, Look, LookEntry } from '@pi/schema';
import type { Settings } from '@pi/schema';
import { richMode } from '@pi/quality';
import { BACKGROUNDS, drawsEnchanted, findBackground } from '../backgrounds/registry.ts';
import { OBJECTS } from '../objects/registry.ts';
import { canSpin } from '../objects/types.ts';
import { wantsSound } from '../sound/sound-controller.ts';
import type { AppState, AppStore, ColourLayer, StudioSection } from '../store/state.ts';
import {
  LOW_SPEED_CAP,
  effectiveBackgroundSpeed,
  effectiveBackgroundColourSpeed,
  effectiveObjectColourSpeed,
  effectiveObjectSpeed,
} from '../store/state.ts';
import type { AppMode } from './app-client.ts';
import { el, glitchText, icon, setIcon, svgEl } from './dom.ts';
import type { IconName } from './dom.ts';
import { askConfirm } from './confirm-dialog.ts';
import {
  applyLook,
  createLookVersion,
  currentLookId,
  deleteLook,
  listLooks,
  saveLook,
} from './looks.ts';
import { createBackgroundPicker, createObjectPicker } from './pickers.ts';
import type { ThumbSource } from './pickers.ts';
import { createPositionPicker } from './position-picker.ts';
import { createSegmented } from './segmented.ts';
import { createSlider } from './sliders.ts';
import { createUpdateDialog, createWhatsNewDialog, percentOf } from './update-dialog.ts';
import type { UpdateActions } from '../update/update-controller.ts';
import { pullSource } from '../update/update-client.ts';
import type { PullResult } from '../update/update-client.ts';
import type { SliderHandle } from './sliders.ts';

/** What the app-mode controls call. Only the desktop app has them. */
export interface AppControl {
  setMode(mode: AppMode): void;
  /** Opens the settings window; absent in the settings window itself. */
  readonly openSettings: (() => void) | null;
}

/** What the panel asks of whatever draws its tiles: the pickers' tiles and the Home look cards. */
export interface PanelThumbs extends ThumbSource {
  requestLook(id: string, look: Look): void;
  forgetLook(id: string): void;
  /** The live, moving preview of a whole look in `canvas`; `stopPreview` ends it. */
  startLookPreview(look: Look, canvas: HTMLCanvasElement): void;
}

export interface PanelContext {
  readonly store: AppStore;
  readonly thumbs: PanelThumbs;
  /** Where the app-mode controls go; null in the browser build. */
  readonly app: AppControl | null;
  /** True in the settings window: the Menu group is titled General. */
  readonly settingsWindow: boolean;
  readonly version: string;
  /** Sets state and saves it. For buttons, and for sliders at the end of a drag. */
  commit(patch: Partial<Settings>): void;
  /** Sets state without saving. For the live preview while a slider is dragged. */
  preview(patch: Partial<AppState>): void;
  /** The colour of a layer selection changed for good: its thumbnails are due again. */
  colourSettled(layer: ColourLayer): void;
  toggleFullscreen(): void;
  setPanelOpen(open: boolean): void;
  /** The pill and the dialogs of the update feature call these. */
  readonly updates: UpdateActions;
}

/** The panel's parts, so the settings window can lay them out as pages. */
export interface PanelSections {
  /** Object and Background groups: the shapes and colour page. */
  readonly look: readonly HTMLElement[];
  /** Object motion, Background motion and Reactions. */
  readonly motion: readonly HTMLElement[];
  readonly music: HTMLElement;
  /** The section and its separator; both stay hidden until notices are available. */
  readonly notifications: readonly HTMLElement[];
  readonly performance: HTMLElement;
  /** App mode (when available), All settings (panel only), auto-hide and the daily check. */
  readonly menu: HTMLElement;
  /** The three background mode switches. */
  readonly background: HTMLElement;
  /** Screen awake, the update pill and the version. */
  readonly footer: HTMLElement;
  /** The update dialogs, which the page that shows the pill must hold too. */
  readonly dialogs: readonly HTMLElement[];
}

export interface PanelHandle {
  readonly sections: PanelSections;
  readonly menu: HTMLElement;
  readonly burger: HTMLButtonElement;
  readonly panel: HTMLElement;
  readonly closeButton: HTMLButtonElement;
  /** Fills in thumbnails and arrows; called when the panel opens. */
  refreshThumbnails(): void;
}

const QUALITY_LABELS: Readonly<Record<string, string>> = {
  auto: 'Auto',
  ultra: 'Ultra',
  max: 'Max',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

function speedText(v: number): string {
  return `${String(v)}x`;
}

const COLOUR_LAYER_LABELS: Readonly<Record<ColourLayer, string>> = {
  object: 'Object',
  background: 'Background',
  both: 'Both',
};

/** The settings patch for one colour layer. Each field is optional. */
function layerPatch(
  layer: ColourLayer,
  v: { preset?: PresetId; hue?: number; strength?: number },
): Partial<Settings> {
  const patch: Partial<Settings> = {};
  if (layer !== 'background') {
    if (v.preset !== undefined) patch.objectPreset = v.preset;
    if (v.hue !== undefined) patch.objectHue = v.hue;
    if (v.strength !== undefined) patch.objectStrength = v.strength;
  }
  if (layer !== 'object') {
    if (v.preset !== undefined) patch.backgroundPreset = v.preset;
    if (v.hue !== undefined) patch.backgroundHue = v.hue;
    if (v.strength !== undefined) patch.backgroundStrength = v.strength;
  }
  return patch;
}

/**
 * Moving a hue (or picking a swatch) takes the colour back from a Rainbow: this turns off the
 * Rainbow of each layer in `layer` that has it on. Empty when none does.
 */
function rainbowOffPatch(layer: ColourLayer, s: Readonly<AppState>): Partial<Settings> {
  const patch: Partial<Settings> = {};
  if (layer !== 'background' && s.rainbowObject) patch.rainbowObject = false;
  if (layer !== 'object' && s.rainbowBackground) patch.rainbowBackground = false;
  return patch;
}

/** The hue and strength of one colour layer. Both shows the object's. */
function layerValues(s: Readonly<AppState>, layer: ColourLayer): { hue: number; strength: number } {
  return layer === 'background'
    ? { hue: s.backgroundHue, strength: s.backgroundStrength }
    : { hue: s.objectHue, strength: s.objectStrength };
}

/** 'object', 'background' and 'both' as 0, 1 and 2, so a subscription key needs no string. */
function layerIndex(layer: ColourLayer): number {
  return layer === 'object' ? 0 : layer === 'background' ? 1 : 2;
}

/**
 * Where a single colour layer goes when its Rainbow is on. The rainbow owns the colour of its
 * layer, so the controls move to the other single layer when that one is free (the object only
 * while it shows). Both is never chosen or left because of a Rainbow, so it is not handled here.
 */
function layerAfterRainbow(current: 'object' | 'background', s: Readonly<AppState>): ColourLayer {
  if (current === 'object') return s.rainbowObject && !s.rainbowBackground ? 'background' : current;
  return s.rainbowBackground && !s.rainbowObject && !s.hidden ? 'object' : current;
}

/** Draw the thumbnails the selection touches again. One call per change. */
function settleColour(ctx: PanelContext, layer: ColourLayer): void {
  ctx.colourSettled(layer);
}

const BUBBLE_POSITION_LABELS: Readonly<Record<BubblePosition, string>> = {
  topLeft: 'Top left',
  topCentre: 'Top centre',
  topRight: 'Top right',
  bottomLeft: 'Bottom left',
  bottomCentre: 'Bottom centre',
  bottomRight: 'Bottom right',
};

/**
 * The Sound sensitivity track runs 0 to 100 with 1x in the middle: the lower half covers 0.25 to
 * 1 and the upper half 1 to 2. The saved value is rounded to the 0.05 step.
 */
const SENSITIVITY_TRACK = 100;
const SENSITIVITY_MIDDLE = SENSITIVITY_TRACK / 2;

function sensitivityFromTrack(pos: number): number {
  const lower = pos <= SENSITIVITY_MIDDLE;
  const v = lower
    ? SOUND_SENSITIVITY_MIN + ((1 - SOUND_SENSITIVITY_MIN) * pos) / SENSITIVITY_MIDDLE
    : 1 + ((SOUND_SENSITIVITY_MAX - 1) * (pos - SENSITIVITY_MIDDLE)) / SENSITIVITY_MIDDLE;
  const stepped = Math.round(v / SOUND_SENSITIVITY_STEP) * SOUND_SENSITIVITY_STEP;
  return Math.min(
    SOUND_SENSITIVITY_MAX,
    Math.max(SOUND_SENSITIVITY_MIN, Number(stepped.toFixed(2))),
  );
}

function sensitivityToTrack(v: number): number {
  return v <= 1
    ? ((v - SOUND_SENSITIVITY_MIN) / (1 - SOUND_SENSITIVITY_MIN)) * SENSITIVITY_MIDDLE
    : SENSITIVITY_MIDDLE + ((v - 1) / (SOUND_SENSITIVITY_MAX - 1)) * SENSITIVITY_MIDDLE;
}

function sensitivityText(v: number): string {
  return `${v.toFixed(2)}×`;
}

const SENSITIVITY_PAGE_STEP = 0.25;
const SENSITIVITY_KEY_MOVES: Readonly<Record<string, number>> = {
  ArrowRight: SOUND_SENSITIVITY_STEP,
  ArrowUp: SOUND_SENSITIVITY_STEP,
  ArrowLeft: -SOUND_SENSITIVITY_STEP,
  ArrowDown: -SOUND_SENSITIVITY_STEP,
  PageUp: SENSITIVITY_PAGE_STEP,
  PageDown: -SENSITIVITY_PAGE_STEP,
};

const SPEED_LIST: readonly number[] = SPEEDS;
const LOW_SPEED_INDEX = SPEED_LIST.indexOf(LOW_SPEED_CAP);
/** Only the whole-number stops carry a label, so the eleven stops fit the width. */
const SPEED_STOPS = SPEEDS.map((v) => (v === 0 || Number.isInteger(v) ? speedText(v) : ''));

function speedIndex(v: number): number {
  const i = SPEED_LIST.indexOf(v);
  return i < 0 ? SPEED_LIST.indexOf(1) : i;
}

/** The logo: the endless triangle from the geometry package, drawn as inline SVG. */
function createLogo(): SVGSVGElement {
  const shape = buildTriangle();
  const svg = svgEl('svg', {
    viewBox: '-1.08 -1.08 2.16 2.16',
    class: 'logo',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  const group = svgEl('g', { class: 'logo-spin' });
  for (const f of shape.faces) {
    const pts: string[] = [];
    for (let i = 0; i < f.pts.length; i += 2) {
      pts.push(`${(f.pts[i] ?? 0).toFixed(4)},${(-(f.pts[i + 1] ?? 0)).toFixed(4)}`);
    }
    group.append(svgEl('polygon', { points: pts.join(' '), class: `shade-${f.shade}` }));
  }
  svg.append(group);
  return svg;
}

function iconButton(
  label: string,
  name: Parameters<typeof icon>[0],
  className = '',
): HTMLButtonElement {
  const b = el('button', {
    class: `icon-btn ${className}`.trim(),
    attrs: { type: 'button', 'aria-label': label, title: label },
  });
  b.append(icon(name));
  return b;
}

type PictureName =
  | 'breathe'
  | 'rainbow'
  | 'white-dwarf'
  | 'gravity'
  | 'enchant'
  | 'liquid'
  | 'stardust'
  | 'sound-pulse'
  | 'sound-hue'
  | 'cursor'
  | 'keyboard'
  | 'sound-level'
  | 'sound-frequency'
  | 'floating'
  | 'swivel'
  | 'wheel';

/** The strokes and fills of each tile picture, in a 48 by 32 box. Static: nothing moves. */
const PICTURES: Readonly<
  Record<PictureName, readonly (readonly [string, Record<string, string>])[]>
> = {
  breathe: [
    ['circle', { cx: '24', cy: '16', r: '12', opacity: '0.3' }],
    ['circle', { cx: '24', cy: '16', r: '8', opacity: '0.6' }],
    ['circle', { cx: '24', cy: '16', r: '4', fill: 'currentColor' }],
  ],
  rainbow: [
    ['path', { d: 'M6 26a18 18 0 0 1 36 0', stroke: '#e5534b' }],
    ['path', { d: 'M11 26a13 13 0 0 1 26 0', stroke: '#e3b341' }],
    ['path', { d: 'M16 26a8 8 0 0 1 16 0', stroke: '#4c9be8' }],
  ],
  'white-dwarf': [
    ['circle', { cx: '24', cy: '16', r: '4', fill: '#fff', stroke: 'none' }],
    ['path', { d: 'M24 3v6M24 23v6M11 16h6M31 16h6M15 7l4 4M29 21l4 4M33 7l-4 4M19 21l-4 4' }],
  ],
  gravity: [
    ['circle', { cx: '24', cy: '16', r: '4', fill: 'currentColor' }],
    ['path', { d: 'M4 8c14 0 12 8 20 8s6-8 20-8', opacity: '0.7' }],
    ['path', { d: 'M4 24c14 0 12-8 20-8s6 8 20 8', opacity: '0.7' }],
  ],
  // A magic wand with its tip banded off, and three four-point sparkles round it.
  enchant: [
    ['path', { d: 'M9 29l13-13M25 13l4-4', 'stroke-width': '3' }],
    [
      'path',
      {
        d: 'M37 3c.7 4.3 2.7 6.3 7 7-4.3.7-6.3 2.7-7 7-.7-4.3-2.7-6.3-7-7 4.3-.7 6.3-2.7 7-7z',
        fill: 'currentColor',
        stroke: 'none',
      },
    ],
    [
      'path',
      {
        d: 'M16 3c.5 2.9 1.9 4.3 4.8 4.8-2.9.5-4.3 1.9-4.8 4.8-.5-2.9-1.9-4.3-4.8-4.8 2.9-.5 4.3-1.9 4.8-4.8z',
        fill: 'currentColor',
        stroke: 'none',
      },
    ],
    [
      'path',
      {
        d: 'M34 20c.5 2.6 1.7 3.8 4.3 4.3-2.6.5-3.8 1.7-4.3 4.3-.5-2.6-1.7-3.8-4.3-4.3 2.6-.5 3.8-1.7 4.3-4.3z',
        fill: 'currentColor',
        stroke: 'none',
      },
    ],
  ],
  // A water drop over two flowing lines.
  liquid: [
    ['path', { d: 'M24 2c4 5 6.5 8 6.5 11a6.5 6.5 0 0 1-13 0c0-3 2.5-6 6.5-11z' }],
    ['path', { d: 'M21 14a3 3 0 0 0 2.5 2.5', opacity: '0.7' }],
    ['path', { d: 'M5 23.5c3-3 6-3 9.5 0s6.5 3 9.5 0 6-3 9.5 0 6.5 3 9.5 0' }],
    ['path', { d: 'M12 29c3-2 5-2 8 0s5 2 8 0 5-2 8 0', opacity: '0.55' }],
  ],
  // Half a triangle's outline, the rest of it broken into dots of different sizes.
  stardust: [
    ['path', { d: 'M20 6L7 27h19' }],
    ['path', { d: 'M20 6l4.5 7' }],
    ['circle', { cx: '28', cy: '18', r: '2.2', fill: 'currentColor', stroke: 'none' }],
    ['circle', { cx: '32', cy: '26.5', r: '2.4', fill: 'currentColor', stroke: 'none' }],
    ['circle', { cx: '33', cy: '12', r: '1.5', fill: 'currentColor', stroke: 'none' }],
    ['circle', { cx: '36.5', cy: '21', r: '1.3', fill: 'currentColor', stroke: 'none' }],
    ['circle', { cx: '41', cy: '15.5', r: '1.8', fill: 'currentColor', stroke: 'none' }],
    ['circle', { cx: '40', cy: '7', r: '1', fill: 'currentColor', stroke: 'none' }],
    ['circle', { cx: '43.5', cy: '26', r: '0.9', fill: 'currentColor', stroke: 'none' }],
    ['circle', { cx: '29', cy: '6', r: '0.9', fill: 'currentColor', stroke: 'none' }],
  ],
  'sound-pulse': [['path', { d: 'M8 20v-8M16 25V7M24 28V4M32 25V7M40 20v-8' }]],
  'sound-hue': [
    ['path', { d: 'M4 16c4-10 8-10 12 0s8 10 12 0 8-10 12 0', stroke: '#4c9be8' }],
    ['path', { d: 'M4 22c4-10 8-10 12 0s8 10 12 0 8-10 12 0', stroke: '#e5534b', opacity: '0.6' }],
  ],
  cursor: [['path', { d: 'M17 5l0 20 5-5 4 8 4-2-4-8 7 0z', fill: 'currentColor' }]],
  keyboard: [
    ['rect', { x: '5', y: '7', width: '38', height: '18', rx: '3' }],
    ['path', { d: 'M10 13h3M17 13h3M24 13h3M31 13h3M38 13h1M13 19h22' }],
  ],
  'sound-level': [
    ['path', { d: 'M9 25v-6M17 25v-12M25 25V8M33 25v-10M41 25v-4', 'stroke-width': '4' }],
  ],
  'sound-frequency': [
    ['path', { d: 'M8 25V8M14 25V14M20 25V10M26 25V18M32 25V12M38 25V20', 'stroke-width': '3' }],
  ],
  floating: [
    [
      'ellipse',
      {
        cx: '24',
        cy: '27',
        rx: '9',
        ry: '2.5',
        fill: 'currentColor',
        opacity: '0.25',
        stroke: 'none',
      },
    ],
    ['rect', { x: '17', y: '10', width: '14', height: '11', rx: '2' }],
    [
      'path',
      {
        d: 'M40 12v8M37.500 14.500L40 12l2.500 2.500M37.500 17.500L40 20l2.500-2.500',
        opacity: '0.7',
      },
    ],
  ],
  swivel: [
    ['rect', { x: '19', y: '11', width: '10', height: '10', rx: '1.500' }],
    ['path', { d: 'M34 9a13 13 0 0 1-2 14', opacity: '0.7' }],
    ['path', { d: 'M31 21.500l1 2.500 2.500-1.500', opacity: '0.7' }],
    ['path', { d: 'M14 23a13 13 0 0 1 2-14', opacity: '0.7' }],
    ['path', { d: 'M17 10.500l-1-2.500-2.500 1.500', opacity: '0.7' }],
  ],
  wheel: [
    ['circle', { cx: '24', cy: '16', r: '9' }],
    ['circle', { cx: '24', cy: '16', r: '2', fill: 'currentColor' }],
    ['path', { d: 'M24 7a9 9 0 0 1 9 9', opacity: '0.7', 'stroke-width': '3' }],
    ['path', { d: 'M36.500 14l-3.500 3-3-3.500', opacity: '0.7' }],
  ],
};

/** A tile picture: a small inline SVG made with the DOM (never from markup), hidden from AT. */
function createPicture(name: PictureName): SVGSVGElement {
  const svg = svgEl('svg', {
    viewBox: '0 0 48 32',
    class: 'effect-pic',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  for (const [tag, attrs] of PICTURES[name]) {
    svg.append(svgEl(tag as 'path' | 'circle' | 'rect', attrs));
  }
  return svg;
}

/** The options of one speed slider: the setting it writes and the flag that holds it at rest. */
interface SpeedKeys {
  readonly key: 'objectSpeed' | 'backgroundSpeed' | 'objectColourSpeed' | 'backgroundColourSpeed';
  readonly held: 'objectHeld' | 'backgroundHeld' | 'objectColourHeld' | 'backgroundColourHeld';
}

/** Builds the burger button and the panel, in the exact order of the product requirements. */
export function createPanel(ctx: PanelContext): PanelHandle {
  const { store } = ctx;
  const state = store.get();

  type SwitchKey =
    | 'autoHide'
    | 'showBubble'
    | 'bubbleAutoHide'
    | 'cursorReactions'
    | 'keyboardReactions'
    | 'soundLevel'
    | 'soundFrequency'
    | 'soundPulseObject'
    | 'soundHueObject'
    | 'soundPulseBackground'
    | 'soundHueBackground'
    | 'notifications'
    | 'notificationReactions'
    | 'updateCheck'
    | 'bgPauseFullscreen'
    | 'bgPauseBattery'
    | 'bgSlowCovered'
    | 'cubeSpin'
    | 'wheelSpin'
    | 'floating'
    | 'whiteDwarf'
    | 'enchant'
    | 'gravity'
    | 'breatheObject'
    | 'breatheBackground'
    | 'rainbowObject'
    | 'rainbowBackground';

  function createSwitch(
    id: string,
    label: string,
    key: SwitchKey,
    accessibleName?: string,
  ): { readonly root: HTMLLabelElement; readonly input: HTMLInputElement } {
    const input = el('input', {
      class: 'switch-input',
      attrs: { type: 'checkbox', role: 'switch', id },
    });
    // Two groups carry a "Breathe" and a "Rainbow" switch, so the spoken name says which layer.
    if (accessibleName) input.setAttribute('aria-label', accessibleName);
    input.checked = state[key];
    input.addEventListener('change', () => {
      ctx.commit({ [key]: input.checked });
    });
    store.subscribe(
      (s) => s[key],
      (v) => {
        input.checked = v;
      },
    );
    const root = el(
      'label',
      { class: 'switch-row', attrs: { for: id } },
      el('span', { class: 'row-label', text: label }),
      input,
      el('span', { class: 'switch-track', attrs: { 'aria-hidden': 'true' } }),
    );
    return { root, input };
  }

  // The effect tiles. Each keeps the switch input and id of the switch it replaces: a picture, a
  // name, and the same saved setting. Hovering one with a mouse or pen, or focusing it with the
  // keyboard, tries the other value on the scene; leaving restores it, a click keeps it. One try
  // at a time. A touch tap only toggles. The settings window has no scene, so it never tries, and
  // the sound tiles never try either (a try would open the audio capture just for a hover).
  interface EffectTile {
    readonly root: HTMLLabelElement;
    readonly input: HTMLInputElement;
    readonly key: SwitchKey | 'finish';
    readonly name: string;
    /** What a try puts on the scene, and what it must still hold to be put back. */
    tried(saved: boolean | FinishId): Partial<Settings>;
    restored(saved: boolean | FinishId): Partial<Settings>;
    /** Puts the checkbox and the look of the tile on the saved value. */
    sync(): void;
  }
  let trying: { readonly tile: EffectTile; readonly saved: boolean | FinishId } | null = null;
  const tryNote = el('p', {
    class: 'note try-note',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });

  const finishTiles: EffectTile[] = [];
  const syncFinishTiles = (): void => {
    for (const tile of finishTiles) tile.sync();
  };

  /** Ends the open try. `restore` puts the saved value back on the scene; a click keeps the new one. */
  function endTry(restore: boolean): void {
    const open = trying;
    if (!open) return;
    trying = null;
    open.tile.root.classList.remove('is-trying');
    tryNote.textContent = '';
    // Only if the scene still holds the tried value: another window or the tray may have moved on.
    const held = open.tile.tried(open.saved);
    if (restore && store.get()[open.tile.key] === held[open.tile.key]) {
      ctx.preview(open.tile.restored(open.saved));
    }
    open.tile.sync();
    // The finish tiles share one setting, and keeping a try changes nothing they could hear of.
    syncFinishTiles();
  }

  function startTry(tile: EffectTile): void {
    if (ctx.settingsWindow || tile.key.startsWith('sound') || tile.input.disabled) return;
    if (trying?.tile === tile) return;
    endTry(true);
    const saved = store.get()[tile.key];
    trying = { tile, saved };
    tile.root.classList.add('is-trying');
    ctx.preview(tile.tried(saved));
    tryNote.textContent = `Trying ${tile.name}. Click to keep it.`;
  }

  /** An effect tile: a switch, or one of the finishes (of which at most one is on). */
  function createTile(
    id: string,
    label: string,
    key: SwitchKey | { readonly finish: 'liquid' | 'stardust' },
    picture: PictureName,
    accessibleName?: string,
  ): EffectTile {
    const finish = typeof key === 'string' ? null : key.finish;
    const stored = typeof key === 'string' ? key : 'finish';
    const isOn = (value: boolean | FinishId): boolean =>
      finish === null ? value === true : value === finish;
    const patch = (on: boolean): Partial<Settings> =>
      finish === null ? { [stored]: on } : { finish: on ? finish : 'none' };
    const input = el('input', {
      class: 'tile-input',
      attrs: { type: 'checkbox', role: 'switch', id },
    });
    if (accessibleName) input.setAttribute('aria-label', accessibleName);
    const root = el(
      'label',
      { class: 'effect-tile', attrs: { for: id } },
      input,
      createPicture(picture),
      el('span', { class: 'effect-name', text: label }),
    );
    const sync = (): void => {
      // While the other finish is being tried, this tile still shows the saved one.
      const on = isOn(trying?.tile.key === stored ? trying.saved : store.get()[stored]);
      input.checked = on;
      root.classList.toggle('is-on', on);
    };
    const tile: EffectTile = {
      root,
      input,
      key: stored,
      name: label,
      sync,
      tried: (saved) => patch(!isOn(saved)),
      restored: (saved) => ({ [stored]: saved }),
    };
    sync();
    input.addEventListener('change', () => {
      const next = input.checked;
      if (trying?.tile === tile) endTry(false);
      ctx.commit(patch(next));
      sync();
      if (finish !== null) syncFinishTiles();
    });
    if (finish !== null) finishTiles.push(tile);
    // While this tile is being tried the store holds the tried value; the tile keeps the saved one.
    store.subscribe(
      (s) => s[stored],
      () => {
        if (trying?.tile !== tile) sync();
      },
    );
    root.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'mouse' || e.pointerType === 'pen') startTry(tile);
    });
    root.addEventListener('pointerleave', () => {
      if (trying?.tile === tile && !input.matches(':focus-visible')) endTry(true);
    });
    input.addEventListener('focus', () => {
      if (input.matches(':focus-visible')) startTry(tile);
    });
    input.addEventListener('blur', () => {
      if (trying?.tile === tile) endTry(true);
    });
    return tile;
  }

  /**
   * One speed slider over the eleven `SPEEDS` steps, with 4x and 8x held back while quality is Low.
   * It writes every setting in `keys` (the Home slider writes both layers), and shows `effective`.
   */
  function createMotion(
    label: string,
    keys: readonly SpeedKeys[],
    effective: (s: Readonly<AppState>) => number,
    options: { readonly stops?: readonly string[]; readonly className?: string } = {},
  ): HTMLElement {
    const lowCap = (index: number): number =>
      store.get().level === 'low' ? Math.min(index, LOW_SPEED_INDEX) : index;
    const savedPatch = (speed: number): Partial<Settings> => {
      const patch: Partial<Settings> = {};
      for (const k of keys) patch[k.key] = speed;
      return patch;
    };
    const previewPatch = (speed: number): Partial<AppState> => {
      const patch: Partial<AppState> = savedPatch(speed);
      for (const k of keys) patch[k.held] = false;
      return patch;
    };
    const slider = createSlider({
      label,
      className: options.className ?? 'slider-stops',
      min: 0,
      max: SPEEDS.length - 1,
      step: 1,
      value: speedIndex(effective(state)),
      stops: options.stops ?? SPEED_STOPS,
      format: (i) => speedText(SPEEDS[i] ?? 1),
      onInput: (v) => {
        const index = lowCap(v);
        const speed = SPEEDS[index] ?? 1;
        if (index !== v) {
          // The stops above 2x cannot be picked while Low holds the speed.
          slider.setValue(index);
          if (speed === effective(store.get())) return;
        }
        ctx.preview(previewPatch(speed));
      },
      onChange: (v) => {
        const index = lowCap(v);
        const speed = SPEEDS[index] ?? 1;
        if (index !== v) {
          slider.setValue(index);
          if (speed === effective(store.get())) return;
        }
        ctx.commit(savedPatch(speed));
      },
    });
    const note = el('p', {
      class: 'note',
      text: `Held at ${speedText(LOW_SPEED_CAP)} while quality is Low`,
      attrs: { role: 'status' },
    });
    note.hidden = true;
    const root = el('div', { class: 'motion' }, slider.root, note);
    // The stops carry a label each only on the full slider; the Home one has two end labels.
    const perStop = slider.stopLabels.length === SPEEDS.length;
    store.subscribe(
      (s) => `${String(effective(s))}|${s.level}|${keys.map((k) => String(s[k.key])).join(',')}`,
      () => {
        const s = store.get();
        const speed = effective(s);
        const low = s.level === 'low';
        slider.setValue(speedIndex(speed));
        slider.setValueText(speedText(speed));
        if (perStop) {
          slider.stopLabels.forEach((stop, i) => {
            const off = low && i > LOW_SPEED_INDEX;
            stop.classList.toggle('is-disabled', off);
            stop.title = off ? `Held at ${speedText(LOW_SPEED_CAP)} while quality is Low` : '';
          });
        }
        note.hidden = !(low && keys.some((k) => s[k.key] > LOW_SPEED_CAP));
      },
      { immediate: true },
    );
    return root;
  }

  // 1. Header row. One row for the three views: close and the name on Home (with the eye,
  // fullscreen and the app button), a back button and close in the other two.
  const closeButton = iconButton('Close menu', 'close', 'close-btn');
  const fullscreenButton = iconButton('Enter fullscreen', 'fullscreen');
  const backButton = el('button', {
    class: 'back-btn',
    attrs: { type: 'button', 'aria-label': 'Back to presets' },
    text: 'Back',
  });
  // The title of the Customise header (plain text, not a button).
  const studioTitle = el('h2', { class: 'studio-title', text: 'Customise' });
  studioTitle.hidden = true;
  // The eye button lives in the Shape section (heading row), in the studio and the settings window.
  const visibilityButtons: HTMLButtonElement[] = [];
  const createVisibilityButton = (): HTMLButtonElement => {
    const b = iconButton('Hide object', 'eye-off');
    b.addEventListener('click', () => {
      ctx.commit({ hidden: !store.get().hidden });
    });
    visibilityButtons.push(b);
    return b;
  };
  const headerActions = el('div', { class: 'header-actions' }, fullscreenButton);
  // "Save as new preset" sits at the right of the Customise header (compact on narrow screens).
  const saveOpenButton = el(
    'button',
    {
      class: 'save-look-btn',
      attrs: { type: 'button', 'aria-expanded': 'false', 'aria-label': 'Save as new preset' },
    },
    el('span', { class: 'save-long', text: 'Save as new preset' }),
    el('span', { class: 'save-short', text: 'Save' }),
  );
  saveOpenButton.hidden = true;
  const brand = el(
    'div',
    { class: 'brand' },
    createLogo(),
    el('span', { class: 'brand-name', text: 'Project Illusion' }),
  );
  const header = el(
    'div',
    { class: 'panel-header' },
    closeButton,
    brand,
    studioTitle,
    headerActions,
    backButton,
    saveOpenButton,
  );

  // 3. "Object" heading with the show or hide button (the Shape section's head).
  const objectHead = el(
    'div',
    { class: 'section-head' },
    el('h3', { class: 'section-title', text: 'Shape', attrs: { id: 'shape-heading' } }),
    createVisibilityButton(),
  );
  // 4. Object picker.
  const objectPicker = createObjectPicker(ctx.thumbs, (id) => {
    ctx.commit({ object: id });
  });

  // 5. Size slider.
  const size = createSlider({
    label: 'Size',
    min: SIZE_MIN,
    max: SIZE_MAX,
    step: SIZE_STEP,
    value: state.size,
    format: (v) => `${String(Math.round(v * 100))}%`,
    onInput: (v) => {
      ctx.preview({ size: v });
    },
    onChange: (v) => {
      ctx.commit({ size: v });
    },
  });

  // 6. Colour: presets, hue, strength.
  const presetButtons = new Map<PresetId, HTMLButtonElement>();
  const presets = el('div', {
    class: 'presets',
    attrs: { role: 'group', 'aria-label': 'Colour presets' },
  });
  for (const id of PRESET_IDS) {
    const p = PRESETS[id];
    const swatch = el('span', { class: 'swatch' });
    swatch.style.setProperty('--sw-h', String(p.hue));
    swatch.style.setProperty('--sw-s', `${String(Math.round(p.strength * 0.8))}%`);
    const b = el(
      'button',
      { class: 'preset', attrs: { type: 'button', 'aria-pressed': 'false' } },
      swatch,
      el('span', { text: p.label }),
    );
    b.addEventListener('click', () => {
      const layer = store.get().colourLayer;
      ctx.commit({
        ...layerPatch(layer, { preset: id, hue: p.hue, strength: p.strength }),
        ...rainbowOffPatch(layer, store.get()),
      });
      settleColour(ctx, layer);
    });
    presetButtons.set(id, b);
    presets.append(b);
  }
  // The Rainbows a drag has already turned off: the preview changed the state, so the commit at
  // the release has to remember them to save them.
  let customiseRainbowOff: Partial<Settings> = {};
  let homeRainbowOff: Partial<Settings> = {};
  const hue = createSlider({
    label: 'Hue',
    className: 'slider-hue',
    min: 0,
    max: 360,
    step: 1,
    value: layerValues(state, state.colourLayer).hue,
    format: (v) => `${String(Math.round(v))}°`,
    onInput: (v) => {
      const layer = store.get().colourLayer;
      customiseRainbowOff = { ...customiseRainbowOff, ...rainbowOffPatch(layer, store.get()) };
      ctx.preview({ ...layerPatch(layer, { hue: v }), ...customiseRainbowOff });
    },
    onChange: (v) => {
      const layer = store.get().colourLayer;
      const off = { ...customiseRainbowOff, ...rainbowOffPatch(layer, store.get()) };
      customiseRainbowOff = {};
      ctx.commit({ ...layerPatch(layer, { hue: v }), ...off });
      settleColour(ctx, layer);
    },
  });
  const strength = createSlider({
    label: 'Strength',
    className: 'slider-strength',
    min: 0,
    max: 100,
    step: 1,
    value: layerValues(state, state.colourLayer).strength,
    format: (v) => `${String(Math.round(v))}%`,
    onInput: (v) => {
      ctx.preview(layerPatch(store.get().colourLayer, { strength: v }));
    },
    onChange: (v) => {
      const layer = store.get().colourLayer;
      ctx.commit(layerPatch(layer, { strength: v }));
      settleColour(ctx, layer);
    },
  });
  // Home's Colour: one hue for both layers, settled the way the Colour group settles it.
  const homeHue = createSlider({
    label: 'Colour',
    className: 'slider-hue',
    min: 0,
    max: 360,
    step: 1,
    value: state.objectHue,
    format: (v) => `${String(Math.round(v))}°`,
    onInput: (v) => {
      homeRainbowOff = { ...homeRainbowOff, ...rainbowOffPatch('both', store.get()) };
      ctx.preview({ ...layerPatch('both', { hue: v }), ...homeRainbowOff });
    },
    onChange: (v) => {
      const off = { ...homeRainbowOff, ...rainbowOffPatch('both', store.get()) };
      homeRainbowOff = {};
      ctx.commit({ ...layerPatch('both', { hue: v }), ...off });
      settleColour(ctx, 'both');
    },
  });
  // Home's Strength: one colour strength for both layers.
  const homeStrength = createSlider({
    label: 'Strength',
    className: 'slider-strength',
    min: 0,
    max: 100,
    step: 1,
    value: state.objectStrength,
    format: (v) => `${String(Math.round(v))}%`,
    onInput: (v) => {
      ctx.preview(layerPatch('both', { strength: v }));
    },
    onChange: (v) => {
      ctx.commit(layerPatch('both', { strength: v }));
      settleColour(ctx, 'both');
    },
  });
  // Which layer the presets, hue and strength edit. Runtime only: it always starts on Both.
  const colourLayer = createSegmented<ColourLayer>({
    label: 'Colour for',
    items: (Object.keys(COLOUR_LAYER_LABELS) as ColourLayer[]).map((id) => ({
      id,
      label: COLOUR_LAYER_LABELS[id],
    })),
    value: state.colourLayer,
    onChange: (id) => {
      ctx.preview({ colourLayer: id });
    },
  });

  // The colour layer chosen before the object was hidden.
  let layerBeforeHide: ColourLayer | null = null;

  // Motion sliders: eleven steps, with 4x and 8x held back while quality is Low.
  const OBJECT_SPEED: SpeedKeys = { key: 'objectSpeed', held: 'objectHeld' };
  const BACKGROUND_SPEED: SpeedKeys = { key: 'backgroundSpeed', held: 'backgroundHeld' };
  const objectMotion = createMotion('Motion', [OBJECT_SPEED], effectiveObjectSpeed);
  const backgroundMotion = createMotion('Motion', [BACKGROUND_SPEED], effectiveBackgroundSpeed);
  // Colour speed per layer. Each shows only while that layer's Breathe or Rainbow is on.
  const objectColourMotion = createMotion(
    'Colour speed',
    [{ key: 'objectColourSpeed', held: 'objectColourHeld' }],
    effectiveObjectColourSpeed,
  );
  const backgroundColourMotion = createMotion(
    'Colour speed',
    [{ key: 'backgroundColourSpeed', held: 'backgroundColourHeld' }],
    effectiveBackgroundColourSpeed,
  );
  // Home's Calm to Lively: both layers' motion on one index over the same steps.
  const homeSpeed = createMotion(
    'Calm ↔ Lively',
    [OBJECT_SPEED, BACKGROUND_SPEED],
    effectiveObjectSpeed,
    {
      stops: ['Calm', 'Lively'],
      className: 'slider-stops',
    },
  );
  // Breathe and Rainbow per layer: tiles of the Effects section.
  const breatheObjectRow = createTile(
    'breathe-object',
    'Breathe',
    'breatheObject',
    'breathe',
    'Breathe object colour',
  );
  const rainbowObjectRow = createTile(
    'rainbow-object',
    'Rainbow',
    'rainbowObject',
    'rainbow',
    'Rainbow object colour',
  );
  const breatheBackgroundRow = createTile(
    'breathe-background',
    'Breathe',
    'breatheBackground',
    'breathe',
    'Breathe background colour',
  );
  const rainbowBackgroundRow = createTile(
    'rainbow-background',
    'Rainbow',
    'rainbowBackground',
    'rainbow',
    'Rainbow background colour',
  );

  // The background's own effect. It greys out on the backgrounds without an enchanted version.
  const enchantRow = createTile('enchant', 'Enchant', 'enchant', 'enchant');
  const enchantable = BACKGROUNDS.filter((b) => b.enchanted).map((b) => b.label);
  const enchantOnlyText = `Enchant works with ${enchantable.slice(0, -1).join(', ')} and ${enchantable.at(-1) ?? ''}.`;
  const enchantNote = el('p', { class: 'note' });
  enchantNote.hidden = true;

  // Sound pulse and Sound hue per layer: the colour follows the loudness or the bass and treble.
  const soundPulseObjectRow = createTile(
    'sound-pulse-object',
    'Sound pulse',
    'soundPulseObject',
    'sound-pulse',
    'Sound pulse object colour',
  );
  const soundHueObjectRow = createTile(
    'sound-hue-object',
    'Sound hue',
    'soundHueObject',
    'sound-hue',
    'Sound hue object colour',
  );
  const soundPulseBackgroundRow = createTile(
    'sound-pulse-background',
    'Sound pulse',
    'soundPulseBackground',
    'sound-pulse',
    'Sound pulse background colour',
  );
  const soundHueBackgroundRow = createTile(
    'sound-hue-background',
    'Sound hue',
    'soundHueBackground',
    'sound-hue',
    'Sound hue background colour',
  );

  const colour = el(
    'div',
    { class: 'colour-controls' },
    colourLayer.root,
    presets,
    hue.root,
    strength.root,
  );

  // 8. Direction button. It sits in the Motion page, Object half.
  // Its name follows the object: "Swivel" for the cube, "Wheel" for the shapes.
  const rotationText = el('span', { text: 'Clockwise' });
  const rotationLabel = el('span', { class: 'wide-btn-label', text: 'Wheel' });
  const rotation = el(
    'button',
    { class: 'wide-btn', attrs: { type: 'button', id: 'spin-direction' } },
    icon('rotate'),
    rotationLabel,
    rotationText,
  );
  rotation.addEventListener('click', () => {
    ctx.commit({ spin: store.get().spin === 'cw' ? 'ccw' : 'cw' });
  });

  // 10. Background picker.
  const backgroundPicker = createBackgroundPicker(ctx.thumbs, (id) => {
    ctx.commit({ background: id });
  });

  // Direction button. Its label comes from the active background.
  const directionLabel = el('span', { class: 'wide-btn-label', text: 'Direction' });
  const directionText = el('span');
  const direction = el(
    'button',
    { class: 'wide-btn', attrs: { type: 'button' } },
    icon('direction'),
    directionLabel,
    directionText,
  );
  direction.addEventListener('click', () => {
    ctx.commit({
      backgroundDirection: store.get().backgroundDirection === 'forward' ? 'reverse' : 'forward',
    });
  });

  // 13. Performance: quality and update interval.
  let lastQualityIndex = QUALITY_IDS.indexOf(state.quality);
  // Ultra and Max sit next to each other and both need mains power: they grey out together.
  const blockedFirst = Math.min(QUALITY_IDS.indexOf('ultra'), QUALITY_IDS.indexOf('max'));
  const blockedLast = Math.max(QUALITY_IDS.indexOf('ultra'), QUALITY_IDS.indexOf('max'));
  const qualityStopBlocked = (index: number): boolean =>
    index >= blockedFirst && index <= blockedLast && !store.get().maxAllowed;
  const quality = createSlider({
    label: 'Quality',
    className: 'slider-stops',
    min: 0,
    max: QUALITY_IDS.length - 1,
    step: 1,
    value: lastQualityIndex,
    stops: QUALITY_IDS.map((q) => QUALITY_LABELS[q] ?? q),
    format: () => '',
    onInput: (v) => {
      let index = v;
      if (qualityStopBlocked(index)) {
        // The slider passes over a greyed Ultra and Max together, in the direction of travel.
        index = lastQualityIndex < index ? blockedLast + 1 : blockedFirst - 1;
        quality.setValue(index);
      }
      lastQualityIndex = index;
      ctx.preview({ quality: QUALITY_IDS[index] ?? 'auto' });
    },
    onChange: (v) => {
      const index = qualityStopBlocked(v) ? lastQualityIndex : v;
      ctx.commit({ quality: QUALITY_IDS[index] ?? 'auto' });
    },
  });
  quality.stopLabels[QUALITY_IDS.indexOf('ultra')]?.replaceChildren(glitchText('Ultra'));
  const qualityNote = el('p', { class: 'note', attrs: { role: 'status' } });
  qualityNote.hidden = true;
  const richFpsInput = el('input', {
    class: 'switch-input',
    attrs: { type: 'checkbox', role: 'switch', id: 'rich-fps' },
  });
  const richFps = {
    input: richFpsInput,
    root: el(
      'label',
      { class: 'switch-row', attrs: { for: 'rich-fps' } },
      el('span', { class: 'row-label', text: 'Enchant, Liquid and Stardust at 60 fps' }),
      richFpsInput,
      el('span', { class: 'switch-track', attrs: { 'aria-hidden': 'true' } }),
    ),
  };
  richFpsInput.addEventListener('change', () => {
    ctx.commit({ richFps: richFpsInput.checked ? 60 : 30 });
  });
  const richFpsNote = el('p', { class: 'note', text: 'Needs Max or Ultra.' });
  const interval = createSlider({
    label: 'Update interval',
    className: 'slider-stops',
    min: 0,
    max: INTERVALS.length - 1,
    step: 1,
    value: INTERVALS.indexOf(state.interval),
    stops: INTERVALS.map(String),
    format: () => '',
    onInput: () => {
      // The interval only matters once chosen.
    },
    onChange: (v) => {
      ctx.commit({ interval: INTERVALS[v] ?? 15 });
    },
  });

  // 14. Bottom: figures, switches, footer.
  const cpuText = el('span', { class: 'figure-value', text: '--' });
  const memoryText = el('span', { class: 'figure-value', text: '--' });
  const figures = el(
    'div',
    { class: 'figures', attrs: { role: 'group', 'aria-label': 'System readings' } },
    el('div', { class: 'figure' }, el('span', { class: 'figure-label', text: 'CPU' }), cpuText),
    el(
      'div',
      { class: 'figure' },
      el('span', { class: 'figure-label', text: 'Memory' }),
      memoryText,
    ),
  );
  const autoHideRow = createSwitch('auto-hide', 'Auto-hide menu button', 'autoHide');
  const cursorRow = createTile('cursor-reactions', 'Cursor', 'cursorReactions', 'cursor');
  const keyboardRow = createTile('keyboard-reactions', 'Keyboard', 'keyboardReactions', 'keyboard');
  const soundLevelRow = createTile('sound-level', 'Sound level', 'soundLevel', 'sound-level');
  const soundFrequencyRow = createTile(
    'sound-frequency',
    'Sound frequency',
    'soundFrequency',
    'sound-frequency',
  );
  type SensitivityKey =
    'soundSensitivity' | 'soundSensitivityObject' | 'soundSensitivityBackground';

  /**
   * One Sound sensitivity slider on the shared 0.25 to 2 track. The global one scales the audio
   * numbers; the two per layer sit on top of it for that layer's Sound pulse and Sound hue.
   */
  function createSensitivity(key: SensitivityKey, accessibleName?: string): SliderHandle {
    const slider = createSlider({
      label: 'Sound sensitivity',
      min: 0,
      max: SENSITIVITY_TRACK,
      step: 1,
      value: sensitivityToTrack(state[key]),
      format: (pos) => sensitivityText(sensitivityFromTrack(pos)),
      stops: [`${String(SOUND_SENSITIVITY_MIN)}×`, '1×', `${String(SOUND_SENSITIVITY_MAX)}×`],
      onInput: (pos) => {
        ctx.preview({ [key]: sensitivityFromTrack(pos) });
      },
      onChange: (pos) => {
        ctx.commit({ [key]: sensitivityFromTrack(pos) });
      },
    });
    if (accessibleName) slider.input.setAttribute('aria-label', accessibleName);
    slider.input.setAttribute('aria-valuetext', sensitivityText(state[key]));
    // Arrow keys move the saved value by one 0.05 step, and Page keys by 0.25, whatever the track
    // does under the thumb; Home and End take the native route to the two ends.
    slider.input.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const move = SENSITIVITY_KEY_MOVES[e.key];
      if (move === undefined) return;
      e.preventDefault();
      const now = store.get()[key];
      const next = sensitivityFromTrack(sensitivityToTrack(now + move));
      if (next !== now) ctx.commit({ [key]: next });
    });
    store.subscribe(
      (st) => st[key],
      (v) => {
        // A drag already sits on a track position that gives this value: leave the thumb there.
        if (sensitivityFromTrack(Number(slider.input.value)) !== v) {
          slider.setValue(sensitivityToTrack(v));
        }
        slider.setValueText(sensitivityText(v));
        slider.input.setAttribute('aria-valuetext', sensitivityText(v));
      },
    );
    return slider;
  }
  const soundSensitivity = createSensitivity('soundSensitivity');
  const soundSensitivityObject = createSensitivity(
    'soundSensitivityObject',
    'Sound sensitivity object colour',
  );
  const soundSensitivityBackground = createSensitivity(
    'soundSensitivityBackground',
    'Sound sensitivity background colour',
  );
  const soundStatus = el('p', { class: 'note live-status', attrs: { role: 'status' } });

  // Object effects: Swivel (the cube) and Wheel (the wheel shapes), the white dwarf, gravity and the bob.
  const cubeSpinRow = createTile('cube-spin', 'Swivel', 'cubeSpin', 'swivel');
  const wheelSpinRow = createTile('wheel-spin', 'Wheel', 'wheelSpin', 'wheel');
  const whiteDwarfRow = createTile('white-dwarf', 'White dwarf', 'whiteDwarf', 'white-dwarf');
  const liquidRow = createTile('liquid', 'Liquid', { finish: 'liquid' }, 'liquid');
  const stardustRow = createTile('stardust', 'Stardust', { finish: 'stardust' }, 'stardust');
  const finishNote = el('p', {
    class: 'note',
    text: 'Liquid and Stardust show the plain shape at this quality. They need High or above.',
  });
  finishNote.hidden = true;
  // The dust slider shows with Stardust and works at Ultra.
  const dustText = (v: number): string =>
    v < 50 ? 'Fewer, larger' : v > 50 ? 'More, finer' : 'Default';
  const dust = createSlider({
    label: 'Dust',
    className: 'slider-stops',
    min: 0,
    max: 100,
    step: DUST_DETAIL_STEP,
    value: state.dustDetail,
    stops: ['Larger', 'Finer'],
    format: dustText,
    onInput: (v) => {
      ctx.preview({ dustDetail: v });
    },
    onChange: (v) => {
      ctx.commit({ dustDetail: v });
    },
  });
  const dustNote = el('p', { class: 'note', text: 'Ultra only' });
  const gravityRow = createTile('gravity', 'Gravity', 'gravity', 'gravity');
  const floatingRow = createTile('floating', 'Floating', 'floating', 'floating');
  // Music: the bubble's switches, its corner and what the helper reports.
  const showBubbleRow = createSwitch('show-bubble', 'Show music bubble', 'showBubble');
  const bubbleAutoHideRow = createSwitch(
    'bubble-auto-hide',
    'Auto-hide music bubble',
    'bubbleAutoHide',
  );
  const mediaStatus = el('p', {
    class: 'note live-status position-status',
    attrs: { role: 'status' },
  });
  const bubblePosition = createPositionPicker({
    label: 'Position',
    aside: mediaStatus,
    items: (Object.keys(BUBBLE_POSITION_LABELS) as BubblePosition[]).map((id) => ({
      id,
      label: BUBBLE_POSITION_LABELS[id],
    })),
    value: state.bubblePosition,
    onChange: (id) => {
      ctx.commit({ bubblePosition: id });
    },
  });
  // Notifications: from HomeBase, shown as a toast at the top right.
  const notificationsRow = createSwitch(
    'notifications',
    'Show notifications',
    'notifications',
    'Show notifications',
  );
  notificationsRow.root.classList.add('switch-head');
  const notificationReactionsRow = createSwitch(
    'notification-reactions',
    'Notification reactions',
    'notificationReactions',
  );
  const notifyStatus = el('p', { class: 'note live-status', attrs: { role: 'status' } });
  const notifyCollapse = el(
    'div',
    { class: 'collapse' },
    el('div', { class: 'collapse-inner' }, notificationReactionsRow.root, notifyStatus),
  );
  // The Notifications section and its separator stay hidden until GET /api/notify says
  // available.
  const notificationsSection = el(
    'section',
    { class: 'section', attrs: { 'aria-labelledby': 'notifications-heading' } },
    el(
      'div',
      { class: 'section-head' },
      el('h3', {
        class: 'section-title',
        text: 'Notifications',
        attrs: { id: 'notifications-heading' },
      }),
      notificationsRow.root,
    ),
    notifyCollapse,
  );
  const notificationsSeparator = el('hr', { class: 'separator' });
  notificationsSection.hidden = true;
  notificationsSeparator.hidden = true;
  // The rest of the Music group collapses while the bubble is off.
  const musicCollapse = el(
    'div',
    { class: 'collapse' },
    el('div', { class: 'collapse-inner' }, bubbleAutoHideRow.root, bubblePosition.root),
  );
  // Updates (the desktop app only): a pill by the version, two dialogs and the switch for the
  // daily check. The pill's manual check works whatever the switch says.
  const updateCheckRow = createSwitch('update-check', 'Check for updates daily', 'updateCheck');
  updateCheckRow.root.hidden = !state.updateSupported;
  // App mode (the desktop app only): the window, or the wallpaper behind the desktop icons.
  const appModeRow = createSegmented<AppMode>({
    label: 'App mode',
    items: [
      { id: 'window', label: 'Window' },
      { id: 'background', label: 'Background' },
    ],
    value: state.appMode,
    onChange: (mode) => {
      ctx.app?.setMode(mode);
    },
  });
  appModeRow.root.hidden = !state.appAvailable;
  const openSettings = ctx.app?.openSettings ?? null;
  const allSettingsButton = el('button', {
    class: 'wide-btn',
    text: 'All settings',
    attrs: { type: 'button' },
  });
  allSettingsButton.hidden = !state.appAvailable || openSettings === null;
  allSettingsButton.addEventListener('click', () => {
    openSettings?.();
  });
  // Background mode switches (shown in the settings window).
  const bgPauseFullscreenRow = createSwitch(
    'bg-pause-fullscreen',
    'Pause while a full-screen app or game runs',
    'bgPauseFullscreen',
  );
  const bgPauseBatteryRow = createSwitch('bg-pause-battery', 'Pause on battery', 'bgPauseBattery');
  const bgSlowCoveredRow = createSwitch(
    'bg-slow-covered',
    'Slow down when windows cover the desktop',
    'bgSlowCovered',
  );
  const updatePillLabel = el('span', { class: 'update-pill-label' });
  const updatePill = el(
    'button',
    { class: 'update-pill', attrs: { type: 'button', 'aria-haspopup': 'dialog' } },
    updatePillLabel,
  );
  // Shown instead of a check when this build cannot update itself (no backend call is made).
  const updateNotice = el('p', {
    class: 'update-notice',
    attrs: { role: 'status', id: 'update-notice' },
  });
  updateNotice.hidden = true;
  let updateNoticeTimer: ReturnType<typeof setTimeout> | undefined;
  const clearUpdateNotice = (): void => {
    clearTimeout(updateNoticeTimer);
    updateNotice.hidden = true;
    updateNotice.textContent = '';
  };
  const updateDialog = createUpdateDialog({
    store,
    actions: ctx.updates,
    fallback: closeButton,
  });
  const whatsNewDialog = createWhatsNewDialog({
    store,
    version: ctx.version,
    seen: () => {
      ctx.updates.seen();
    },
  });
  // Screen awake: a switch drawn as a pill with a dot.
  const wakeDot = el('span', { class: 'wake-dot', attrs: { 'aria-hidden': 'true' } });
  const wakeLabel = el('span', { class: 'wake-label' });
  const wakePill = el(
    'button',
    {
      class: 'wake-pill',
      attrs: { type: 'button', role: 'switch', 'aria-checked': String(state.screenAwake) },
    },
    wakeDot,
    wakeLabel,
  );
  const fullscreenNote = el('p', { class: 'note', attrs: { role: 'status' } });
  fullscreenNote.hidden = true;
  const footer = el(
    'footer',
    { class: 'panel-footer' },
    wakePill,
    el(
      'span',
      { class: 'footer-right' },
      updatePill,
      el('span', { class: 'footer-version', text: `v${ctx.version}` }),
    ),
    updateNotice,
  );

  const group = (title: string, headingId: string, ...children: Node[]): HTMLElement =>
    el(
      'section',
      { class: 'section', attrs: { 'aria-labelledby': headingId } },
      el(
        'div',
        { class: 'section-head' },
        el('h3', { class: 'section-title', text: title, attrs: { id: headingId } }),
      ),
      ...children,
    );
  const effectGrid = (label: string, columns: 2 | 3, ...tiles: EffectTile[]): HTMLElement =>
    el(
      'div',
      {
        class: columns === 2 ? 'effect-grid is-two' : 'effect-grid',
        attrs: { role: 'group', 'aria-label': label },
      },
      ...tiles.map((t) => t.root),
    );
  const half = (target: 'object' | 'background', ...children: Node[]): HTMLElement =>
    el(
      'div',
      { class: `half for-${target}` },
      el('div', { class: 'group-title', text: target === 'object' ? 'Object' : 'Background' }),
      ...children,
    );

  // Shape: the object and its size. They fold away while it is hidden.
  const objectCollapse = el(
    'div',
    { class: 'collapse' },
    el('div', { class: 'collapse-inner' }, objectPicker.root, size.root),
  );
  const objectHiddenNote = el('p', {
    class: 'note',
    text: 'The object is hidden. Use the eye button to show it.',
  });
  objectHiddenNote.hidden = true;
  const shapeGroup = el(
    'section',
    { class: 'section', attrs: { 'aria-labelledby': 'shape-heading' } },
    objectHead,
    objectCollapse,
    objectHiddenNote,
  );
  const sceneGroup = group('Scene', 'scene-heading', backgroundPicker.root);
  const colourGroup = group('Colour', 'colour-heading', colour);
  // Motion holds each layer's speed and direction: Rotation (the object's spin direction) and the
  // background Direction.
  // Motion and Effects hold an Object half and a Background half. In the studio one switch shows
  // one half (a class on the pane, so the halves show together once the settings window moves them).
  const motionObjectHalf = half('object', objectMotion, rotation, objectColourMotion);
  const motionBackgroundHalf = half(
    'background',
    backgroundMotion,
    direction,
    backgroundColourMotion,
  );
  const motionGroup = group('Motion', 'motion-heading', motionObjectHalf, motionBackgroundHalf);
  const effectsObjectHalf = half(
    'object',
    effectGrid(
      'Object effects',
      3,
      breatheObjectRow,
      rainbowObjectRow,
      whiteDwarfRow,
      liquidRow,
      stardustRow,
      gravityRow,
      floatingRow,
      cubeSpinRow,
      wheelSpinRow,
      soundPulseObjectRow,
      soundHueObjectRow,
    ),
    finishNote,
    dust.root,
    dustNote,
    soundSensitivityObject.root,
  );
  const effectsBackgroundHalf = half(
    'background',
    effectGrid(
      'Background effects',
      3,
      enchantRow,
      breatheBackgroundRow,
      rainbowBackgroundRow,
      soundPulseBackgroundRow,
      soundHueBackgroundRow,
    ),
    enchantNote,
    soundSensitivityBackground.root,
  );
  const effectsGroup = group(
    'Effects',
    'effects-heading',
    effectsObjectHalf,
    effectsBackgroundHalf,
  );
  const reactionsGroup = group(
    'Reactions',
    'reactions-heading',
    effectGrid('Reactions', 2, cursorRow, keyboardRow, soundLevelRow, soundFrequencyRow),
    soundSensitivity.root,
    soundStatus,
  );
  const musicSection = el(
    'section',
    { class: 'section', attrs: { 'aria-labelledby': 'music-heading' } },
    el(
      'div',
      { class: 'section-head' },
      el('h3', { class: 'section-title', text: 'Music', attrs: { id: 'music-heading' } }),
    ),
    showBubbleRow.root,
    musicCollapse,
  );
  const performanceGroup = group(
    'Performance',
    'performance-heading',
    quality.root,
    qualityNote,
    richFps.root,
    richFpsNote,
    interval.root,
    figures,
  );
  const menuGroup = group(
    ctx.settingsWindow ? 'General' : 'Menu',
    'menu-heading',
    autoHideRow.root,
    appModeRow.root,
    updateCheckRow.root,
    allSettingsButton,
  );
  const backgroundModeGroup = group(
    'Background mode',
    'background-mode-heading',
    bgPauseFullscreenRow.root,
    bgPauseBatteryRow.root,
    bgSlowCoveredRow.root,
  );

  // The studio: a side list of sections and one pane at a time. Each pane holds the group (or
  // groups) the settings window also shows; the target switch of Motion and Effects belongs to the
  // pane only.
  const STUDIO: readonly {
    readonly id: StudioSection;
    readonly label: string;
    readonly about: string;
  }[] = [
    { id: 'shape', label: 'Shape', about: '' },
    { id: 'scene', label: 'Scene', about: 'Choose what stands behind the object.' },
    { id: 'colour', label: 'Colour', about: 'Set the colours of the object and the background.' },
    {
      id: 'motion',
      label: 'Motion',
      about: 'How fast the object, the background and their colours move.',
    },
    {
      id: 'effects',
      label: 'Effects',
      about: 'Effects for the object or the background.',
    },
    {
      id: 'reactions',
      label: 'Reactions',
      about: 'What the picture reacts to.',
    },
    { id: 'sound', label: 'Music bubble', about: 'The music bubble.' },
    { id: 'advanced', label: 'Advanced', about: 'The app, performance and notifications.' },
  ];
  const panes = new Map<StudioSection, HTMLElement>();
  const makePane = (id: StudioSection, ...children: Node[]): HTMLElement => {
    const about = STUDIO.find((x) => x.id === id)?.about ?? '';
    const pane = el(
      'div',
      { class: 'studio-pane', attrs: { id: `studio-${id}`, 'data-section': id } },
      ...(about === '' ? [] : [el('p', { class: 'studio-about', text: about })]),
      ...children,
    );
    pane.hidden = true;
    panes.set(id, pane);
    return pane;
  };
  type Target = 'object' | 'background';
  /** The Object | Background switch of a pane. One half shows; the other waits behind a class. */
  const createTargetSwitch = (
    label: string,
    pane: HTMLElement,
  ): { readonly root: HTMLElement; setObjectOff(off: boolean): void } => {
    let current: Target = 'object';
    pane.dataset.target = current;
    const set = (next: Target): void => {
      if (next === current) return;
      endTry(true);
      current = next;
      pane.dataset.target = next;
      seg.setValue(next);
    };
    const seg = createSegmented<Target>({
      label,
      items: [
        { id: 'object', label: 'Object' },
        { id: 'background', label: 'Background' },
      ],
      value: current,
      onChange: set,
    });
    return {
      root: seg.root,
      setObjectOff: (off) => {
        seg.setDisabled('object', off, 'The object is hidden');
        if (off) set('background');
      },
    };
  };
  const motionPane = makePane('motion');
  const motionTarget = createTargetSwitch('Motion for', motionPane);
  motionPane.append(motionTarget.root, motionGroup);
  const effectsPane = makePane('effects');
  const effectsTarget = createTargetSwitch('Effects for', effectsPane);
  effectsPane.append(effectsTarget.root, effectsGroup);
  let homeEntries: LookEntry[] = [];
  // Save as new preset: the last row of every Customise section. It only adds a preset from the
  // settings as they are now (they are saved as they change); it applies nothing.
  const nameInput = el('input', {
    class: 'text-input',
    attrs: {
      type: 'text',
      id: 'look-name',
      'aria-label': 'Preset name',
      maxlength: String(LOOK_NAME_MAX),
      autocomplete: 'off',
      placeholder: 'Name this preset',
    },
  });
  const nameSaveButton = el('button', {
    class: 'wide-btn look-save-btn',
    text: 'Save',
    attrs: { type: 'button' },
  });
  const saveRow = el('div', { class: 'look-save' }, nameInput, nameSaveButton);
  saveRow.hidden = true;
  const saveStatus = el('p', { class: 'note save-status', attrs: { role: 'status' } });
  // The row under the header shows while the field is open or a status line has text.
  const syncSaveRow = (): void => {
    savePresetRow.hidden = saveRow.hidden && saveStatus.textContent === '';
  };
  const setSaveStatus = (text: string): void => {
    saveStatus.textContent = text;
    syncSaveRow();
  };
  const closeSave = (focusOpen: boolean, clearStatus = true): void => {
    saveRow.hidden = true;
    nameInput.value = '';
    saveOpenButton.setAttribute('aria-expanded', 'false');
    if (clearStatus) saveStatus.textContent = '';
    syncSaveRow();
    if (focusOpen) saveOpenButton.focus({ preventScroll: true });
  };
  // "Save as new preset" is off while the settings equal a saved preset. It follows the look
  // selector and the list reloads (markHomeActive), with no extra storage reads.
  function syncSaveAllowed(active: string | null): void {
    const entry = active === null ? undefined : homeEntries.find((e) => e.id === active);
    const saved = active !== null;
    saveOpenButton.disabled = saved;
    if (saved) {
      saveOpenButton.title = `This look is already saved as ${entry?.name ?? 'a preset'}`;
      if (!saveRow.hidden) closeSave(false);
    } else {
      saveOpenButton.removeAttribute('title');
    }
  }
  const fullText = `You can keep ${String(LOOKS_MAX)} presets. Delete one to save another.`;
  saveOpenButton.addEventListener('click', () => {
    // A second click while the name field is open closes it.
    if (!saveRow.hidden) {
      closeSave(true);
      return;
    }
    // The list is read again: another window may have changed it.
    homeEntries = listLooks();
    markHomeActive();
    if (saveOpenButton.disabled) return;
    if (homeEntries.length >= LOOKS_MAX) {
      setSaveStatus(fullText);
      return;
    }
    saveStatus.textContent = '';
    saveRow.hidden = false;
    syncSaveRow();
    saveOpenButton.setAttribute('aria-expanded', 'true');
    nameInput.focus({ preventScroll: true });
  });
  const saveCurrentLook = (): void => {
    const out = saveLook(homeEntries, nameInput.value, lookOf(store.get()));
    switch (out.status) {
      case 'saved':
        // The Home grid is drawn from the list the next time Home shows.
        homeEntries = out.entries;
        markHomeActive();
        closeSave(true, false);
        setSaveStatus(`Saved as ${out.entry.name}.`);
        break;
      case 'name':
        setSaveStatus('Type a name first.');
        break;
      case 'full':
        setSaveStatus(fullText);
        break;
      case 'failed':
        setSaveStatus("The preset couldn't be saved.");
        break;
    }
  };
  nameSaveButton.addEventListener('click', saveCurrentLook);
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      saveCurrentLook();
    } else if (e.key === 'Escape') {
      // Cancels the name, not the menu.
      e.preventDefault();
      e.stopPropagation();
      closeSave(true);
    }
  });
  // The name row sits directly under the header, above the studio content.
  const savePresetRow = el('div', { class: 'save-preset' }, saveRow, saveStatus);
  savePresetRow.hidden = true;

  const studioContent = el(
    'div',
    { class: 'studio-content' },
    makePane('shape', shapeGroup),
    makePane('scene', sceneGroup),
    makePane('colour', colourGroup),
    motionPane,
    effectsPane,
    makePane('reactions', reactionsGroup),
    makePane('sound', musicSection),
    makePane('advanced', menuGroup, performanceGroup, notificationsSection),
    tryNote,
  );
  const navButtons = new Map<StudioSection, HTMLButtonElement>();
  const studioNav = el('nav', { class: 'studio-nav', attrs: { 'aria-label': 'Customise' } });
  for (const item of STUDIO) {
    const b = el('button', {
      class: 'studio-nav-item',
      text: item.label,
      attrs: { type: 'button', 'data-section': item.id },
    });
    b.addEventListener('click', () => {
      ctx.preview({ studioSection: item.id });
    });
    navButtons.set(item.id, b);
    studioNav.append(b);
  }
  const studioView = el(
    'section',
    { class: 'view view-studio', attrs: { id: 'view-studio', 'aria-label': 'Customise' } },
    savePresetRow,
    el('div', { class: 'studio' }, studioNav, studioContent),
  );
  studioView.hidden = true;

  // Home: the saved presets, Random, three quick sliders and Customise.
  let homeSignature = '';
  interface HomeCard {
    readonly card: HTMLElement;
    readonly button: HTMLElement;
    readonly live: HTMLCanvasElement;
  }
  const homeCards = new Map<string, HomeCard>();
  const lookGrid = el('div', {
    class: 'look-grid is-home',
    attrs: { role: 'list', 'aria-label': 'Presets' },
  });
  const lookEmpty = el('p', { class: 'note', text: 'No presets. Save one in Customise.' });
  lookEmpty.hidden = true;
  const homeVisible = (): boolean => {
    const s = store.get();
    return s.panelOpen && s.view === 'home';
  };
  /** Thumbnails only for the cards that show. A card that shows these fields already stays as it is. */
  const requestHomeLooks = (): void => {
    if (ctx.settingsWindow || !homeVisible()) return;
    for (const entry of homeEntries) ctx.thumbs.requestLook(entry.id, entry.look);
  };
  const markHomeActive = (): void => {
    const active = currentLookId(homeEntries, store.get());
    syncSaveAllowed(active);
    for (const [id, c] of homeCards) {
      const on = id === active;
      c.card.classList.toggle('is-active', on);
      c.button.setAttribute('aria-pressed', String(on));
    }
  };
  // The one card that shows its preset moving. Reduced motion and the settings window never do.
  const reduceMotionQuery =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
  let liveCard: HomeCard | null = null;
  const stopHomeLive = (): void => {
    const c = liveCard;
    if (!c) return;
    liveCard = null;
    ctx.thumbs.stopPreview();
    c.live.hidden = true;
    c.card.classList.remove('is-live');
  };
  const startHomeLive = (entry: LookEntry): void => {
    const c = homeCards.get(entry.id);
    if (!c || liveCard === c) return;
    if (ctx.settingsWindow || store.get().reducedMotion || reduceMotionQuery?.matches === true) {
      return;
    }
    stopHomeLive();
    liveCard = c;
    ctx.thumbs.startLookPreview(entry.look, c.live);
    c.live.hidden = false;
    c.card.classList.add('is-live');
  };
  /** Asks, then deletes the preset (the starters too) and writes the list. */
  const removeHomeLook = (entry: LookEntry): void => {
    void (async () => {
      stopHomeLive();
      const { answer } = await askConfirm({
        title: `Delete "${entry.name}"?`,
        text: ['The current look will stay as-is, and the preset will be permanently removed.'],
        buttons: [{ id: 'delete', label: 'Delete', kind: 'danger' }],
        host: menu,
      });
      if (answer !== 'delete') return;
      const at = homeEntries.findIndex((e) => e.id === entry.id);
      // Read again: the other window may have changed the list.
      const fresh = listLooks();
      const out = deleteLook(fresh, entry.id);
      if (out.status === 'failed') return;
      // Missing: another window deleted it first; show the list just read.
      renderLooks(out.status === 'deleted' ? out.entries : fresh);
      const next = homeEntries[Math.min(at, homeEntries.length - 1)];
      const target = next ? homeCards.get(next.id)?.button : customiseButton;
      target?.focus({ preventScroll: true });
    })();
  };
  const makeHomeCard = (entry: LookEntry): HTMLElement => {
    const canvas = ctx.thumbs.canvasFor('look', entry.id);
    canvas.classList.add('tile-image');
    canvas.setAttribute('aria-hidden', 'true');
    const live = el('canvas', { class: 'tile-live' });
    live.setAttribute('aria-hidden', 'true');
    live.hidden = true;
    const open = el(
      'button',
      { class: 'look-open', attrs: { type: 'button', 'aria-pressed': 'false' } },
      el('span', { class: 'look-thumb' }, canvas, live),
      el(
        'span',
        { class: 'look-label' },
        el('span', { class: 'look-check', attrs: { 'aria-hidden': 'true' } }, icon('check', 14)),
        el('span', { class: 'look-name', text: entry.name }),
      ),
    );
    open.addEventListener('click', () => {
      applyLook(ctx, entry);
      // The picker tiles stand in the colours of the look: they are due again.
      settleColour(ctx, 'both');
    });
    // Mouse and pen only (a touch tap just applies), and the keyboard focus ring.
    open.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'mouse' || e.pointerType === 'pen') startHomeLive(entry);
    });
    open.addEventListener('pointerleave', () => {
      if (!open.matches(':focus-visible')) stopHomeLive();
    });
    open.addEventListener('focus', () => {
      if (open.matches(':focus-visible')) startHomeLive(entry);
    });
    open.addEventListener('blur', stopHomeLive);
    const del = el(
      'button',
      {
        class: 'look-delete',
        attrs: { type: 'button', 'aria-label': `Delete ${entry.name}`, title: 'Delete' },
      },
      icon('close', 14),
    );
    del.addEventListener('click', () => {
      removeHomeLook(entry);
    });
    const card = el('div', { class: 'look-card', attrs: { role: 'listitem' } }, open, del);
    homeCards.set(entry.id, { card, button: open, live });
    return card;
  };
  /** Draws the grid for `entries`. The cards are rebuilt only when an id, a name or a look changed. */
  function renderLooks(entries: LookEntry[]): void {
    homeEntries = entries;
    const signature = entries.map((e) => `${e.id}\n${e.name}\n${lookKey(e.look)}`).join('\n\n');
    if (signature !== homeSignature) {
      homeSignature = signature;
      stopHomeLive();
      const keep = new Set(entries.map((e) => e.id));
      for (const id of homeCards.keys()) {
        if (!keep.has(id)) ctx.thumbs.forgetLook(id);
      }
      homeCards.clear();
      lookGrid.replaceChildren(...entries.map(makeHomeCard));
      lookEmpty.hidden = entries.length > 0;
    }
    markHomeActive();
    requestHomeLooks();
  }

  const surpriseButton = el('button', {
    class: 'wide-btn surprise-btn',
    text: 'Random',
    attrs: { type: 'button' },
  });
  const pickOther = <T extends { readonly id: string }>(list: readonly T[], current: string): T => {
    const others = list.filter((x) => x.id !== current);
    const from = others.length > 0 ? others : list;
    return from[Math.floor(Math.random() * from.length)] as T;
  };
  surpriseButton.addEventListener('click', () => {
    const s = store.get();
    ctx.commit({
      object: pickOther(OBJECTS, s.object).id,
      background: pickOther(BACKGROUNDS, s.background).id,
      objectHue: Math.floor(Math.random() * 361),
      backgroundHue: Math.floor(Math.random() * 361),
    });
    settleColour(ctx, 'both');
  });

  const customiseButton = el('button', {
    class: 'wide-btn customise-btn',
    text: 'Customise…',
    attrs: { type: 'button' },
  });
  // A small gear at the left of "Customise…" opens the studio on Advanced (not in the settings window).
  const advancedButton = iconButton('Advanced settings', 'settings', 'advanced-btn');
  advancedButton.hidden = ctx.settingsWindow;
  let enteredByGear = false;
  const homeView = el(
    'section',
    { class: 'view view-home', attrs: { id: 'view-home', 'aria-label': 'Home' } },
    el(
      'section',
      { class: 'section', attrs: { 'aria-labelledby': 'looks-heading' } },
      el(
        'div',
        { class: 'section-head' },
        el('h2', { class: 'section-title', text: 'Presets', attrs: { id: 'looks-heading' } }),
      ),
      lookGrid,
      lookEmpty,
      el('div', { class: 'home-actions' }, surpriseButton),
    ),
    el('hr', { class: 'separator' }),
    el(
      'section',
      { class: 'section', attrs: { 'aria-labelledby': 'quick-heading' } },
      el(
        'div',
        { class: 'section-head' },
        el('h2', { class: 'section-title', text: 'Quick changes', attrs: { id: 'quick-heading' } }),
      ),
      homeSpeed,
      homeHue.root,
      homeStrength.root,
    ),
    el('div', { class: 'customise-row' }, advancedButton, customiseButton),
  );

  const panelScroll = el(
    'div',
    { class: 'panel-scroll' },
    el('div', { class: 'views' }, homeView, studioView),
    el('div', { class: 'panel-bottom' }, fullscreenNote, footer),
  );
  const panel = el(
    'aside',
    { class: 'panel', attrs: { id: 'panel', 'aria-label': 'Menu', inert: '' } },
    header,
    el('hr', { class: 'separator' }),
    panelScroll,
  );

  const burger = iconButton('Open menu', 'burger', 'burger');
  burger.setAttribute('aria-expanded', 'false');
  burger.setAttribute('aria-controls', 'panel');
  // The dialog lives inside the menu, so a click in it is not a click outside the panel.
  const menu = el(
    'div',
    { class: 'menu', attrs: { 'data-menu': '' } },
    burger,
    panel,
    updateDialog.root,
    whatsNewDialog.root,
  );

  closeButton.addEventListener('click', () => {
    ctx.setPanelOpen(false);
  });
  burger.addEventListener('click', () => {
    ctx.setPanelOpen(true);
  });
  fullscreenButton.addEventListener('click', () => {
    ctx.toggleFullscreen();
  });
  customiseButton.addEventListener('click', () => {
    enteredByGear = false;
    ctx.preview({ view: 'studio' });
  });
  advancedButton.addEventListener('click', () => {
    enteredByGear = true;
    ctx.preview({ studioSection: 'advanced', view: 'studio' });
  });
  backButton.addEventListener('click', () => {
    ctx.preview({ view: 'home' });
  });

  // Images for the two pickers are asked for when their section shows, not when the menu opens.
  let objectImagesStale = false;
  let backgroundImagesStale = false;
  /** Brings the studio to the section in the state: the pane, the nav and what the pane needs. */
  const showSection = (): void => {
    const s = store.get();
    for (const [id, pane] of panes) pane.hidden = id !== s.studioSection;
    for (const [id, b] of navButtons) {
      if (id === s.studioSection) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    }
    if (s.view !== 'studio') return;
    if (s.studioSection === 'shape') {
      // The picker measures its arrows, which needs the pane to be visible.
      objectPicker.layout();
      if (objectImagesStale && s.panelOpen) {
        objectImagesStale = false;
        objectPicker.refreshImages();
      }
    } else if (s.studioSection === 'scene' && backgroundImagesStale && s.panelOpen) {
      backgroundImagesStale = false;
      backgroundPicker.refreshImages();
    }
  };

  // State to the panel. Each subscription fires only when its slice changed.
  let focusOnViewChange = true;
  store.subscribe(
    (s) => s.panelOpen,
    (open) => {
      panel.classList.toggle('is-open', open);
      if (!open) clearUpdateNotice();
      menu.classList.toggle('is-open', open);
      panel.toggleAttribute('inert', !open);
      burger.setAttribute('aria-expanded', String(open));
      if (open) {
        // Opening always lands on Home, with the saved looks read once for this visit.
        closeSave(false);
        stopHomeLive();
        if (!ctx.settingsWindow) renderLooks(listLooks());
        focusOnViewChange = false;
        ctx.preview({ view: 'home' });
        focusOnViewChange = true;
        panelScroll.scrollTop = 0;
      } else {
        // A try that is still open goes back to the saved value.
        endTry(true);
      }
    },
  );
  store.subscribe(
    (s) => s.view,
    (view, previous) => {
      endTry(true);
      panel.classList.toggle('is-studio', view === 'studio');
      panel.classList.toggle('is-sub', view !== 'home');
      homeView.hidden = view !== 'home';
      studioView.hidden = view !== 'studio';
      brand.hidden = view !== 'home';
      studioTitle.hidden = view === 'home';
      headerActions.hidden = view !== 'home';
      saveOpenButton.hidden = view !== 'studio';
      // The save field closes and its status clears when the view changes.
      if (view !== 'studio') closeSave(false);
      backButton.hidden = view === 'home';
      showSection();
      // A preset saved in Customise shows its card when Home shows again (nothing changes if not).
      if (view === 'home' && !ctx.settingsWindow) renderLooks(homeEntries);
      requestHomeLooks();
      if (view === previous) return;
      panelScroll.scrollTop = 0;
      // The control that was pressed has gone: the focus goes to the one that took its place.
      if (focusOnViewChange && store.get().panelOpen) {
        const target =
          view === 'studio'
            ? navButtons.get(store.get().studioSection)
            : enteredByGear && !advancedButton.hidden
              ? advancedButton
              : customiseButton;
        target?.focus({ preventScroll: true });
      }
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.studioSection,
    () => {
      endTry(true);
      showSection();
      panelScroll.scrollTop = 0;
    },
    { immediate: true },
  );
  // The saved looks: the card of the look the settings hold shows as pressed. The selector
  // compares the look's fields and builds no text, so other changes cost a short loop.
  store.subscribe(createLookVersion(), markHomeActive);
  store.subscribe(
    (s) => s.object,
    (id) => {
      objectPicker.select(id);
      const entry = OBJECTS.find((o) => o.id === id);
      cubeSpinRow.root.hidden = entry?.turn !== 'swivel';
      wheelSpinRow.root.hidden = entry?.turn !== 'wheel';
      const floats = entry?.floats ?? false;
      floatingRow.input.disabled = !floats;
      floatingRow.root.classList.toggle('is-disabled', !floats);
      floatingRow.root.title = floats ? '' : 'The Mobius strip moves on its own';
    },
    { immediate: true },
  );
  // The direction button and the motion read the same answer: `canSpin`.
  store.subscribe(
    (s) => `${s.object}|${String(s.cubeSpin)}|${String(s.wheelSpin)}`,
    () => {
      const s = store.get();
      const entry = OBJECTS.find((o) => o.id === s.object);
      const spins = entry ? canSpin(entry, s) : false;
      rotation.disabled = !spins;
      rotation.title = spins ? 'Switch the direction' : 'This object does not turn';
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.colourLayer,
    (layer) => {
      colourLayer.setValue(layer);
    },
  );
  // Each Colour speed shows only while its layer's Breathe or Rainbow is on.
  store.subscribe(
    (s) => s.breatheObject || s.rainbowObject,
    (on) => {
      objectColourMotion.hidden = !on;
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.bubblePosition,
    (position) => {
      bubblePosition.setValue(position);
    },
  );
  // The other Music controls fold away with the Show switch; inert takes them out of the tab order.
  store.subscribe(
    (s) => s.showBubble,
    (on) => {
      musicCollapse.classList.toggle('is-collapsed', !on);
      musicCollapse.toggleAttribute('inert', !on);
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => `${String(s.mediaAvailable)}|${String(s.mediaActive)}|${s.mediaApp ?? ''}`,
    () => {
      const s = store.get();
      mediaStatus.textContent = !s.mediaAvailable
        ? 'Music info is not available on this system.'
        : !s.mediaActive
          ? 'Nothing playing'
          : s.mediaApp
            ? `Playing from ${s.mediaApp}`
            : 'Playing';
    },
    { immediate: true },
  );
  // The notification controls fold away with the Show switch, like Music.
  store.subscribe(
    (s) => s.notifications,
    (on) => {
      notifyCollapse.classList.toggle('is-collapsed', !on);
      notifyCollapse.toggleAttribute('inert', !on);
    },
    { immediate: true },
  );
  // Hidden sections leave the tab order. The saved setting is never changed.
  store.subscribe(
    (s) => s.notifyAvailable,
    (available) => {
      notificationsSection.hidden = !available;
      notificationsSeparator.hidden = !available;
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => `${String(s.notifications)}|${String(s.notifyConnected)}`,
    () => {
      const s = store.get();
      notifyStatus.textContent = !s.notifications
        ? 'Off'
        : s.notifyConnected
          ? 'Connected'
          : 'Waiting for HomeBase';
    },
    { immediate: true },
  );
  // The sound switches need audio from the helper. They are disabled, with the reason, without it.
  const soundRows = [
    soundLevelRow,
    soundFrequencyRow,
    soundSensitivity,
    soundSensitivityObject,
    soundSensitivityBackground,
    soundPulseObjectRow,
    soundHueObjectRow,
    soundPulseBackgroundRow,
    soundHueBackgroundRow,
  ];
  store.subscribe(
    (s) =>
      `${String(s.soundAvailable)}|${String(s.soundReason)}|${String(s.soundListening)}|${s.level}|${String(wantsSound(s))}`,
    () => {
      const s = store.get();
      const off = !s.soundAvailable;
      const reason =
        s.soundReason === 'needs-permission'
          ? 'Needs System Audio Recording permission'
          : s.soundReason === 'needs-swiftc'
            ? 'Needs Xcode command line tools'
            : 'Not available on this system';
      // Low quality stops the audio stream, so the sound controls grey out with it. This is
      // display only: the saved values are not touched and come back as they were. A missing
      // helper is the more basic reason and is shown first.
      const low = s.level === 'low';
      const title = off ? reason : low ? 'Sound is paused at Low quality' : '';
      for (const row of soundRows) {
        row.input.disabled = off || low;
        row.root.classList.toggle('is-disabled', off || low);
        row.root.title = title;
      }
      // "Off" says nothing useful: the line shows when sound is wanted or why it can't be.
      soundStatus.hidden = !off && !wantsSound(s);
      soundStatus.textContent = off
        ? reason
        : !wantsSound(s)
          ? 'Off'
          : s.level === 'low'
            ? 'Paused at Low quality'
            : s.soundListening
              ? 'Listening'
              : 'Starting';
    },
    { immediate: true },
  );
  // The global Sound sensitivity shows only while Sound level or Sound frequency is on.
  store.subscribe(
    (s) => s.soundLevel || s.soundFrequency,
    (on) => {
      soundSensitivity.setHidden(!on);
    },
    { immediate: true },
  );
  // Each layer's Sound sensitivity shows only while its Sound pulse or Sound hue is on.
  store.subscribe(
    (s) => s.soundPulseObject || s.soundHueObject,
    (on) => {
      soundSensitivityObject.setHidden(!on);
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.soundPulseBackground || s.soundHueBackground,
    (on) => {
      soundSensitivityBackground.setHidden(!on);
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.breatheBackground || s.rainbowBackground,
    (on) => {
      backgroundColourMotion.hidden = !on;
    },
    { immediate: true },
  );
  // Gravity runs at High, Max and Ultra only. The switch stays free; the hint says why nothing shows.
  store.subscribe(
    (s) => s.level === 'low' || s.level === 'medium',
    (short) => {
      gravityRow.root.title = short ? 'Gravity runs at High, Max and Ultra quality' : '';
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.background,
    (id) => {
      backgroundPicker.select(id);
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.hidden,
    (hidden) => {
      const label = hidden ? 'Show object' : 'Hide object';
      for (const b of visibilityButtons) {
        b.setAttribute('aria-label', label);
        b.title = label;
        setIcon(b, hidden ? 'eye' : 'eye-off');
      }
      // Hidden controls leave the tab order; the collapse itself is a CSS transition.
      objectCollapse.classList.toggle('is-collapsed', hidden);
      objectCollapse.toggleAttribute('inert', hidden);
      objectHiddenNote.hidden = !hidden;
      motionObjectHalf.hidden = hidden;
      effectsObjectHalf.hidden = hidden;
      motionTarget.setObjectOff(hidden);
      effectsTarget.setObjectOff(hidden);
    },
    { immediate: true },
  );
  // The colour controls follow the layer rules. Hiding the object takes Object and Both away, and
  // the layer follows a Rainbow that was just turned on. Runtime only: nothing
  // is saved.
  let seenHidden = false;
  let seenRainbowObject = state.rainbowObject;
  let seenRainbowBackground = state.rainbowBackground;
  store.subscribe(
    (s) =>
      (s.rainbowObject ? 1 : 0) |
      (s.rainbowBackground ? 2 : 0) |
      (s.hidden ? 4 : 0) |
      (layerIndex(s.colourLayer) << 3),
    () => {
      const s = store.get();
      const hiddenChanged = s.hidden !== seenHidden;
      const rainbowTurnedOn =
        (s.rainbowObject && !seenRainbowObject) || (s.rainbowBackground && !seenRainbowBackground);
      seenHidden = s.hidden;
      seenRainbowObject = s.rainbowObject;
      seenRainbowBackground = s.rainbowBackground;
      let layer = s.colourLayer;
      if (hiddenChanged) {
        if (s.hidden) {
          // Background only while hidden; the earlier choice comes back on show.
          layerBeforeHide = layer;
          layer = 'background';
        } else if (layerBeforeHide !== null) {
          layer = layerBeforeHide;
          layerBeforeHide = null;
        }
      }
      if (rainbowTurnedOn && layer !== 'both') layer = layerAfterRainbow(layer, s);
      if (layer !== s.colourLayer) ctx.preview({ colourLayer: layer });

      const hiddenReason = 'The object is hidden';
      colourLayer.setDisabled('object', s.hidden, hiddenReason);
      colourLayer.setDisabled('both', s.hidden, hiddenReason);
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.size,
    (v) => {
      size.setValue(v);
      size.setValueText(`${String(Math.round(v * 100))}%`);
    },
  );
  // Home's Colour shows the object's hue (both layers move together).
  store.subscribe(
    (s) => s.objectHue,
    (v) => {
      homeHue.setValue(v);
      homeHue.setValueText(`${String(Math.round(v))}°`);
    },
  );
  // Nothing to set while both layers run the rainbow: Colour is hidden until one stops.
  store.subscribe(
    (s) => s.rainbowObject && s.rainbowBackground,
    (both) => {
      homeHue.root.hidden = both;
    },
    { immediate: true },
  );
  // Home's Strength shows the object's strength (both layers move together).
  store.subscribe(
    (s) => s.objectStrength,
    (v) => {
      homeStrength.setValue(v);
      homeStrength.setValueText(`${String(Math.round(v))}%`);
    },
  );
  // The colour controls show the layer that is selected.
  store.subscribe(
    (s) => {
      const v = layerValues(s, s.colourLayer);
      return `${s.colourLayer}|${String(v.hue)}|${String(v.strength)}|${String(s.backgroundHue)}|${String(s.backgroundStrength)}`;
    },
    () => {
      const s = store.get();
      const v = layerValues(s, s.colourLayer);
      hue.setValue(v.hue);
      hue.setValueText(`${String(Math.round(v.hue))}°`);
      strength.setValue(v.strength);
      strength.setValueText(`${String(Math.round(v.strength))}%`);
      for (const [id, b] of presetButtons) {
        const p = PRESETS[id];
        const pressed =
          p.hue === v.hue &&
          p.strength === v.strength &&
          (s.colourLayer !== 'both' ||
            (p.hue === s.backgroundHue && p.strength === s.backgroundStrength));
        b.setAttribute('aria-pressed', String(pressed));
      }
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => `${s.background}|${s.backgroundDirection}`,
    () => {
      const s = store.get();
      const labels = findBackground(s.background).direction;
      direction.disabled = !labels;
      direction.title = labels ? 'Switch the direction' : 'This background has no direction';
      directionText.textContent = labels ? labels[s.backgroundDirection] : '';
      direction.setAttribute(
        'aria-label',
        labels ? `Direction: ${labels[s.backgroundDirection]}` : 'Direction',
      );
      direction.classList.toggle(
        'is-ccw',
        labels !== undefined && s.backgroundDirection === 'reverse',
      );
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => `${s.spin}|${s.object}`,
    () => {
      const s = store.get();
      const entry = OBJECTS.find((o) => o.id === s.object) ?? OBJECTS[0];
      const labels = entry?.spinLabels;
      const name = entry?.spinName ?? 'Wheel';
      const value = (s.spin === 'cw' ? labels?.[0] : labels?.[1]) ?? '';
      rotationLabel.textContent = name;
      rotationText.textContent = value;
      rotation.setAttribute('aria-label', `${name}: ${value}`);
      rotation.classList.toggle('is-ccw', s.spin === 'ccw');
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => `${s.quality}|${s.level}|${String(s.maxAllowed)}|${String(s.maxDegraded)}`,
    () => {
      const s = store.get();
      const index = QUALITY_IDS.indexOf(s.quality);
      lastQualityIndex = index;
      quality.setValue(index);
      const levelLabel = QUALITY_LABELS[s.level] ?? s.level;
      quality.setValueText(
        s.quality === 'auto' ? `Auto (${levelLabel})` : (QUALITY_LABELS[s.quality] ?? s.quality),
      );
      if (s.quality === 'ultra') quality.valueText.replaceChildren(glitchText('Ultra'));
      for (const id of ['ultra', 'max'] as const) {
        const stop = quality.stopLabels[QUALITY_IDS.indexOf(id)];
        stop?.classList.toggle('is-disabled', !s.maxAllowed);
        if (stop) {
          stop.title = s.maxAllowed ? '' : `${QUALITY_LABELS[id] ?? id} needs mains power`;
        }
      }
      qualityNote.hidden = !s.maxDegraded;
      const asked = QUALITY_LABELS[s.quality] ?? s.quality;
      qualityNote.textContent = s.maxDegraded
        ? s.power === 'battery'
          ? `${asked} needs mains power. Running High on battery.`
          : `${asked} needs confirmed mains power. Running High until it is known.`
        : '';
    },
    { immediate: true },
  );
  // Below High, Enchant and the finishes show plain. The settings window has no scene and so no
  // level in use, so a saved Medium or Low counts too.
  const belowRich = (s: Readonly<AppState>): boolean =>
    richMode(s.level) === 'classic' || s.quality === 'medium' || s.quality === 'low';
  store.subscribe(
    (s) => s.finish !== 'none' && belowRich(s),
    (plain) => {
      finishNote.hidden = !plain;
    },
    { immediate: true },
  );
  // The dust slider: shown with Stardust, working where Ultra is the level in use (the settings
  // window has no level in use, so there a saved Ultra counts).
  store.subscribe(
    (s) => `${s.finish}|${s.quality}|${s.level}|${String(s.dustDetail)}`,
    () => {
      const s = store.get();
      const shown = s.finish === 'stardust';
      const ultra = ctx.settingsWindow ? s.quality === 'ultra' : s.level === 'ultra';
      dust.setHidden(!shown);
      dustNote.hidden = !shown || ultra;
      dust.setDisabled(!ultra);
      dust.setValue(s.dustDetail);
      dust.setValueText(dustText(s.dustDetail));
      dust.input.setAttribute(
        'aria-valuetext',
        `${String(s.dustDetail)} of 100, ${dustText(s.dustDetail)}`,
      );
    },
    { immediate: true },
  );
  // 60 frames for Enchant and the finishes: only Max and Ultra draw the full version.
  store.subscribe(
    (s) => `${String(s.richFps)}|${s.quality}|${s.level}`,
    () => {
      const s = store.get();
      const can = ctx.settingsWindow
        ? s.quality === 'auto' || s.quality === 'max' || s.quality === 'ultra'
        : richMode(s.level) === 'full';
      richFps.input.checked = s.richFps === 60;
      richFps.input.disabled = !can;
      richFps.root.classList.toggle('is-disabled', !can);
      richFpsNote.hidden = can;
    },
    { immediate: true },
  );
  // Enchant: greyed, with the reason, on a background without it (the saved value stays). Where
  // it applies, a note says when the level shows the plain background. Never both.
  store.subscribe(
    (s) =>
      !findBackground(s.background).enchanted
        ? enchantOnlyText
        : drawsEnchanted(s.background, s.enchant) && belowRich(s)
          ? 'Enchant shows the plain background at this quality. It needs High or above.'
          : '',
    (text) => {
      enchantNote.textContent = text;
      enchantNote.hidden = text === '';
      const off = text === enchantOnlyText;
      enchantRow.input.disabled = off;
      enchantRow.root.classList.toggle('is-disabled', off);
      enchantRow.root.title = off ? enchantOnlyText : '';
      // A try left open on a tile that just greyed out (the tray changed the background).
      if (off && trying?.tile === enchantRow) endTry(true);
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.interval,
    (v) => {
      interval.setValue(INTERVALS.indexOf(v));
      interval.setValueText(`${String(v)} s`);
    },
    { immediate: true },
  );
  // The interval controls show only in Auto. The saved interval still applies in manual modes.
  store.subscribe(
    (s) => s.quality === 'auto',
    (auto) => {
      interval.setHidden(!auto);
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.cpu,
    (v) => {
      cpuText.textContent = v === null ? '--' : `${String(Math.round(v))}%`;
    },
  );
  store.subscribe(
    (s) => s.memory,
    (v) => {
      memoryText.textContent = v === null ? '--' : `${String(Math.round(v))}%`;
    },
  );
  // The screen-awake pill. The setting decides the look; a lock that cannot be held says so.
  store.subscribe(
    (s) => `${String(s.screenAwake)}|${s.wake}|${s.wakeNote}`,
    () => {
      const s = store.get();
      const held = s.wake === 'on' || s.wake === 'pending';
      const look = !s.screenAwake ? 'off' : held ? 'on' : 'unavailable';
      wakePill.className = `wake-pill is-${look}`;
      wakePill.setAttribute('aria-checked', String(s.screenAwake));
      wakeLabel.textContent =
        look === 'on'
          ? 'Screen awake'
          : look === 'off'
            ? 'Screen can sleep'
            : 'Screen awake unavailable';
      wakePill.title =
        s.wakeNote ||
        (s.screenAwake ? 'Click to let the screen sleep' : 'Click to keep the screen awake');
    },
    { immediate: true },
  );
  wakePill.addEventListener('click', () => {
    ctx.commit({ screenAwake: !store.get().screenAwake });
  });
  store.subscribe(
    (s) => s.updateSupported,
    (supported) => {
      updateCheckRow.root.hidden = !supported;
      if (supported) clearUpdateNotice();
    },
  );
  store.subscribe(
    (s) => s.appAvailable,
    (available) => {
      appModeRow.root.hidden = !available;
      allSettingsButton.hidden = !available || openSettings === null;
    },
  );
  store.subscribe(
    (s) => s.appMode,
    (mode) => {
      appModeRow.setValue(mode);
    },
  );
  type PillKind =
    | 'check'
    | 'checking'
    | 'uptodate'
    | 'failed'
    | 'ready'
    | 'downloading'
    | 'deferred'
    | 'installing';
  const pillKind = (s: Readonly<AppState>): PillKind => {
    const quiet = s.updateState === 'idle' || s.updateState === 'none' || s.updateState === 'error';
    if (quiet && s.updateFlash === 'uptodate') return 'uptodate';
    if (quiet && s.updateFlash === 'failed') return 'failed';
    switch (s.updateState) {
      case 'checking':
        return 'checking';
      case 'available':
        return 'ready';
      case 'ready':
        return s.updateCountdown === null ? 'ready' : 'installing';
      case 'downloading':
        return 'downloading';
      case 'deferred':
        return 'deferred';
      case 'installing':
        return 'installing';
      default:
        return 'check';
    }
  };
  const PILL_ICONS: Readonly<Record<PillKind, IconName | null>> = {
    check: 'refresh',
    checking: 'refresh',
    uptodate: 'check',
    failed: 'alert',
    ready: 'arrow-down',
    downloading: null,
    deferred: 'clock',
    installing: null,
  };
  const PILL_LABELS: Readonly<Record<PillKind, string>> = {
    check: 'Check for updates',
    checking: 'Checking…',
    uptodate: 'Up to date',
    failed: "Couldn't check",
    ready: 'Update ready',
    downloading: 'Downloading',
    deferred: 'Updates on next start',
    installing: 'Installing…',
  };
  // The pill is rebuilt only when its kind changes (an icon swap and two texts), never per poll.
  store.subscribe(
    (s) =>
      `${String(s.updateSupported)}|${pillKind(s)}|${s.updateLatest ?? ''}|${s.updateMode ?? ''}`,
    () => {
      const s = store.get();
      const kind = pillKind(s);
      updatePill.className = `update-pill is-${kind}`;
      updatePill.querySelector('svg')?.remove();
      const name = PILL_ICONS[kind];
      if (name) {
        const svg = icon(name, 11);
        if (kind === 'checking') svg.classList.add('is-spin');
        updatePill.prepend(svg);
      }
      updatePillLabel.textContent = PILL_LABELS[kind];
      const version = s.updateLatest ?? '';
      const full: Readonly<Record<PillKind, string>> = {
        check: 'Check for updates',
        checking: 'Checking for updates',
        uptodate: 'Up to date',
        failed: "Couldn't check for updates",
        ready: `Update ready: version ${version}`,
        downloading: `Downloading update: version ${version}`,
        deferred: `Update installs on next start: version ${version}`,
        installing: 'Installing update',
      };
      updatePill.setAttribute('aria-label', full[kind]);
      const busy = kind === 'checking' || kind === 'downloading' || kind === 'installing';
      if (busy) updatePill.setAttribute('aria-busy', 'true');
      else updatePill.removeAttribute('aria-busy');
      if (kind !== 'downloading') updatePill.style.removeProperty('--fill');
    },
    { immediate: true },
  );
  // Download progress: one text and one custom property, only when the whole percent changes.
  store.subscribe(
    (s) => (s.updateState === 'downloading' ? (percentOf(s.updateProgress) ?? -1) : -2),
    (pct) => {
      if (pct === -2) return;
      updatePillLabel.textContent = pct < 0 ? 'Downloading' : `Downloading ${String(pct)}%`;
      updatePill.style.setProperty('--fill', `${String(Math.max(0, pct))}%`);
    },
    { immediate: true },
  );
  const PULL_NOTICES: Readonly<Record<PullResult, string>> = {
    updated: 'Updated to the latest main. Restart pnpm start to use it.',
    'up-to-date': 'Already on the latest main.',
    'not-main': 'Switch to the main branch to update.',
    dirty: 'Commit or stash your changes to update.',
    'not-repo': "Couldn't update. Pull the latest code and run pnpm start.",
    failed: "Couldn't update. Pull the latest code and run pnpm start.",
  };
  const showUpdateNotice = (text: string, timed: boolean): void => {
    updateNotice.textContent = text;
    updateNotice.hidden = false;
    updateNotice.scrollIntoView({ block: 'nearest' });
    clearTimeout(updateNoticeTimer);
    if (timed) updateNoticeTimer = setTimeout(clearUpdateNotice, 10000);
  };
  let pulling = false;
  // The browser build: the helper pulls the latest main into this checkout (one click, one pull).
  const pullLatest = async (): Promise<void> => {
    if (pulling) return;
    pulling = true;
    updatePill.disabled = true;
    updatePill.setAttribute('aria-busy', 'true');
    updatePillLabel.textContent = 'Updating…';
    try {
      const result = await pullSource();
      showUpdateNotice(PULL_NOTICES[result ?? 'failed'], result !== 'updated');
    } finally {
      pulling = false;
      updatePill.disabled = false;
      updatePill.removeAttribute('aria-busy');
      updatePillLabel.textContent = PILL_LABELS[pillKind(store.get())];
    }
  };
  updatePill.addEventListener('click', () => {
    const s = store.get();
    if (!s.updateSupported) {
      if (!s.appAvailable && s.updateSource) {
        void pullLatest();
        return;
      }
      showUpdateNotice(
        s.appAvailable
          ? "This build doesn't update itself. Install a release to get updates."
          : 'To update, pull the latest code and run pnpm start.',
        true,
      );
      return;
    }
    switch (s.updateState) {
      case 'idle':
      case 'none':
      case 'error':
        if (s.updateFlash === 'none') ctx.updates.checkNow();
        break;
      case 'checking':
        break;
      default:
        store.set({ updateDialogOpen: true });
    }
  });
  store.subscribe(
    (s) => s.fullscreen,
    (on) => {
      const label = on ? 'Exit fullscreen' : 'Enter fullscreen';
      fullscreenButton.setAttribute('aria-label', label);
      fullscreenButton.title = label;
      setIcon(fullscreenButton, on ? 'fullscreen-exit' : 'fullscreen');
    },
  );
  store.subscribe(
    (s) => s.fullscreenNote,
    (note) => {
      fullscreenNote.hidden = note === '';
      fullscreenNote.textContent = note;
    },
  );

  const separator = (): HTMLElement => el('hr', { class: 'separator' });
  return {
    sections: {
      look: [shapeGroup, separator(), sceneGroup, separator(), colourGroup],
      motion: [motionGroup, separator(), effectsGroup, separator(), reactionsGroup],
      music: musicSection,
      notifications: [notificationsSection, notificationsSeparator],
      performance: performanceGroup,
      menu: menuGroup,
      background: backgroundModeGroup,
      footer,
      dialogs: [updateDialog.root, whatsNewDialog.root],
    },
    menu,
    burger,
    panel,
    closeButton,
    refreshThumbnails() {
      if (ctx.settingsWindow) {
        objectPicker.refreshImages();
        backgroundPicker.refreshImages();
        objectPicker.layout();
        return;
      }
      objectImagesStale = true;
      backgroundImagesStale = true;
      showSection();
    },
  };
}
