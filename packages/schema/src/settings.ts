import { PRESETS, PRESET_IDS } from '@pi/colour';
import type { PresetId } from '@pi/colour';
import { z } from 'zod';
import { isModelId } from './id.ts';
import type { ModelId } from './id.ts';

/** The built-in objects. */
export const OBJECT_IDS = ['triangle', 'cube', 'mobius', 'square', 'pentagon', 'rhombus'] as const;
/** A built-in object, or one of the person's own (its mesh is kept apart from the settings). */
export type ObjectId = (typeof OBJECT_IDS)[number] | ModelId;

export const BACKGROUND_IDS = [
  'tunnel',
  'grid',
  'moire',
  'waves',
  'cafe',
  'scintillating',
  'zollner',
  'fraser',
] as const;
export type BackgroundId = (typeof BACKGROUND_IDS)[number];

/** A finish of the object's surface. It only shows at High quality and above. */
export const FINISH_IDS = ['none', 'liquid', 'stardust'] as const;
export type FinishId = (typeof FINISH_IDS)[number];

export const QUALITY_IDS = ['auto', 'ultra', 'max', 'high', 'medium', 'low'] as const;
export type QualityId = (typeof QUALITY_IDS)[number];

export const SPIN_IDS = ['cw', 'ccw'] as const;
export type Spin = (typeof SPIN_IDS)[number];

export const DIRECTION_IDS = ['forward', 'reverse'] as const;
export type BackgroundDirection = (typeof DIRECTION_IDS)[number];

export const BUBBLE_POSITION_IDS = [
  'topLeft',
  'topCentre',
  'topRight',
  'bottomLeft',
  'bottomCentre',
  'bottomRight',
] as const;
export type BubblePosition = (typeof BUBBLE_POSITION_IDS)[number];

/** The motion speeds the sliders offer, as multiples of the base speed. */
export const SPEEDS = [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 4, 8] as const;

export interface Settings {
  object: ObjectId;
  background: BackgroundId;
  objectPreset: PresetId;
  objectHue: number;
  objectStrength: number;
  backgroundPreset: PresetId;
  backgroundHue: number;
  backgroundStrength: number;
  objectSpeed: number;
  backgroundSpeed: number;
  spin: Spin;
  cubeSpin: boolean;
  wheelSpin: boolean;
  floating: boolean;
  whiteDwarf: boolean;
  /** The background's Enchant effect. It shows at High and above, on the backgrounds that have it. */
  enchant: boolean;
  finish: FinishId;
  /** The dust finish at Ultra: 0 fewer, larger particles, 100 more, finer ones. */
  dustDetail: number;
  /** How strong the black hole mirrors the object, 0 (not at all) to 100. */
  reflection: number;
  /** The light the object sheds into the black hole. */
  aura: boolean;
  gravity: boolean;
  breatheObject: boolean;
  breatheBackground: boolean;
  rainbowObject: boolean;
  rainbowBackground: boolean;
  objectColourSpeed: number;
  backgroundColourSpeed: number;
  backgroundDirection: BackgroundDirection;
  cursorReactions: boolean;
  keyboardReactions: boolean;
  soundLevel: boolean;
  soundPace: boolean;
  soundFrequency: boolean;
  /** Gain on the audio numbers before they are analysed: the Sound sensitivity slider. */
  soundSensitivity: number;
  /** Extra gain on top of `soundSensitivity` for one layer's Sound pulse and Sound hue. */
  soundSensitivityObject: number;
  soundSensitivityBackground: number;
  soundPulseObject: boolean;
  soundHueObject: boolean;
  soundPulseBackground: boolean;
  soundHueBackground: boolean;
  notifications: boolean;
  notificationReactions: boolean;
  hidden: boolean;
  autoHide: boolean;
  showBubble: boolean;
  bubbleAutoHide: boolean;
  bubblePosition: BubblePosition;
  size: number;
  quality: QualityId;
  /** Desktop app only: ask for a newer release at start and every 24 hours (the pill always can). */
  updateCheck: boolean;
  /** Keep the screen awake while the page shows. */
  screenAwake: boolean;
  /** Background mode: pause while a full-screen app or game runs. */
  bgPauseFullscreen: boolean;
  /** Background mode: pause while the device runs on battery. */
  bgPauseBattery: boolean;
  /** Background mode: slow down while a window covers the desktop. */
  bgSlowCovered: boolean;
  /** The frame rate of Enchant and the finishes at Max and Ultra. */
  richFps: 30 | 60;
}

export const DUST_DETAIL_STEP = 5;
export const REFLECTION_STEP = 5;

export const SIZE_MIN = 0.5;
export const SIZE_MAX = 1.5;
export const SIZE_STEP = 0.05;

export const SOUND_SENSITIVITY_MIN = 0.25;
export const SOUND_SENSITIVITY_MAX = 2;
export const SOUND_SENSITIVITY_STEP = 0.05;

export const DEFAULT_SETTINGS: Readonly<Settings> = {
  object: 'triangle',
  background: 'tunnel',
  objectPreset: 'midnight',
  objectHue: PRESETS.midnight.hue,
  objectStrength: PRESETS.midnight.strength,
  backgroundPreset: 'midnight',
  backgroundHue: PRESETS.midnight.hue,
  backgroundStrength: PRESETS.midnight.strength,
  objectSpeed: 1,
  backgroundSpeed: 1,
  spin: 'cw',
  cubeSpin: false,
  wheelSpin: true,
  floating: true,
  whiteDwarf: false,
  enchant: false,
  finish: 'none',
  dustDetail: 50,
  reflection: 50,
  aura: true,
  gravity: false,
  breatheObject: false,
  breatheBackground: false,
  rainbowObject: false,
  rainbowBackground: false,
  objectColourSpeed: 1,
  backgroundColourSpeed: 1,
  backgroundDirection: 'forward',
  cursorReactions: true,
  keyboardReactions: true,
  soundLevel: false,
  soundPace: false,
  soundFrequency: false,
  soundSensitivity: 1,
  soundSensitivityObject: 1,
  soundSensitivityBackground: 1,
  soundPulseObject: false,
  soundHueObject: false,
  soundPulseBackground: false,
  soundHueBackground: false,
  notifications: true,
  notificationReactions: true,
  hidden: false,
  autoHide: false,
  showBubble: true,
  bubbleAutoHide: false,
  bubblePosition: 'bottomRight',
  size: 1,
  quality: 'auto',
  updateCheck: true,
  screenAwake: true,
  bgPauseFullscreen: true,
  bgPauseBattery: true,
  bgSlowCovered: true,
  richFps: 30,
};

const isTopQuality = (q: QualityId): boolean => q === 'max' || q === 'ultra';

/**
 * The 60 fps switch follows a change of quality: it turns on when Max or Ultra is chosen from a
 * lower level (or Auto), off below them, and stays as it is between Max and Ultra.
 */
export function qualityPatch(from: QualityId, to: QualityId): Partial<Settings> {
  if (!isTopQuality(to)) return { quality: to, richFps: 30 };
  return isTopQuality(from) ? { quality: to } : { quality: to, richFps: 60 };
}

/** The frame rate Enchant and the finishes get: 60 only with Max or Ultra chosen and the switch on. */
export function effectiveRichFps(
  settings: Pick<Settings, 'quality' | 'richFps'>,
): Settings['richFps'] {
  return isTopQuality(settings.quality) && settings.richFps === 60 ? 60 : 30;
}

const speedSchema = z.number().refine((v) => (SPEEDS as readonly number[]).includes(v));

/** One schema for each setting, by its key. The strict import check uses them as they are. */
export const fieldSchemas = {
  object: z.union([z.enum(OBJECT_IDS), z.custom<ModelId>(isModelId)]),
  background: z.enum(BACKGROUND_IDS),
  objectPreset: z.enum(PRESET_IDS),
  objectHue: z.number().min(0).max(360),
  objectStrength: z.number().min(0).max(100),
  backgroundPreset: z.enum(PRESET_IDS),
  backgroundHue: z.number().min(0).max(360),
  backgroundStrength: z.number().min(0).max(100),
  objectSpeed: speedSchema,
  backgroundSpeed: speedSchema,
  spin: z.enum(SPIN_IDS),
  cubeSpin: z.boolean(),
  wheelSpin: z.boolean(),
  floating: z.boolean(),
  whiteDwarf: z.boolean(),
  enchant: z.boolean(),
  finish: z.enum(FINISH_IDS),
  dustDetail: z.number().min(0).max(100).multipleOf(DUST_DETAIL_STEP),
  reflection: z.number().min(0).max(100).multipleOf(REFLECTION_STEP),
  aura: z.boolean(),
  gravity: z.boolean(),
  breatheObject: z.boolean(),
  breatheBackground: z.boolean(),
  rainbowObject: z.boolean(),
  rainbowBackground: z.boolean(),
  objectColourSpeed: speedSchema,
  backgroundColourSpeed: speedSchema,
  backgroundDirection: z.enum(DIRECTION_IDS),
  cursorReactions: z.boolean(),
  keyboardReactions: z.boolean(),
  soundLevel: z.boolean(),
  soundPace: z.boolean(),
  soundFrequency: z.boolean(),
  soundSensitivity: z.number().min(SOUND_SENSITIVITY_MIN).max(SOUND_SENSITIVITY_MAX),
  soundSensitivityObject: z.number().min(SOUND_SENSITIVITY_MIN).max(SOUND_SENSITIVITY_MAX),
  soundSensitivityBackground: z.number().min(SOUND_SENSITIVITY_MIN).max(SOUND_SENSITIVITY_MAX),
  soundPulseObject: z.boolean(),
  soundHueObject: z.boolean(),
  soundPulseBackground: z.boolean(),
  soundHueBackground: z.boolean(),
  notifications: z.boolean(),
  notificationReactions: z.boolean(),
  hidden: z.boolean(),
  autoHide: z.boolean(),
  showBubble: z.boolean(),
  bubbleAutoHide: z.boolean(),
  bubblePosition: z.enum(BUBBLE_POSITION_IDS),
  size: z.number().min(SIZE_MIN).max(SIZE_MAX),
  quality: z.enum(QUALITY_IDS),
  updateCheck: z.boolean(),
  screenAwake: z.boolean(),
  bgPauseFullscreen: z.boolean(),
  bgPauseBattery: z.boolean(),
  bgSlowCovered: z.boolean(),
  richFps: z.union([z.literal(30), z.literal(60)]),
} as const;

function field<K extends keyof Settings>(
  source: Record<string, unknown>,
  key: K,
  fallback: Settings[K],
): Settings[K] {
  const result = fieldSchemas[key].safeParse(source[key]);
  return result.success ? (result.data as Settings[K]) : fallback;
}

interface LegacyColour {
  readonly preset: PresetId;
  readonly hue: number | undefined;
  readonly strength: number | undefined;
}

/** The single preset, hue and strength of the saves made before 0.5.0. Each is checked alone. */
function parseLegacyColour(source: Record<string, unknown>): LegacyColour {
  const preset = z.enum(PRESET_IDS).safeParse(source.preset);
  const hue = fieldSchemas.objectHue.safeParse(source.hue);
  const strength = fieldSchemas.objectStrength.safeParse(source.strength);
  return {
    preset: preset.success ? preset.data : DEFAULT_SETTINGS.objectPreset,
    hue: hue.success ? hue.data : undefined,
    strength: strength.success ? strength.data : undefined,
  };
}

/** Validates every field on its own. A bad field falls back alone; the rest is kept. */
export function parseSettings(raw: unknown): Settings {
  const source: Record<string, unknown> =
    typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const d = DEFAULT_SETTINGS;
  // Releases before 0.5.0 saved one colour for both layers. When the new fields are missing, the
  // old preset, hue and strength are the starting value of each layer.
  const legacy = parseLegacyColour(source);
  // Releases before this split saved one colourSpeed; it is the fallback of both new fields.
  const legacySpeed = speedSchema.safeParse(source.colourSpeed);
  const legacyColourSpeed = legacySpeed.success ? legacySpeed.data : d.objectColourSpeed;
  const objectPreset = field(source, 'objectPreset', legacy.preset);
  const backgroundPreset = field(source, 'backgroundPreset', legacy.preset);
  return {
    object: field(source, 'object', d.object),
    background: field(source, 'background', d.background),
    objectPreset,
    objectHue: field(source, 'objectHue', legacy.hue ?? PRESETS[objectPreset].hue),
    objectStrength: field(
      source,
      'objectStrength',
      legacy.strength ?? PRESETS[objectPreset].strength,
    ),
    backgroundPreset,
    backgroundHue: field(source, 'backgroundHue', legacy.hue ?? PRESETS[backgroundPreset].hue),
    backgroundStrength: field(
      source,
      'backgroundStrength',
      legacy.strength ?? PRESETS[backgroundPreset].strength,
    ),
    objectSpeed: field(source, 'objectSpeed', d.objectSpeed),
    backgroundSpeed: field(source, 'backgroundSpeed', d.backgroundSpeed),
    spin: field(source, 'spin', d.spin),
    cubeSpin: field(source, 'cubeSpin', d.cubeSpin),
    wheelSpin: field(source, 'wheelSpin', d.wheelSpin),
    floating: field(source, 'floating', d.floating),
    whiteDwarf: field(source, 'whiteDwarf', d.whiteDwarf),
    enchant: field(source, 'enchant', d.enchant),
    finish: field(source, 'finish', d.finish),
    dustDetail: field(source, 'dustDetail', d.dustDetail),
    reflection: field(source, 'reflection', d.reflection),
    aura: field(source, 'aura', d.aura),
    gravity: field(source, 'gravity', d.gravity),
    breatheObject: field(source, 'breatheObject', d.breatheObject),
    breatheBackground: field(source, 'breatheBackground', d.breatheBackground),
    rainbowObject: field(source, 'rainbowObject', d.rainbowObject),
    rainbowBackground: field(source, 'rainbowBackground', d.rainbowBackground),
    objectColourSpeed: field(source, 'objectColourSpeed', legacyColourSpeed),
    backgroundColourSpeed: field(source, 'backgroundColourSpeed', legacyColourSpeed),
    backgroundDirection: field(source, 'backgroundDirection', d.backgroundDirection),
    cursorReactions: field(source, 'cursorReactions', d.cursorReactions),
    keyboardReactions: field(source, 'keyboardReactions', d.keyboardReactions),
    soundLevel: field(source, 'soundLevel', d.soundLevel),
    soundPace: field(source, 'soundPace', d.soundPace),
    soundFrequency: field(source, 'soundFrequency', d.soundFrequency),
    soundSensitivity: field(source, 'soundSensitivity', d.soundSensitivity),
    soundSensitivityObject: field(source, 'soundSensitivityObject', d.soundSensitivityObject),
    soundSensitivityBackground: field(
      source,
      'soundSensitivityBackground',
      d.soundSensitivityBackground,
    ),
    soundPulseObject: field(source, 'soundPulseObject', d.soundPulseObject),
    soundHueObject: field(source, 'soundHueObject', d.soundHueObject),
    soundPulseBackground: field(source, 'soundPulseBackground', d.soundPulseBackground),
    soundHueBackground: field(source, 'soundHueBackground', d.soundHueBackground),
    notifications: field(source, 'notifications', d.notifications),
    notificationReactions: field(source, 'notificationReactions', d.notificationReactions),
    hidden: field(source, 'hidden', d.hidden),
    autoHide: field(source, 'autoHide', d.autoHide),
    showBubble: field(source, 'showBubble', d.showBubble),
    bubbleAutoHide: field(source, 'bubbleAutoHide', d.bubbleAutoHide),
    bubblePosition: field(source, 'bubblePosition', d.bubblePosition),
    size: field(source, 'size', d.size),
    quality: field(source, 'quality', d.quality),
    updateCheck: field(source, 'updateCheck', d.updateCheck),
    screenAwake: field(source, 'screenAwake', d.screenAwake),
    bgPauseFullscreen: field(source, 'bgPauseFullscreen', d.bgPauseFullscreen),
    bgPauseBattery: field(source, 'bgPauseBattery', d.bgPauseBattery),
    bgSlowCovered: field(source, 'bgSlowCovered', d.bgSlowCovered),
    richFps: field(source, 'richFps', d.richFps),
  };
}
