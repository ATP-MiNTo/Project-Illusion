import { describe, expect, it } from 'vitest';
import {
  LOOKS_MAX,
  LOOKS_STORAGE_VERSION,
  LOOK_KEYS,
  STARTER_LOOKS,
  activeLookId,
  defaultLook,
  lookEquals,
  lookKey,
  lookOf,
  makeLookId,
  parseLooksStored,
  parseLooksStrict,
  serialiseLooks,
  starterLooks,
  uniqueLookName,
  EVERY_KEYS,
  everyOf,
  presetPatch,
} from './looks.ts';
import type { LookEntry } from './looks.ts';
import { DEFAULT_SETTINGS } from './settings.ts';

const entry = (id: string, name = id, over: Partial<ReturnType<typeof defaultLook>> = {}) => ({
  id,
  name,
  look: { ...defaultLook(), ...over },
});

describe('the look fields', () => {
  it('are the 39 settings a person sees, all of them real settings', () => {
    expect(LOOK_KEYS).toHaveLength(39);
    expect(new Set(LOOK_KEYS).size).toBe(39);
    for (const key of LOOK_KEYS) expect(key in DEFAULT_SETTINGS).toBe(true);
    for (const global of ['quality', 'updateCheck', 'soundSensitivity', 'autoHide']) {
      expect((LOOK_KEYS as readonly string[]).includes(global)).toBe(false);
    }
  });

  it('are read from settings and compared field by field', () => {
    const a = lookOf({ ...DEFAULT_SETTINGS, quality: 'low', object: 'cube' });
    expect(a.object).toBe('cube');
    expect('quality' in a).toBe(false);
    expect(lookEquals(a, { ...a })).toBe(true);
    expect(lookEquals(a, { ...a, size: 1.25 })).toBe(false);
    expect(lookKey(a)).toBe(lookKey({ ...a }));
    expect(lookKey(a)).not.toBe(lookKey({ ...a, size: 1.25 }));
  });
});

describe('Match pace in a look', () => {
  it('is saved with a preset, and off in one saved before it', () => {
    expect(lookOf({ ...DEFAULT_SETTINGS, soundPace: true }).soundPace).toBe(true);
    const stored = serialiseLooks([entry('a', 'A', { soundPace: true })]);
    expect(parseLooksStored(stored)[0]?.look.soundPace).toBe(true);
    expect(parseLooksStrict([{ id: 'x', name: 'X', look: {} }])?.[0]?.look.soundPace).toBe(false);
  });
});

describe('activeLookId', () => {
  it('is the first look equal to the current one, or null', () => {
    const list = [entry('a', 'A', { object: 'cube' }), entry('b', 'B', { object: 'cube' })];
    expect(activeLookId(list, { ...defaultLook(), object: 'cube' })).toBe('a');
    expect(activeLookId(list, defaultLook())).toBeNull();
    expect(activeLookId([], defaultLook())).toBeNull();
  });
});

describe('makeLookId and uniqueLookName', () => {
  it('makes a plain unique id', () => {
    expect(makeLookId('Night calm', [])).toBe('night-calm');
    expect(makeLookId('Night calm', ['night-calm'])).toBe('night-calm-2');
    expect(makeLookId('Night calm', ['night-calm', 'night-calm-2'])).toBe('night-calm-3');
    expect(makeLookId('  ★★★  ', [])).toBe('look');
    const long = makeLookId('a'.repeat(80), ['a'.repeat(36)]);
    expect(long).toMatch(/^[a-z0-9-]{1,40}$/);
    expect(long).toBe(`${'a'.repeat(36)}-2`);
  });

  it('adds a number to a name that is taken, and stays within 40 characters', () => {
    expect(uniqueLookName('Calm', [])).toBe('Calm');
    expect(uniqueLookName('Calm', ['calm'])).toBe('Calm (2)');
    expect(uniqueLookName('Calm', ['Calm', 'Calm (2)'])).toBe('Calm (3)');
    expect(uniqueLookName('  ', [])).toBeNull();
    const taken = 'n'.repeat(40);
    const got = uniqueLookName(taken, [taken]);
    expect(got).toBe(`${'n'.repeat(36)} (2)`);
    expect(got?.length).toBe(40);
    expect(uniqueLookName('a\u0007b', [])).toBe('ab');
  });
});

describe('the starters', () => {
  it('are four looks over the default look, with the welcome colours', () => {
    const list = starterLooks();
    expect(list.map((l) => l.id)).toEqual(['graphite', 'night-calm', 'focus', 'sunday']);
    expect(list[0]?.look).toMatchObject({
      object: 'cube',
      background: 'tunnel',
      objectStrength: 0,
    });
    expect(list[3]?.look).toMatchObject({ object: 'square', background: 'cafe' });
    for (const s of STARTER_LOOKS) {
      expect(s.summary).not.toBe('');
      expect(s.look.size).toBe(DEFAULT_SETTINGS.size);
    }
  });

  it('are returned as copies', () => {
    const a = starterLooks();
    const first = a[0];
    expect(first).toBeDefined();
    if (first) (first.look as { object: string }).object = 'mobius';
    expect(starterLooks()[0]?.look.object).toBe('cube');
  });
});

describe('parseLooksStored and serialiseLooks', () => {
  it('give the starters for nothing stored or text that is not ours', () => {
    expect(parseLooksStored(null)).toEqual(starterLooks());
    for (const text of ['', '{', 'null', '[]', '{"version":2,"looks":[]}', '{"version":1}']) {
      expect(parseLooksStored(text)).toEqual(starterLooks());
    }
  });

  it('round trips, and an empty list stays empty', () => {
    const list: LookEntry[] = [entry('a', 'Alpha', { object: 'mobius' }), entry('b', 'Beta')];
    expect(parseLooksStored(serialiseLooks(list))).toEqual(list);
    expect(parseLooksStored(serialiseLooks([]))).toEqual([]);
  });

  it('keeps a stored empty list empty: deleted starters never come back', () => {
    expect(parseLooksStored('{"version":1,"looks":[]}')).toEqual([]);
    // Only a missing key (or text that is not ours) gives the starters.
    expect(parseLooksStored(null)).toHaveLength(4);
  });

  it('drops bad entries and defaults bad fields', () => {
    const text = JSON.stringify({
      version: 1,
      looks: [
        'x',
        { id: 'BAD', name: 'x', look: {} },
        { id: 'ok', name: '  ', look: {} },
        { id: 'a', name: 'A\u0007', look: { object: 'sphere', size: 1.25, extra: 1 } },
        { id: 'a', name: 'Dup', look: {} },
        { id: 'b', name: 'B', look: 'nope' },
        { id: 'c', name: 'C' },
      ],
    });
    const got = parseLooksStored(text);
    expect(got.map((l) => [l.id, l.name])).toEqual([
      ['a', 'A'],
      ['b', 'B'],
      ['c', 'C'],
    ]);
    expect(got[0]?.look).toEqual({ ...defaultLook(), size: 1.25 });
    expect(got[1]?.look).toEqual(defaultLook());
  });

  it('keeps at most 24', () => {
    const many = Array.from({ length: LOOKS_MAX + 5 }, (_, i) => entry(`l${String(i)}`));
    expect(parseLooksStored(serialiseLooks(many))).toHaveLength(LOOKS_MAX);
    expect(
      parseLooksStored(JSON.stringify({ version: 1, looks: many })).map((l) => l.id),
    ).toHaveLength(LOOKS_MAX);
  });
});

describe('parseLooksStrict', () => {
  it('takes a clean list and fills the missing fields', () => {
    expect(parseLooksStrict([{ id: 'a', name: 'A', look: {} }])).toEqual([entry('a', 'A')]);
    expect(parseLooksStrict([])).toEqual([]);
  });

  it('refuses anything else', () => {
    for (const bad of [
      null,
      {},
      'x',
      [1],
      [{ id: 'a', name: 'A' }],
      [{ id: 'a', name: 'A', look: null }],
    ]) {
      expect(parseLooksStrict(bad)).toBeNull();
    }
  });
});

describe('the finish setting', () => {
  it('is a look field that defaults to none and loads from old saves', () => {
    expect(defaultLook().finish).toBe('none');
    expect(lookOf({ ...DEFAULT_SETTINGS, finish: 'liquid' }).finish).toBe('liquid');
    const old = JSON.stringify({
      version: LOOKS_STORAGE_VERSION,
      looks: [{ id: 'old', name: 'Old', look: { object: 'cube' } }],
    });
    expect(parseLooksStored(old)[0]?.look.finish).toBe('none');
    expect(parseLooksStrict([{ id: 'old', name: 'Old', look: {} }])?.[0]?.look.finish).toBe('none');
    expect(parseLooksStrict([{ id: 'x', name: 'X', look: { finish: 'gold' } }])).toBeNull();
  });
});

describe('Enchant in a look', () => {
  it('is a look field that defaults to off and loads from old saves', () => {
    expect(defaultLook().enchant).toBe(false);
    expect(lookOf({ ...DEFAULT_SETTINGS, enchant: true }).enchant).toBe(true);
    const old = [{ id: 'old', name: 'Old', look: { object: 'cube', background: 'waves' } }];
    const stored = JSON.stringify({ version: LOOKS_STORAGE_VERSION, looks: old });
    expect(parseLooksStored(stored)[0]?.look.enchant).toBe(false);
    expect(parseLooksStrict(old)?.[0]?.look.enchant).toBe(false);
  });
});

describe('dust detail and the frame rate in a look', () => {
  it('saves the dust detail and leaves the frame rate global', () => {
    expect(lookOf({ ...DEFAULT_SETTINGS, dustDetail: 80 }).dustDetail).toBe(80);
    expect('richFps' in lookOf(DEFAULT_SETTINGS)).toBe(false);
  });
});

describe('the reflection in a look', () => {
  it('is a look field that loads as the middle from old presets', () => {
    expect(defaultLook().reflection).toBe(50);
    const old = [{ id: 'old', name: 'Old', look: { background: 'fraser', enchant: true } }];
    const stored = JSON.stringify({ version: LOOKS_STORAGE_VERSION, looks: old });
    expect(parseLooksStored(stored)[0]?.look.reflection).toBe(50);
    expect(parseLooksStrict(old)?.[0]?.look.reflection).toBe(50);
  });

  it('is carried by a preset, and a bad one is refused on import', () => {
    const look = lookOf({ ...DEFAULT_SETTINGS, reflection: 15 });
    expect(presetPatch({ id: 'a', name: 'A', look }).reflection).toBe(15);
    const stored = serialiseLooks([{ id: 'a', name: 'A', look }]);
    expect(parseLooksStored(stored)[0]?.look.reflection).toBe(15);
    expect(parseLooksStrict([{ id: 'x', name: 'X', look: { reflection: 33 } }])).toBeNull();
  });
});

describe('the keys of an Every setting preset', () => {
  it('are with the look keys every setting, each once', () => {
    const all = [...LOOK_KEYS, ...EVERY_KEYS];
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual(Object.keys(DEFAULT_SETTINGS).sort());
  });
});

describe('presets that hold every setting', () => {
  const every = everyOf({ ...DEFAULT_SETTINGS, quality: 'max' });
  const full = { ...entry('full'), every };

  it('apply the picture and the rest, or only the picture', () => {
    expect(presetPatch(full)).toEqual({ ...defaultLook(), ...every.settings });
    expect(presetPatch(entry('plain'))).toEqual(defaultLook());
  });

  it('are active only while every saved value holds', () => {
    expect(activeLookId([full], { ...DEFAULT_SETTINGS, quality: 'max' })).toBe('full');
    expect(activeLookId([full], DEFAULT_SETTINGS)).toBeNull();
    expect(activeLookId([entry('plain')], DEFAULT_SETTINGS)).toBe('plain');
  });

  const stored = (extra: unknown) =>
    parseLooksStored(
      JSON.stringify({
        version: LOOKS_STORAGE_VERSION,
        looks: [{ id: 'a', name: 'A', look: {}, every: extra }],
      }),
    )[0];

  it('are kept leniently when stored', () => {
    expect(stored(5)?.every).toBeUndefined();
    expect(stored(undefined)?.every).toBeUndefined();
    expect(stored({})?.every).toEqual(everyOf(DEFAULT_SETTINGS));
    expect(stored({ settings: { quality: 'max', screenAwake: 'x' } })?.every?.settings).toEqual(
      every.settings,
    );
    expect(
      stored({ settings: {}, app: { saverOn: 'x', seeThrough: 10, odd: 1 } })?.every?.app,
    ).toEqual({ saverOn: false, saverAfter: 10, saverLook: 'same', seeThrough: 10 });
    const app = everyOf(DEFAULT_SETTINGS, {
      saverOn: true,
      saverAfter: 1,
      saverLook: 'look:a',
      seeThrough: 5,
    });
    expect(stored(app)?.every).toEqual(app);
  });

  it('never get the id "same", which the screensaver route keeps for the current look', () => {
    expect(makeLookId('Same', [])).toBe('same-2');
  });
});

describe('the aura in a look', () => {
  it('is on in the default look and in a look saved without it', () => {
    expect(defaultLook().aura).toBe(true);
    const old = [{ id: 'old', name: 'Old', look: { object: 'cube' } }];
    const stored = JSON.stringify({ version: LOOKS_STORAGE_VERSION, looks: old });
    expect(parseLooksStored(stored)[0]?.look.aura).toBe(true);
    expect(parseLooksStrict(old)?.[0]?.look.aura).toBe(true);
  });

  it('keeps off, and a bad stored value becomes on', () => {
    const look = lookOf({ ...DEFAULT_SETTINGS, aura: false });
    expect(presetPatch({ id: 'a', name: 'A', look }).aura).toBe(false);
    const bad = [{ id: 'x', name: 'X', look: { aura: 'no' } }];
    const stored = JSON.stringify({ version: LOOKS_STORAGE_VERSION, looks: bad });
    expect(parseLooksStored(stored)[0]?.look.aura).toBe(true);
  });
});
