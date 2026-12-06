import type { BackgroundId } from '@pi/schema';
import { ShaderBackground } from './base.ts';
import type { ShaderBackgroundOptions } from './base.ts';
import {
  CAFE,
  FRASER,
  GRID,
  MOIRE,
  SCINT_CELL,
  SCINT_DRIFT,
  SCINTILLATING,
  TUNNEL,
  WAVES,
  ZOLLNER,
} from './shaders.ts';
import type { BackgroundEntry, BackgroundEnv } from './types.ts';

// PLACEHOLDER(owner): loop periods other than the cafe wall and the Fraser spiral were not given.
// They are 60 s at 1x, and each effect moves a whole number of its pattern repeats per loop.
const DEFAULT_PERIOD = 60;

function entry(id: BackgroundId, label: string, options: ShaderBackgroundOptions): BackgroundEntry {
  return { id, label, create: (env: BackgroundEnv) => new ShaderBackground(env, options) };
}

/** Backgrounds in picker order. Adding one here changes no other code. */
export const BACKGROUNDS: readonly BackgroundEntry[] = [
  entry('tunnel', 'Hypnotic tunnel', {
    fragment: TUNNEL,
    period: DEFAULT_PERIOD,
    pulses: 'centre',
    pulseLife: 2.6,
  }),
  entry('grid', 'Warped grid', {
    fragment: GRID,
    period: DEFAULT_PERIOD,
    pulses: 'random',
    pulseLife: 3,
  }),
  entry('moire', 'Moire rings', { fragment: MOIRE, period: DEFAULT_PERIOD, pulses: 'none' }),
  entry('waves', 'Op-art waves', { fragment: WAVES, period: DEFAULT_PERIOD, pulses: 'none' }),
  entry('cafe', 'Cafe wall', { fragment: CAFE, period: 120, pulses: 'none' }),
  entry('scintillating', 'Scintillating grid', {
    fragment: SCINTILLATING,
    period: DEFAULT_PERIOD,
    pulses: 'custom',
    pulseLife: 2.5,
    placePulse: (slot, time, width, height) => {
      // The pulse sits at one intersection, named by its grid index.
      const px = width * (0.2 + Math.random() * 0.6);
      const py = height * (0.2 + Math.random() * 0.6);
      const loop = time / DEFAULT_PERIOD;
      const dx = SCINT_DRIFT[0] * SCINT_CELL * loop;
      const dy = SCINT_DRIFT[1] * SCINT_CELL * loop;
      slot.x = Math.round((px + dx) / SCINT_CELL);
      slot.y = Math.round((height - py + dy) / SCINT_CELL);
    },
  }),
  entry('zollner', 'Zollner lines', { fragment: ZOLLNER, period: DEFAULT_PERIOD, pulses: 'none' }),
  entry('fraser', 'Fraser spiral', {
    fragment: FRASER,
    period: 120,
    pulses: 'centre',
    pulseLife: 3,
  }),
];

export function findBackground(id: BackgroundId): BackgroundEntry {
  return BACKGROUNDS.find((b) => b.id === id) ?? (BACKGROUNDS[0] as BackgroundEntry);
}
