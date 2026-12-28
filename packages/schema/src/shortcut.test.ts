import { describe, expect, it } from 'vitest';
import { DEFAULT_SHORTCUT, keyToken, parseShortcut, recordKey, shortcutCaps } from './shortcut.ts';
import type { KeyPress } from './shortcut.ts';

const press = (over: Partial<KeyPress>): KeyPress => ({
  key: 'i',
  code: 'KeyI',
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...over,
});

describe('keyToken', () => {
  it('names letters, digits, F-keys and the listed keys, and nothing else', () => {
    expect(keyToken('KeyI')).toBe('i');
    expect(keyToken('Digit7')).toBe('7');
    expect(keyToken('F1')).toBe('f1');
    expect(keyToken('F24')).toBe('f24');
    expect(keyToken('PageDown')).toBe('pagedown');
    expect(keyToken('BracketLeft')).toBe('bracketleft');
    for (const code of ['F25', 'F0', 'Enter', 'Tab', 'Escape', 'Numpad1', '']) {
      expect(keyToken(code)).toBeNull();
    }
  });
});

describe('parseShortcut', () => {
  it('takes combos in the fixed order, with a strong modifier or an F-key', () => {
    for (const combo of [DEFAULT_SHORTCUT, 'ctrl-shift-f9', 'f8', 'shift-f8', 'cmd-space']) {
      expect(parseShortcut(combo)).toBe(combo);
    }
  });

  it('refuses everything else', () => {
    for (const combo of [
      '',
      'i',
      'shift-i',
      'alt-ctrl-i',
      'ctrl-ctrl-i',
      'ctrl-',
      'ctrl-enter',
      'win-i',
      'Ctrl-i',
      'ctrl-f25',
      'x'.repeat(41),
      5,
      null,
    ]) {
      expect(parseShortcut(combo)).toBeNull();
    }
  });
});

describe('shortcutCaps', () => {
  it('writes the key caps', () => {
    expect(shortcutCaps('ctrl-alt-i')).toEqual(['Ctrl', 'Alt', 'I']);
    expect(shortcutCaps('shift-cmd-pageup')).toEqual(['Shift', 'Cmd', 'Page Up']);
    expect(shortcutCaps('f12')).toEqual(['F12']);
    expect(shortcutCaps('ctrl-slash')).toEqual(['Ctrl', '/']);
  });
});

describe('recordKey', () => {
  it('waits while only modifiers are held', () => {
    expect(recordKey(press({ key: 'Control', ctrlKey: true }), false)).toEqual({
      kind: 'held',
      caps: ['Ctrl'],
    });
    expect(recordKey(press({ key: 'Meta', metaKey: true }), false)).toEqual({
      kind: 'held',
      caps: ['Win'],
    });
    expect(recordKey(press({ key: 'Meta', metaKey: true }), true)).toEqual({
      kind: 'held',
      caps: ['Cmd'],
    });
  });

  it('makes a combo from a strong modifier or an F-key alone', () => {
    expect(recordKey(press({ ctrlKey: true, altKey: true, shiftKey: true }), false)).toEqual({
      kind: 'combo',
      combo: 'ctrl-alt-shift-i',
    });
    expect(recordKey(press({ metaKey: true }), true)).toEqual({ kind: 'combo', combo: 'cmd-i' });
    expect(recordKey(press({ key: 'F8', code: 'F8' }), false)).toEqual({
      kind: 'combo',
      combo: 'f8',
    });
  });

  it('asks for a modifier, and refuses the Windows key and unknown keys', () => {
    expect(recordKey(press({}), false)).toEqual({ kind: 'need-modifier' });
    expect(recordKey(press({ shiftKey: true }), false)).toEqual({ kind: 'need-modifier' });
    expect(recordKey(press({ key: 'Enter', code: 'Enter' }), false)).toEqual({
      kind: 'need-modifier',
    });
    expect(recordKey(press({ metaKey: true }), false)).toEqual({
      kind: 'unavailable',
      caps: ['Win', 'I'],
    });
    expect(recordKey(press({ key: 'Enter', code: 'Enter', ctrlKey: true }), false)).toEqual({
      kind: 'unavailable',
      caps: ['Ctrl', 'Enter'],
    });
  });
});
