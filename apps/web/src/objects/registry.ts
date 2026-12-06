import {
  buildCube,
  buildPentagon,
  buildRhombus,
  buildSquare,
  buildTrident,
  buildTriangle,
} from '@pi/geometry';
import type { Shape } from '@pi/geometry';
import type { ObjectId } from '@pi/schema';
import { MobiusObject } from './mobius-object.ts';
import { ShapeObject } from './shape-object.ts';
import type { ShapeObjectOptions } from './shape-object.ts';
import type { ObjectEntry, ObjectEnv } from './types.ts';

function shapeEntry(
  id: ObjectId,
  label: string,
  build: () => Shape,
  options: Partial<ShapeObjectOptions>,
): ObjectEntry {
  const full: ShapeObjectOptions = { float: 'none', spinSeconds: 45, glowSeconds: 6, ...options };
  const spinning = build().spins;
  return {
    id,
    label,
    spinning,
    create: (env: ObjectEnv) => new ShapeObject(build(), env, full),
  };
}

/** Objects in picker order. Adding one here changes no other code. */
export const OBJECTS: readonly ObjectEntry[] = [
  shapeEntry('triangle', 'Endless triangle', buildTriangle, { spinSeconds: 48 }),
  shapeEntry('cube', 'Impossible cube', buildCube, { float: 'bob', glowSeconds: 7 }),
  shapeEntry('trident', 'Impossible trident', buildTrident, { float: 'tilt', glowSeconds: 5 }),
  {
    id: 'mobius',
    label: 'Mobius strip',
    spinning: false,
    create: (env: ObjectEnv) => new MobiusObject(env),
  },
  shapeEntry('square', 'Impossible square', buildSquare, { spinSeconds: 40 }),
  shapeEntry('pentagon', 'Impossible pentagon', buildPentagon, { spinSeconds: 52 }),
  shapeEntry('rhombus', 'Impossible rhombus', buildRhombus, { float: 'bob' }),
];

export function findObject(id: ObjectId): ObjectEntry {
  return OBJECTS.find((o) => o.id === id) ?? (OBJECTS[0] as ObjectEntry);
}
