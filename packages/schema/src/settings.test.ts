import { describe, expect, it } from 'vitest';
import { PRESETS } from '@pi/colour';
import {
  BACKGROUND_IDS,
  DEFAULT_SETTINGS,
  FINISH_IDS,
  OBJECT_IDS,
  QUALITY_IDS,
  SPEEDS,
  parseSettings,
  qualityPatch,
  effectiveRichFps,
} from './settings.ts';
import type { Settings } from './settings.ts';

describe('parseSettings', () => {
  it('returns the defaults for anything that is not an object', () => {
    for (const raw of [undefined, null, 42, 'text', true, [], [1, 2]]) {
      expect(parseSettings(raw)).toEqual(DEFAULT_SETTINGS);
    }
  });

  it('returns the defaults for an empty object', () => {
    expect(parseSettings({})).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps a complete valid save as it is', () => {
    const custom: Settings = {
      ...DEFAULT_SETTINGS,
      object: 'cube',
      background: 'moire',
      objectHue: 100,
      backgroundStrength: 10,
      objectSpeed: 4,
      spin: 'ccw',
      quality: 'ultra',
      bubblePosition: 'topLeft',
      size: 1.25,
    };
    expect(parseSettings(custom)).toEqual(custom);
  });

  it('falls back field by field and keeps the good fields', () => {
    const parsed = parseSettings({
      object: 'trident',
      background: 'grid',
      objectHue: 400,
      objectStrength: 'high',
      spin: 'ccw',
      floating: 'yes',
      size: 3,
    });
    expect(parsed.object).toBe(DEFAULT_SETTINGS.object);
    expect(parsed.background).toBe('grid');
    expect(parsed.objectHue).toBe(PRESETS.midnight.hue);
    expect(parsed.objectStrength).toBe(PRESETS.midnight.strength);
    expect(parsed.spin).toBe('ccw');
    expect(parsed.floating).toBe(DEFAULT_SETTINGS.floating);
    expect(parsed.size).toBe(DEFAULT_SETTINGS.size);
  });

  it('never turns a non-boolean into a boolean', () => {
    const parsed = parseSettings({ hidden: 1, whiteDwarf: 'true', cursorReactions: 0 });
    expect(parsed.hidden).toBe(false);
    expect(parsed.whiteDwarf).toBe(false);
    expect(parsed.cursorReactions).toBe(true);
  });

  it('accepts every listed id and speed and rejects others', () => {
    for (const object of OBJECT_IDS) expect(parseSettings({ object }).object).toBe(object);
    expect(parseSettings({ object: 'model:0a1b2c3d' }).object).toBe('model:0a1b2c3d');
    for (const object of [
      'custom',
      'model:',
      'model:0a1b2c3',
      'model:0a1b2c3d4',
      'model:0A1B2C3D',
      'model:0a1b2c3g',
      ' model:0a1b2c3d',
      'model:0a1b2c3d\n',
    ]) {
      expect(parseSettings({ object }).object).toBe('triangle');
    }
    for (const background of BACKGROUND_IDS) {
      expect(parseSettings({ background }).background).toBe(background);
    }
    for (const quality of QUALITY_IDS) expect(parseSettings({ quality }).quality).toBe(quality);
    for (const objectSpeed of SPEEDS) {
      expect(parseSettings({ objectSpeed }).objectSpeed).toBe(objectSpeed);
    }
    expect(parseSettings({ objectSpeed: 3 }).objectSpeed).toBe(1);
    expect(parseSettings({ backgroundSpeed: 0 }).backgroundSpeed).toBe(0);
  });

  it('checks the numeric ranges at their edges', () => {
    expect(parseSettings({ size: 0.5 }).size).toBe(0.5);
    expect(parseSettings({ size: 1.5 }).size).toBe(1.5);
    expect(parseSettings({ size: 0.49 }).size).toBe(1);
    expect(parseSettings({ size: 1.51 }).size).toBe(1);
    expect(parseSettings({ soundSensitivity: 0.25 }).soundSensitivity).toBe(0.25);
    expect(parseSettings({ soundSensitivity: 2.1 }).soundSensitivity).toBe(1);
    expect(parseSettings({ objectHue: 0 }).objectHue).toBe(0);
    expect(parseSettings({ objectHue: 360 }).objectHue).toBe(360);
    expect(parseSettings({ backgroundStrength: -1 }).backgroundStrength).toBe(55);
    expect(parseSettings({ backgroundStrength: Number.NaN }).backgroundStrength).toBe(55);
  });

  it('reads the background mode switches and defaults them to on', () => {
    expect(DEFAULT_SETTINGS.bgPauseFullscreen).toBe(true);
    expect(DEFAULT_SETTINGS.bgPauseBattery).toBe(true);
    expect(DEFAULT_SETTINGS.bgSlowCovered).toBe(true);
    const off = parseSettings({
      bgPauseFullscreen: false,
      bgPauseBattery: false,
      bgSlowCovered: false,
    });
    expect(off.bgPauseFullscreen).toBe(false);
    expect(off.bgPauseBattery).toBe(false);
    expect(off.bgSlowCovered).toBe(false);
    const bad = parseSettings({ bgPauseFullscreen: 'no', bgPauseBattery: 0, bgSlowCovered: null });
    expect(bad.bgPauseFullscreen).toBe(true);
    expect(bad.bgPauseBattery).toBe(true);
    expect(bad.bgSlowCovered).toBe(true);
  });

  describe('saves from before 0.5.0 (one colour for both layers)', () => {
    it('uses the single preset, hue and strength for both layers', () => {
      const parsed = parseSettings({ preset: 'ember', hue: 90, strength: 20 });
      expect(parsed.objectPreset).toBe('ember');
      expect(parsed.backgroundPreset).toBe('ember');
      expect(parsed.objectHue).toBe(90);
      expect(parsed.backgroundHue).toBe(90);
      expect(parsed.objectStrength).toBe(20);
      expect(parsed.backgroundStrength).toBe(20);
    });

    it('takes hue and strength from the preset when only the preset was saved', () => {
      const parsed = parseSettings({ preset: 'lagoon' });
      expect(parsed.objectHue).toBe(PRESETS.lagoon.hue);
      expect(parsed.backgroundStrength).toBe(PRESETS.lagoon.strength);
    });

    it('checks each legacy value alone', () => {
      const parsed = parseSettings({ preset: 'nope', hue: 400, strength: 30 });
      expect(parsed.objectPreset).toBe('midnight');
      expect(parsed.objectHue).toBe(PRESETS.midnight.hue);
      expect(parsed.objectStrength).toBe(30);
    });

    it('lets the new per-layer fields win over the legacy ones', () => {
      const parsed = parseSettings({
        preset: 'ember',
        hue: 90,
        objectPreset: 'lagoon',
        objectHue: 10,
      });
      expect(parsed.objectPreset).toBe('lagoon');
      expect(parsed.objectHue).toBe(10);
      expect(parsed.backgroundPreset).toBe('ember');
      expect(parsed.backgroundHue).toBe(90);
    });

    it('takes a bad per-layer hue from the preset of that layer', () => {
      const parsed = parseSettings({ backgroundPreset: 'graphite', backgroundHue: 'x' });
      expect(parsed.backgroundHue).toBe(PRESETS.graphite.hue);
      expect(parsed.backgroundStrength).toBe(0);
    });

    it('uses the single colourSpeed for both colour speeds', () => {
      const parsed = parseSettings({ colourSpeed: 2 });
      expect(parsed.objectColourSpeed).toBe(2);
      expect(parsed.backgroundColourSpeed).toBe(2);
      const own = parseSettings({ colourSpeed: 2, objectColourSpeed: 4 });
      expect(own.objectColourSpeed).toBe(4);
      expect(own.backgroundColourSpeed).toBe(2);
      expect(parseSettings({ colourSpeed: 3 }).objectColourSpeed).toBe(1);
    });
  });
});

describe('the finish and Enchant', () => {
  it('keeps every finish, defaults to none and rejects others', () => {
    for (const finish of FINISH_IDS) expect(parseSettings({ finish }).finish).toBe(finish);
    expect(parseSettings({}).finish).toBe('none');
    expect(parseSettings({ finish: 'gold' }).finish).toBe('none');
  });

  it('keeps Enchant as a switch that is off by default', () => {
    expect(parseSettings({}).enchant).toBe(false);
    expect(parseSettings({ enchant: true }).enchant).toBe(true);
    expect(parseSettings({ enchant: 'yes' }).enchant).toBe(false);
  });

  it('keeps Match pace as a switch that is off by default', () => {
    expect(DEFAULT_SETTINGS.soundPace).toBe(false);
    expect(parseSettings({}).soundPace).toBe(false);
    expect(parseSettings({ soundPace: true }).soundPace).toBe(true);
    expect(parseSettings({ soundPace: 1 }).soundPace).toBe(false);
  });

  it('has the eight backgrounds and no other', () => {
    expect(BACKGROUND_IDS).toHaveLength(8);
    expect(parseSettings({ background: 'deep-tunnel' }).background).toBe(
      DEFAULT_SETTINGS.background,
    );
  });
});

describe('the dust slider and the rich frame rate', () => {
  it('keeps steps of the dust detail and defaults to the middle', () => {
    expect(parseSettings({}).dustDetail).toBe(50);
    expect(parseSettings({ dustDetail: 85 }).dustDetail).toBe(85);
    expect(parseSettings({ dustDetail: 33 }).dustDetail).toBe(50);
    expect(parseSettings({ dustDetail: 105 }).dustDetail).toBe(50);
  });

  it('knows 30 and 60 frames only, 30 by default', () => {
    expect(parseSettings({}).richFps).toBe(30);
    expect(parseSettings({ richFps: 60 }).richFps).toBe(60);
    expect(parseSettings({ richFps: 45 }).richFps).toBe(30);
  });
});

describe('the retired interval', () => {
  it('is ignored in a stored value, whatever it is', () => {
    for (const interval of [5, 100, 'x', null]) {
      expect(parseSettings({ interval, object: 'cube' })).toEqual({
        ...DEFAULT_SETTINGS,
        object: 'cube',
      });
    }
  });
});

describe('qualityPatch', () => {
  it('turns 60 fps on when Max or Ultra is reached from below', () => {
    for (const from of ['auto', 'high', 'medium', 'low'] as const) {
      expect(qualityPatch(from, 'max')).toEqual({ quality: 'max', richFps: 60 });
      expect(qualityPatch(from, 'ultra')).toEqual({ quality: 'ultra', richFps: 60 });
    }
  });

  it('keeps the choice between Max and Ultra', () => {
    expect(qualityPatch('max', 'ultra')).toEqual({ quality: 'ultra' });
    expect(qualityPatch('ultra', 'max')).toEqual({ quality: 'max' });
    expect(qualityPatch('max', 'max')).toEqual({ quality: 'max' });
  });

  it('turns it off below Max', () => {
    for (const to of ['auto', 'high', 'medium', 'low'] as const) {
      expect(qualityPatch('ultra', to)).toEqual({ quality: to, richFps: 30 });
    }
  });
});

describe('effectiveRichFps', () => {
  it('is 60 only with Max or Ultra chosen and the switch on', () => {
    expect(effectiveRichFps({ quality: 'max', richFps: 60 })).toBe(60);
    expect(effectiveRichFps({ quality: 'ultra', richFps: 60 })).toBe(60);
    expect(effectiveRichFps({ quality: 'max', richFps: 30 })).toBe(30);
    for (const quality of ['auto', 'high', 'medium', 'low'] as const) {
      expect(effectiveRichFps({ quality, richFps: 60 })).toBe(30);
    }
  });
});

describe('the reflection slider', () => {
  it('defaults to the middle, also for saves made before it', () => {
    expect(DEFAULT_SETTINGS.reflection).toBe(50);
    expect(parseSettings({}).reflection).toBe(50);
    expect(parseSettings({ background: 'fraser', enchant: true }).reflection).toBe(50);
  });

  it('goes from 0 to 100 in steps of 5', () => {
    for (const reflection of [0, 5, 85, 100]) {
      expect(parseSettings({ reflection }).reflection).toBe(reflection);
    }
    for (const reflection of [-5, 105, 33, '50', null]) {
      expect(parseSettings({ reflection }).reflection).toBe(50);
    }
  });
});

describe('the aura setting', () => {
  it('is on by default, also in a save without it', () => {
    expect(DEFAULT_SETTINGS.aura).toBe(true);
    expect(parseSettings({}).aura).toBe(true);
    expect(parseSettings({ background: 'fraser', enchant: true }).aura).toBe(true);
  });

  it('keeps off, and a bad value becomes on', () => {
    expect(parseSettings({ aura: false }).aura).toBe(false);
    for (const aura of [0, 'false', null]) {
      expect(parseSettings({ aura }).aura).toBe(true);
    }
  });
});
