import { describe, expect, it } from 'vitest';
import { cleanText, safeName } from './text.ts';

describe('cleanText', () => {
  it('returns null for non-strings and for text with nothing left', () => {
    expect(cleanText(undefined)).toBeNull();
    expect(cleanText(12)).toBeNull();
    expect(cleanText({})).toBeNull();
    expect(cleanText('')).toBeNull();
    expect(cleanText('   \t\n ')).toBeNull();
    expect(cleanText('\u0000\u0007\u202e')).toBeNull();
  });

  it('keeps plain text and trims it', () => {
    expect(cleanText('  Build passed  ')).toBe('Build passed');
    expect(cleanText('Zażółć gęślą jaźń')).toBe('Zażółć gęślą jaźń');
  });

  it('strips control, bidi override, line separator and BOM characters', () => {
    expect(cleanText('a\u0000b\u001fc\u007fd\u009fe')).toBe('abcde');
    expect(cleanText('a\u202ab\u202ec')).toBe('abc');
    expect(cleanText('a\u2066b\u2069c')).toBe('abc');
    expect(cleanText('a\u2028b\u2029c')).toBe('abc');
    expect(cleanText('\ufeffhello')).toBe('hello');
    expect(cleanText('line1\nline2')).toBe('line1line2');
  });

  it('keeps characters just outside the stripped ranges', () => {
    expect(cleanText('a\u00a0b')).toBe('a\u00a0b');
    expect(cleanText('a\u2030b')).toBe('a\u2030b');
    expect(cleanText('a\u2065b\u206ac')).toBe('a\u2065b\u206ac');
  });

  it('caps the length at 200 unless told otherwise', () => {
    expect(cleanText('x'.repeat(500))).toBe('x'.repeat(200));
    expect(cleanText('x'.repeat(500), 10)).toBe('x'.repeat(10));
  });

  it('does not end on half of a surrogate pair', () => {
    const text = 'ab' + '😀';
    expect(cleanText(text, 3)).toBe('ab');
    expect(cleanText(text, 4)).toBe(text);
  });

  it('handles a huge string without reading all of it', () => {
    const huge = 'y'.repeat(5_000_000);
    expect(cleanText(huge, 5)).toBe('yyyyy');
  });
});

describe('safeName', () => {
  const name = (value: unknown): string | null => safeName(value, 40);

  it('turns a file name into a safe one', () => {
    expect(name('def read().glb')).toBe('def_read');
    expect(name('Firefly.GLB')).toBe('Firefly');
    expect(name('my-ship v2.glb')).toBe('my-ship_v2');
    expect(name('a__b.glb.glb')).toBe('a_b_glb');
    expect(name('CON.glb')).toBe('CON');
  });

  it('keeps letters of any script with their marks', () => {
    expect(name('หิ่งห้อย น้ำ.glb')).toBe('หิ่งห้อย_น้ำ');
    expect(name('Cafe\u0301.glb')).toBe('Caf\u00e9');
  });

  it('replaces emoji, paths and markup', () => {
    expect(name('🚀 ship ❤️.glb')).toBe('ship');
    expect(name('../../etc/passwd')).toBe('etc_passwd');
    expect(name('<img src=x>')).toBe('img_src_x');
    expect(name('a\u202eb.glb')).toBe('ab');
  });

  it('gives null when nothing is left', () => {
    for (const value of ['', '.glb', '()!?.glb', '___---', '❤️🚀', '\u0301', 7, null]) {
      expect(name(value)).toBeNull();
    }
  });

  it('caps a long name without splitting a character', () => {
    expect(name(`${'x'.repeat(5000)}.glb`)).toBe('x'.repeat(40));
    expect(name(`${'x'.repeat(39)}𠮷.glb`)).toBe('x'.repeat(39));
    expect(name(`${'x'.repeat(39)} y.glb`)).toBe('x'.repeat(39));
  });
});
