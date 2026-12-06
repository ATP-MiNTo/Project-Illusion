export {
  BACKGROUND_IDS,
  DEFAULT_SETTINGS,
  INTERVALS,
  OBJECT_IDS,
  QUALITY_IDS,
  SIZE_MAX,
  SIZE_MIN,
  SIZE_STEP,
  SPEED_STEP,
  SPIN_IDS,
  parseSettings,
} from './settings.ts';
export type { BackgroundId, Interval, ObjectId, QualityId, Settings, Spin } from './settings.ts';
export { STORAGE_KEY, STORAGE_VERSION, parseStored, serialiseSettings } from './storage.ts';
