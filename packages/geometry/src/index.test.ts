import { describe, expect, it } from 'vitest';
import * as geometry from './index.ts';

describe('package entry', () => {
  it('exports the builders and helpers', () => {
    for (const name of [
      'buildFrameBox',
      'buildMobius',
      'buildPentagon',
      'buildRhombus',
      'buildSquare',
      'buildTriangle',
      'frameBoxRoutePoint',
      'mobiusSurfacePoint',
      'signedArea',
    ] as const) {
      expect(typeof geometry[name]).toBe('function');
    }
  });
});
