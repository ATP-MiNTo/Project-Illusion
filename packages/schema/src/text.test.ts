import { describe, expect, it } from 'vitest';
import { cleanText } from './text.ts';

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
