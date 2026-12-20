import { buildPentagon, buildRhombus, buildSquare, buildTriangle } from '@pi/geometry';
import type { Shape } from '@pi/geometry';
import type { ObjectId } from '@pi/schema';
import { CubeObject } from './cube-object.ts';
import { MobiusObject } from './mobius-object.ts';
import { ShapeObject } from './shape-object.ts';
import type { ShapeObjectOptions } from './shape-object.ts';
import type { ObjectEntry, ObjectEnv } from './types.ts';

const WHEEL_LABELS = ['Clockwise', 'Counter-clockwise'] as const;

function shapeEntry(
  id: ObjectId,
  label: string,
  build: () => Shape,
  options: Partial<ShapeObjectOptions>,
): ObjectEntry {
  const full: ShapeObjectOptions = { spinSeconds: 45, glowSeconds: 6, ...options };
  return {
    id,
    label,
    spinning: build().spins,
    spinOptional: false,
    spinName: 'Rotation',
    spinLabels: WHEEL_LABELS,
    floats: true,
    create: (env: ObjectEnv) => new ShapeObject(build(), env, full),
  };
}

/** Objects in picker order. Adding one here changes no other code. */
export const OBJECTS: readonly ObjectEntry[] = [
  shapeEntry('triangle', 'Endless triangle', buildTriangle, { spinSeconds: 48 }),
  {
    id: 'cube',
    label: 'Cube',
    spinning: false,
    spinOptional: true,
    spinName: 'Spin direction',
    spinLabels: ['Left to right', 'Right to left'],
    floats: true,
    create: (env: ObjectEnv) => new CubeObject(env),
  },
  {
    id: 'mobius',
    label: 'Mobius strip',
    spinning: false,
    spinOptional: false,
    spinName: 'Rotation',
    spinLabels: WHEEL_LABELS,
    floats: false,
    create: (env: ObjectEnv) => new MobiusObject(env),
  },
  shapeEntry('square', 'Impossible square', buildSquare, { spinSeconds: 40 }),
  shapeEntry('pentagon', 'Impossible pentagon', buildPentagon, { spinSeconds: 52 }),
  shapeEntry('rhombus', 'Impossible rhombus', buildRhombus, {}),
];

export function findObject(id: ObjectId): ObjectEntry {
  return OBJECTS.find((o) => o.id === id) ?? (OBJECTS[0] as ObjectEntry);
}
