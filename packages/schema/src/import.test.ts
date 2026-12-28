import { describe, expect, it } from 'vitest';
import {
  EXPORT_VERSION,
  IMPORT_MAX_BYTES,
  buildSettingsExport,
  parseSettingsImport,
} from './import.ts';
import { LOOKS_MAX, LOOK_NAME_MAX, defaultLook, everyOf, starterLooks } from './looks.ts';
import type { LookEntry } from './looks.ts';
import { DEFAULT_SETTINGS } from './settings.ts';
import type { Settings } from './settings.ts';
import { STORAGE_VERSION, parseStored, serialiseSettings } from './storage.ts';

const file = (over: Record<string, unknown> = {}): string =>
  JSON.stringify({
    app: 'illusion',
    version: EXPORT_VERSION,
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
    const looks = starterLooks();
    const text = buildSettingsExport(settings, '2026-12-19T10:00:00.000Z', looks);
    const data = JSON.parse(text) as Record<string, unknown>;
    expect(data.app).toBe('illusion');
    expect(data.version).toBe(2);
    expect(data.exported).toBe('2026-12-19T10:00:00.000Z');
    expect(parseSettingsImport(text)).toEqual({ ok: true, settings, looks });
  });

  it('fits 24 full presets with 40 character names under the cap', () => {
    const looks: LookEntry[] = Array.from({ length: LOOKS_MAX }, (_, i) => ({
      id: `look-${String(i)}`.padEnd(40, 'x'),
      name: `${String(i)}`.padEnd(LOOK_NAME_MAX, 'N'),
      look: defaultLook(),
      every: everyOf(DEFAULT_SETTINGS, {
        saverOn: true,
        saverAfter: 30,
        saverLook: `look:${'y'.repeat(40)}`,
        seeThrough: 75,
      }),
    }));
    const text = buildSettingsExport({ ...DEFAULT_SETTINGS }, '2026-12-19T10:00:00.000Z', looks);
    expect(new TextEncoder().encode(text).length).toBeLessThan(IMPORT_MAX_BYTES);
    expect(parseSettingsImport(text)).toMatchObject({ ok: true, looks });
  });
});

describe('parseSettingsImport looks', () => {
  const entry = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: 'calm',
    name: 'Calm',
    look: { object: 'cube' },
    ...over,
  });

  it('takes a version 1 file as settings only, with no looks', () => {
    expect(parseSettingsImport(file({ version: 1 }))).toMatchObject({ ok: true, looks: null });
    refused(file({ version: 1, looks: [] }), 'not-illusion');
  });

  it('takes a version 2 file with or without the list', () => {
    expect(parseSettingsImport(file())).toMatchObject({ ok: true, looks: null });
    expect(parseSettingsImport(file({ looks: [] }))).toMatchObject({ ok: true, looks: [] });
    const got = parseSettingsImport(file({ looks: [entry()] }));
    expect(got.ok && got.looks).toEqual([
      { id: 'calm', name: 'Calm', look: { ...defaultLook(), object: 'cube' } },
    ]);
  });

  it('refuses a bad list as a whole', () => {
    const bad: unknown[] = [
      'x',
      [entry({ extra: 1 })],
      [entry({ id: 'Bad Id' })],
      [entry({ id: '' })],
      [entry({ name: '' })],
      [entry({ name: ' padded ' })],
      [entry({ name: 'x'.repeat(41) })],
      [entry({ look: { object: 'sphere' } })],
      [entry({ look: { quality: 'low' } })],
      [entry({ look: [] })],
      [entry(), entry({ name: 'Other' })],
      Array.from({ length: LOOKS_MAX + 1 }, (_, i) => entry({ id: `a${String(i)}` })),
    ];
    for (const looks of bad) refused(file({ looks }), 'invalid-values');
  });
});

describe('parseSettingsImport', () => {
  it('takes a valid file and fills the missing keys with the defaults', () => {
    const got = parseSettingsImport(file());
    expect(got).toEqual({
      ok: true,
      settings: { ...DEFAULT_SETTINGS, object: 'cube', size: 1.25 },
      looks: null,
    });
  });

  it('takes a file without a date or without any setting', () => {
    expect(parseSettingsImport(file({ exported: undefined }))).toMatchObject({ ok: true });
    expect(parseSettingsImport(file({ settings: {} }))).toEqual({
      ok: true,
      settings: { ...DEFAULT_SETTINGS },
      looks: null,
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
    refused(file({ version: EXPORT_VERSION + 1 }), 'newer-version');
    refused(file({ version: 99 }), 'newer-version');
    refused(file({ version: 0 }), 'not-illusion');
    refused(file({ version: String(EXPORT_VERSION) }), 'not-illusion');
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
      { cubeSpin: 'yes' },
      { wheelSpin: 'yes' },
      { objectSpeed: 3 },
      { objectHue: 361 },
    ]) {
      refused(file({ settings }), 'invalid-values');
    }
  });

  it('refuses a file over the cap before parsing it', () => {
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

describe('the finish in an imported file', () => {
  const file = (settings: Record<string, unknown>): string =>
    JSON.stringify({ app: 'illusion', version: 1, settings });

  it('takes the default when the file has none, and rejects a bad value', () => {
    const old = parseSettingsImport(file({ object: 'cube' }));
    expect(old.ok && old.settings.finish).toBe('none');
    const set = parseSettingsImport(file({ finish: 'stardust' }));
    expect(set.ok && set.settings.finish).toBe('stardust');
    expect(parseSettingsImport(file({ finish: true }))).toEqual({
      ok: false,
      reason: 'invalid-values',
    });
  });
});

describe('Every setting presets in a file', () => {
  const plain: LookEntry = { id: 'a', name: 'A', look: defaultLook() };
  const full: LookEntry = {
    id: 'b',
    name: 'B',
    look: defaultLook(),
    every: everyOf(DEFAULT_SETTINGS, {
      saverOn: true,
      saverAfter: 5,
      saverLook: 'same',
      seeThrough: 20,
    }),
  };
  const text = (every: unknown, version = EXPORT_VERSION): string =>
    file({ version, looks: [{ id: 'a', name: 'A', look: {}, every }] });

  it('writes version 3 only when a preset has every, and reads it back', () => {
    const at = '2026-12-27T00:00:00.000Z';
    expect(buildSettingsExport(DEFAULT_SETTINGS, at, [plain])).toContain('"version": 2');
    const made = buildSettingsExport(DEFAULT_SETTINGS, at, [plain, full]);
    expect(made).toContain('"version": 3');
    expect(parseSettingsImport(made)).toMatchObject({ ok: true, looks: [plain, full] });
  });

  it('drops the retired interval and reads versions 1, 2 and 3', () => {
    for (const version of [1, 2, 3]) {
      for (const interval of [5, 10, 'x']) {
        const out = parseSettingsImport(file({ version, settings: { interval } }));
        expect(out).toEqual({ ok: true, settings: { ...DEFAULT_SETTINGS }, looks: null });
      }
    }
  });

  it('defaults a missing field and refuses anything unknown or bad', () => {
    expect(parseSettingsImport(text({ settings: {} }))).toMatchObject({
      ok: true,
      looks: [{ every: everyOf(DEFAULT_SETTINGS) }],
    });
    expect(parseSettingsImport(text({ settings: {}, app: { saverOn: true } }))).toMatchObject({
      ok: true,
      looks: [{ every: { app: { saverOn: true, saverAfter: 10, seeThrough: 0 } } }],
    });
    for (const every of [
      5,
      {},
      { settings: {}, extra: 1 },
      { settings: { object: 'cube' } },
      { settings: { quality: 'best' } },
      { settings: {}, app: 5 },
      { settings: {}, app: { nope: 1 } },
      { settings: {}, app: { saverAfter: 2 } },
      { settings: {}, app: { saverLook: 'look:NO' } },
      { settings: {}, app: { seeThrough: 80 } },
    ]) {
      refused(text(every), 'invalid-values');
    }
    refused(text({ settings: {} }, 2), 'invalid-values');
  });
});

describe('the reflection in an imported file', () => {
  it('is the middle for a file made before it, settings and presets alike', () => {
    const got = parseSettingsImport(
      file({ looks: [{ id: 'old', name: 'Old', look: { background: 'fraser', enchant: true } }] }),
    );
    expect(got.ok && got.settings.reflection).toBe(50);
    expect(got.ok && got.looks?.[0]?.look.reflection).toBe(50);
  });

  it('is kept from a preset that carries it', () => {
    const got = parseSettingsImport(
      file({ looks: [{ id: 'dim', name: 'Dim', look: { reflection: 15 } }] }),
    );
    expect(got.ok && got.looks?.[0]?.look.reflection).toBe(15);
  });
});
