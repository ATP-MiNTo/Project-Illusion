import { effectiveRichFps } from '@pi/schema';
import type { AppPrefs, LookEntry, Settings } from '@pi/schema';
import { findBackground } from '../backgrounds/registry.ts';
import { findObject } from '../objects/registry.ts';
import { canSpin } from '../objects/types.ts';

export const POSITION_LABELS: Readonly<Record<Settings['bubblePosition'], string>> = {
  topLeft: 'Top left',
  topCentre: 'Top centre',
  topRight: 'Top right',
  bottomLeft: 'Bottom left',
  bottomCentre: 'Bottom centre',
  bottomRight: 'Bottom right',
};

const QUALITY_NAMES: Readonly<Record<Settings['quality'], string>> = {
  auto: 'Auto',
  ultra: 'Ultra',
  max: 'Very high',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

const names = (list: readonly (readonly [string, boolean])[]): string =>
  list
    .filter(([, on]) => on)
    .map(([name]) => name)
    .join(', ') || 'None';

const yes = (on: boolean): string => (on ? 'on' : 'off');
const percent = (v: number): string => `${String(Math.round(v))}%`;

/**
 * What "Save as new preset" keeps, as label and text rows: the picture, and with `every` the rest
 * of the settings. `app` is what the desktop app keeps; without it those rows are left out.
 */
export function presetSummary(
  s: Readonly<Settings>,
  every: boolean,
  app: AppPrefs | undefined,
  looks: readonly LookEntry[],
): readonly (readonly [string, string])[] {
  const object = findObject(s.object);
  const direction = findBackground(s.background).direction?.[s.backgroundDirection];
  const way = canSpin(object, s)
    ? `, ${object.spinLabels[s.spin === 'cw' ? 0 : 1].toLowerCase()}`
    : '';
  const colour = (hue: number, strength: number): string =>
    `Hue ${String(Math.round(hue))}°, strength ${percent(strength)}`;
  const rows: [string, string][] = [
    ['Shape', s.hidden ? 'Hidden' : `${object.label}, size ${percent(s.size * 100)}`],
    ['Scene', findBackground(s.background).label],
    ['Object colour', colour(s.objectHue, s.objectStrength)],
    ['Scene colour', colour(s.backgroundHue, s.backgroundStrength)],
    ['Object motion', `${String(s.objectSpeed)}x${way}`],
    [
      'Scene motion',
      `${String(s.backgroundSpeed)}x${direction ? `, ${direction.toLowerCase()}` : ''}`,
    ],
    [
      'Object effects',
      names([
        ['Breathe', s.breatheObject],
        ['Rainbow', s.rainbowObject],
        ['White dwarf', s.whiteDwarf],
        ['Liquid', object.finishes && s.finish === 'liquid'],
        ['Stardust', object.finishes && s.finish === 'stardust'],
        ['Gravity', s.gravity],
        ['Floating', object.floats && s.floating],
        ['Aura', s.aura && s.enchant && s.background === 'fraser' && s.object !== 'mobius'],
        [object.spinName, canSpin(object, s)],
        ['Sound pulse', s.soundPulseObject],
        ['Sound hue', s.soundHueObject],
      ]),
    ],
    [
      'Scene effects',
      names([
        ['Enchant', s.enchant],
        ['Breathe', s.breatheBackground],
        ['Rainbow', s.rainbowBackground],
        ['Sound pulse', s.soundPulseBackground],
        ['Sound hue', s.soundHueBackground],
      ]),
    ],
    [
      'Reactions',
      names([
        ['Cursor', s.cursorReactions],
        ['Keyboard', s.keyboardReactions],
        ['Sound level', s.soundLevel],
        ['Match pace', s.soundPace],
        ['Sound frequency', s.soundFrequency],
      ]),
    ],
  ];
  if (!every) return rows;
  const opacity = app ? `, window opacity ${String(100 - app.seeThrough)}%` : '';
  rows.push(
    [
      'General',
      `Auto-hide menu button ${yes(s.autoHide)}, daily update check ${yes(s.updateCheck)}${opacity}, screen awake ${yes(s.screenAwake)}`,
    ],
    [
      'Music bubble',
      s.showBubble
        ? `${POSITION_LABELS[s.bubblePosition]}, auto-hide ${yes(s.bubbleAutoHide)}`
        : 'Off',
    ],
    [
      'Background mode',
      `Pause for full-screen apps ${yes(s.bgPauseFullscreen)}, pause on battery ${yes(s.bgPauseBattery)}, slow down when covered ${yes(s.bgSlowCovered)}`,
    ],
  );
  if (app) {
    const look =
      app.saverLook === 'same'
        ? 'same look as now'
        : (looks.find((l) => `look:${l.id}` === app.saverLook)?.name ?? 'same look as now');
    rows.push([
      'Screensaver',
      app.saverOn ? `After ${String(app.saverAfter)} min, ${look}` : 'Off',
    ]);
  }
  rows.push(
    [
      'Performance',
      `${QUALITY_NAMES[s.quality]} quality, 60 fps effects ${yes(effectiveRichFps(s) === 60)}`,
    ],
    [
      'Notifications',
      s.notifications ? `On, picture reacts ${yes(s.notificationReactions)}` : 'Off',
    ],
  );
  return rows;
}
