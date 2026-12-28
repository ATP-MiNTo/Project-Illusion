import type { BackgroundId } from '@pi/schema';
import { ShaderBackground } from './base.ts';
import type { ShaderBackgroundOptions } from './base.ts';
import { BLACK_HOLE_SCENE } from './rich/black-hole.ts';
import { RichBackground } from './rich/rich-background.ts';
import type { RichOptions } from './rich/scene.ts';
import { SEA_SCENE } from './rich/sea.ts';
import { SHEET_SCENE } from './rich/sheet.ts';
import { TUNNEL_SCENE } from './rich/tunnel.ts';
import {
  CAFE,
  CAFE_TILE,
  FRASER,
  GRID,
  MOIRE,
  MOIRE_SPACING,
  SCINT_CELL,
  SCINT_DRIFT,
  SCINTILLATING,
  TUNNEL,
  WAVES,
  WAVES_CREST_MARGIN,
  WAVES_CREST_SPEED,
  ZOLLNER,
  ZOLLNER_ANGLE,
  ZOLLNER_SPACING,
} from './shaders.ts';
import type { BackgroundEntry, BackgroundEnv, SoundBeat } from './types.ts';

// PLACEHOLDER(owner): loop periods other than the cafe wall and the Fraser spiral were not given.
// They are 60 s at 1x, and each effect moves a whole number of its pattern repeats per loop.
const DEFAULT_PERIOD = 60;
const TAU = Math.PI * 2;

interface DirectionLabels {
  readonly forward: string;
  readonly reverse: string;
}

function entry(
  id: BackgroundId,
  label: string,
  options: ShaderBackgroundOptions,
  direction?: DirectionLabels,
  beat: SoundBeat = 'bass',
  directionMode: 'time' | 'slant' = 'time',
): BackgroundEntry {
  const create = (env: BackgroundEnv): ShaderBackground => new ShaderBackground(env, options);
  return direction
    ? { id, label, beat, direction, directionMode, create }
    : { id, label, beat, create };
}

/** `plain` with its Enchant effect: the same scene drawn in depth, for High quality and above. */
function enchantable(plain: BackgroundEntry, options: RichOptions): BackgroundEntry {
  return { ...plain, enchanted: (env) => new RichBackground(env, options) };
}

const randomInt = (min: number, max: number): number =>
  min + Math.floor(Math.random() * (max - min + 1));

/** Backgrounds in picker order. Adding one here changes no other code. */
export const BACKGROUNDS: readonly BackgroundEntry[] = [
  // Speed burst: the rings rush inward and ease back. At most 1.2 extra rings a second (2.4 at the
  // 2x reaction cap). Left unchanged in 0.10.1 like the Fraser spin kick, as it already sits at the
  // flash budget. Known issue: with the idle motion at 2x and full loudness the total can exceed
  // 3 rings a second, so it needs the manual flash check.
  enchantable(
    entry(
      'tunnel',
      'Hypnotic tunnel',
      {
        fragment: TUNNEL,
        sound: 'time',
        period: DEFAULT_PERIOD,
        reaction: { life: 2.4, phase: { wrap: 1, rate: 1, limit: 1.2 } },
      },
      { forward: 'Inward', reverse: 'Outward' },
    ),
    TUNNEL_SCENE,
  ),
  // Ripple at the key's place on the keyboard.
  enchantable(
    entry('grid', 'Warped grid', {
      fragment: GRID,
      sound: 'shader',
      period: DEFAULT_PERIOD,
      reaction: {
        life: 3,
        place: (slot, ctx) => {
          slot.x = ctx.keyX;
          slot.y = ctx.keyY;
        },
      },
    }),
    SHEET_SCENE,
  ),
  // One ring of the second set shrinks inward and expands back. w is the ring number.
  entry(
    'moire',
    'Moire rings',
    {
      fragment: MOIRE,
      sound: 'time',
      period: DEFAULT_PERIOD,
      reaction: {
        life: 2.2,
        place: (slot, ctx) => {
          slot.w = randomInt(3, Math.max(4, Math.floor((ctx.height * 0.5) / MOIRE_SPACING)));
        },
      },
    },
    { forward: 'Drift forward', reverse: 'Drift back' },
  ),
  // One stronger crest rolls across the screen. w is the direction. It lives as long as the
  // crossing takes, which depends on the window width.
  enchantable(
    entry(
      'waves',
      'Op-art waves',
      {
        fragment: WAVES,
        sound: 'shader',
        period: DEFAULT_PERIOD,
        reaction: {
          life: (width) => (width + 2 * WAVES_CREST_MARGIN) / WAVES_CREST_SPEED,
          place: (slot) => {
            slot.w = Math.random() < 0.5 ? 1 : -1;
          },
        },
      },
      { forward: 'Roll forward', reverse: 'Roll back' },
    ),
    SEA_SCENE,
  ),
  // One row slides half a tile and eases back. w is the row number, counted from the bottom.
  entry(
    'cafe',
    'Cafe wall',
    {
      fragment: CAFE,
      sound: 'time',
      period: 120,
      reaction: {
        life: 2.4,
        place: (slot, ctx) => {
          slot.w = randomInt(0, Math.max(0, Math.ceil(ctx.height / CAFE_TILE) - 1));
        },
      },
    },
    { forward: 'Slide', reverse: 'Slide swapped' },
  ),
  // Sparkle burst (fired by treble peaks, not bass beats): a cluster around one intersection, which is the one flash, so a fixed 0.7 s
  // gap in real time keeps it under 3 a second at any speed. x and y name the intersection and w seeds the cluster.
  entry(
    'scintillating',
    'Scintillating grid',
    {
      fragment: SCINTILLATING,
      sound: 'shader',
      period: DEFAULT_PERIOD,
      reaction: {
        life: 3.5,
        gap: 0.7,
        place: (slot, ctx) => {
          const px = ctx.width * (0.2 + Math.random() * 0.6);
          const py = ctx.height * (0.2 + Math.random() * 0.6);
          const loop = ctx.time / DEFAULT_PERIOD;
          slot.x = Math.round((px + SCINT_DRIFT[0] * SCINT_CELL * loop) / SCINT_CELL);
          slot.y = Math.round((py + SCINT_DRIFT[1] * SCINT_CELL * loop) / SCINT_CELL);
          slot.w = Math.random() * 64;
        },
      },
    },
    { forward: 'Drift forward', reverse: 'Drift back' },
    'treble',
  ),
  // Hatch flip: one band's hatching eases to the other direction and back. w is the band number.
  entry(
    'zollner',
    'Zollner lines',
    {
      fragment: ZOLLNER,
      sound: 'time',
      period: DEFAULT_PERIOD,
      reaction: {
        life: 2.6,
        place: (slot, ctx) => {
          const reach = Math.floor(
            (Math.sin(ZOLLNER_ANGLE) * ctx.width + Math.cos(ZOLLNER_ANGLE) * ctx.height) /
              2 /
              ZOLLNER_SPACING,
          );
          slot.w = randomInt(-reach, reach);
        },
      },
    },
    // Direction flips the slant of the lines; the hatching keeps travelling forward.
    { forward: 'Rising', reverse: 'Falling' },
    'bass',
    'slant',
  ),
  // Spin kick: neighbouring rings turn faster for a moment. The offset wraps at one black and
  // white pair of dashes, a tenth of a turn. At most 0.84 rad/s on top of the idle
  // turn keeps the dashes inside the flash rule at 2x. The dashes stay black and white.
  enchantable(
    entry('fraser', 'Fraser spiral', {
      fragment: FRASER,
      sound: 'time',
      period: 120,
      reaction: { life: 3, phase: { wrap: TAU / 10, rate: 0.7, limit: 1.2 } },
    }),
    BLACK_HOLE_SCENE,
  ),
];

export function findBackground(id: BackgroundId): BackgroundEntry {
  return BACKGROUNDS.find((b) => b.id === id) ?? (BACKGROUNDS[0] as BackgroundEntry);
}

/** Whether `id` with the Enchant setting `enchant` has an enchanted version to draw. */
export function drawsEnchanted(id: BackgroundId, enchant: boolean): boolean {
  return enchant && findBackground(id).enchanted !== undefined;
}
