import { describe, expect, it } from 'vitest';
import { IMPORT_MAX_BYTES, buildSettingsExport, parseSettingsImport } from './import.ts';
import { DEFAULT_SETTINGS } from './settings.ts';
import type { Settings } from './settings.ts';
import { STORAGE_VERSION, parseStored, serialiseSettings } from './storage.ts';

const file = (over: Record<string, unknown> = {}): string =>
  JSON.stringify({
    app: 'illusion',
    version: STORAGE_VERSION,
    exported: '2026-12-19',
    settings: { object: 'cube', size: 1.25 },
    ...over,
  });

const refused = (text: string, reason: string): void => {
  expect(parseSettingsImport(text)).toEqual({ ok: false, reason });
};

describe('buildSettingsExport', () => {
  it('writes the marker, the version, the date and every setting, and reads back whole', () => {
    const settings: Settings = { ...DEFAULT_SETTINGS, object: 'mobius', quality: 'high' };
    const text = buildSettingsExport(settings, '2026-12-19T10:00:00.000Z');
    const data = JSON.parse(text) as Record<string, unknown>;
    expect(data.app).toBe('illusion');
    expect(data.version).toBe(STORAGE_VERSION);
    expect(data.exported).toBe('2026-12-19T10:00:00.000Z');
    expect(parseSettingsImport(text)).toEqual({ ok: true, settings });
  });
});

describe('parseSettingsImport', () => {
  it('takes a valid file and fills the missing keys with the defaults', () => {
    const got = parseSettingsImport(file());
    expect(got).toEqual({
      ok: true,
      settings: { ...DEFAULT_SETTINGS, object: 'cube', size: 1.25 },
    });
  });

  it('takes a file without a date or without any setting', () => {
    expect(parseSettingsImport(file({ exported: undefined }))).toMatchObject({ ok: true });
    expect(parseSettingsImport(file({ settings: {} }))).toEqual({
      ok: true,
      settings: { ...DEFAULT_SETTINGS },
    });
  });

  it('returns a copy of the defaults, not the shared object', () => {
    const got = parseSettingsImport(file({ settings: {} }));
    expect(got.ok && got.settings).not.toBe(DEFAULT_SETTINGS);
  });

  it('refuses what is not JSON or not an object as not an Illusion file', () => {
    for (const text of ['', '{nope', 'null', '12', '"x"', '[]', '[{"app":"illusion"}]']) {
      refused(text, 'not-illusion');
    }
  });

  it('refuses a file without the exact marker', () => {
    refused(file({ app: undefined }), 'not-illusion');
    refused(file({ app: 'Illusion' }), 'not-illusion');
    refused(file({ app: 1 }), 'not-illusion');
  });

  it('refuses an unknown top-level key, a bad date or settings that are not an object', () => {
    refused(file({ extra: 1 }), 'not-illusion');
    refused(file({ exported: 5 }), 'not-illusion');
    refused(file({ exported: 'x'.repeat(65) }), 'not-illusion');
    refused(file({ settings: [] }), 'not-illusion');
    refused(file({ settings: null }), 'not-illusion');
    refused(file({ settings: undefined }), 'not-illusion');
  });

  it('tells a newer version from a wrong one', () => {
    refused(file({ version: STORAGE_VERSION + 1 }), 'newer-version');
    refused(file({ version: 99 }), 'newer-version');
    refused(file({ version: 0 }), 'not-illusion');
    refused(file({ version: String(STORAGE_VERSION) }), 'not-illusion');
    refused(file({ version: 1.5 }), 'not-illusion');
    refused(file({ version: undefined }), 'not-illusion');
  });

  it('refuses unknown setting keys, even the old colour fields and __proto__', () => {
    refused(file({ settings: { object: 'cube', nope: true } }), 'invalid-values');
    refused(file({ settings: { preset: 'midnight' } }), 'invalid-values');
    refused(file({ settings: { colourSpeed: 1 } }), 'invalid-values');
    refused(
      '{"app":"illusion","version":1,"settings":{"__proto__":{"object":"cube"}}}',
      'invalid-values',
    );
  });

  it('refuses a bad value without falling back to a default', () => {
    for (const settings of [
      { object: 'sphere' },
      { size: 3 },
      { size: '1' },
      { interval: 10 },
      { cubeSpin: 'yes' },
      { objectSpeed: 3 },
      { objectHue: 361 },
    ]) {
      refused(file({ settings }), 'invalid-values');
    }
  });

  it('refuses a file over 64 KiB before parsing it', () => {
    refused(file({ exported: 'x'.repeat(IMPORT_MAX_BYTES) }), 'too-large');
  });

  it('is stricter than the stored check, which keeps what is good', () => {
    const text = file({ settings: { object: 'cube', size: 9 } });
    expect(parseSettingsImport(text).ok).toBe(false);
    const stored = parseStored(
      JSON.stringify({ version: STORAGE_VERSION, settings: { object: 'cube', size: 9 } }),
    );
    expect(stored.object).toBe('cube');
    expect(stored.size).toBe(DEFAULT_SETTINGS.size);
    expect(serialiseSettings(stored)).toContain('"cube"');
  });
});
