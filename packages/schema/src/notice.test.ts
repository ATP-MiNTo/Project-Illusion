import { describe, expect, it } from 'vitest';
import {
  NOTICE_PRIORITIES,
  NOTICE_TYPES,
  isAppId,
  isNoticePriority,
  isNoticeType,
} from './notice.ts';

describe('notice guards', () => {
  it('accepts each listed type and priority', () => {
    for (const t of NOTICE_TYPES) expect(isNoticeType(t)).toBe(true);
    for (const p of NOTICE_PRIORITIES) expect(isNoticePriority(p)).toBe(true);
  });

  it('rejects unknown values and non-strings', () => {
    for (const v of ['pr.closed', '', 'PR.MERGED', 1, null, undefined, {}, ['pr.new']]) {
      expect(isNoticeType(v)).toBe(false);
    }
    for (const v of ['critical', '', 'High', 0, null, undefined]) {
      expect(isNoticePriority(v)).toBe(false);
    }
  });

  it('accepts app ids of 1 to 32 lower case letters, digits and hyphens', () => {
    expect(isAppId('a')).toBe(true);
    expect(isAppId('home-base-2')).toBe(true);
    expect(isAppId('a'.repeat(32))).toBe(true);
  });

  it('rejects other app ids', () => {
    expect(isAppId('')).toBe(false);
    expect(isAppId('a'.repeat(33))).toBe(false);
    expect(isAppId('Upper')).toBe(false);
    expect(isAppId('with space')).toBe(false);
    expect(isAppId('under_score')).toBe(false);
    expect(isAppId('line\nbreak')).toBe(false);
    expect(isAppId(5)).toBe(false);
    expect(isAppId(null)).toBe(false);
  });
});
