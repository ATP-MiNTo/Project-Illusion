import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from './settings.ts';
import type { Settings } from './settings.ts';
import { STORAGE_KEY, STORAGE_VERSION, parseStored, serialiseSettings } from './storage.ts';

describe('parseStored', () => {
  it('returns the defaults for nothing stored', () => {
    expect(parseStored(null)).toEqual(DEFAULT_SETTINGS);
  });

  it('returns a copy, not the shared defaults object', () => {
    const a = parseStored(null);
    expect(a).not.toBe(DEFAULT_SETTINGS);
    a.object = 'cube';
    expect(parseStored(null).object).toBe(DEFAULT_SETTINGS.object);
  });

  it('returns the defaults for text that is not JSON', () => {
    expect(parseStored('{not json')).toEqual(DEFAULT_SETTINGS);
    expect(parseStored('')).toEqual(DEFAULT_SETTINGS);
  });

  it('returns the defaults for JSON that is not an object', () => {
    for (const text of ['null', '12', '"x"', 'true']) {
      expect(parseStored(text)).toEqual(DEFAULT_SETTINGS);
    }
  });

  it('returns the defaults for another or missing version', () => {
    const settings = { object: 'cube' };
    expect(parseStored(JSON.stringify({ settings }))).toEqual(DEFAULT_SETTINGS);
    expect(parseStored(JSON.stringify({ version: STORAGE_VERSION + 1, settings }))).toEqual(
      DEFAULT_SETTINGS,
    );
    expect(parseStored(JSON.stringify({ version: String(STORAGE_VERSION), settings }))).toEqual(
      DEFAULT_SETTINGS,
    );
  });

  it('validates the settings of the current version field by field', () => {
    const text = JSON.stringify({
      version: STORAGE_VERSION,
      settings: { object: 'cube', background: 'bogus' },
    });
    const parsed = parseStored(text);
    expect(parsed.object).toBe('cube');
    expect(parsed.background).toBe(DEFAULT_SETTINGS.background);
  });

  it('returns the defaults when the settings are missing', () => {
    expect(parseStored(JSON.stringify({ version: STORAGE_VERSION }))).toEqual(DEFAULT_SETTINGS);
  });
});

describe('serialiseSettings', () => {
  it('round trips through parseStored', () => {
    const custom: Settings = {
      ...DEFAULT_SETTINGS,
      object: 'mobius',
      background: 'fraser',
      objectSpeed: 8,
      bgPauseBattery: false,
      bgSlowCovered: false,
      bubblePosition: 'topCentre',
    };
    expect(parseStored(serialiseSettings(custom))).toEqual(custom);
  });

  it('writes the version next to the settings', () => {
    const data = JSON.parse(serialiseSettings(DEFAULT_SETTINGS)) as { version: number };
    expect(data.version).toBe(STORAGE_VERSION);
  });

  it('uses a stable storage key', () => {
    expect(STORAGE_KEY).toBe('project-illusion:settings');
  });
});
