import { buildPentagon, buildRhombus, buildSquare, buildTriangle } from '@pi/geometry';
import type { Shape } from '@pi/geometry';
import type { ObjectId } from '@pi/schema';
import { CubeObject } from './cube-object.ts';
import { customMesh, customName, customState } from './custom-model.ts';
import { MobiusObject } from './mobius-object.ts';
import { ModelObject } from './model-object.ts';
import { PlaceholderObject } from './placeholder-object.ts';
import { ShapeObject } from './shape-object.ts';
import type { ShapeObjectOptions } from './shape-object.ts';
import type { ObjectEntry, ObjectEnv } from './types.ts';

const WHEEL_LABELS = ['Clockwise', 'Counter-clockwise'] as const;
const SWIVEL_LABELS = ['Left to right', 'Right to left'] as const;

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
    turn: build().spins ? 'wheel' : null,
    spinName: 'Wheel',
    spinLabels: WHEEL_LABELS,
    floats: true,
    finishes: true,
    create: (env: ObjectEnv) => new ShapeObject(build(), env, full),
  };
}

/** Objects in picker order. Adding one here changes no other code. */
export const OBJECTS: readonly ObjectEntry[] = [
  shapeEntry('triangle', 'Endless triangle', buildTriangle, { spinSeconds: 48 }),
  {
    id: 'cube',
    label: 'Cube',
    turn: 'swivel',
    spinName: 'Swivel',
    spinLabels: SWIVEL_LABELS,
    floats: true,
    finishes: true,
    create: (env: ObjectEnv) => new CubeObject(env),
  },
  {
    id: 'mobius',
    label: 'Mobius strip',
    turn: null,
    spinName: 'Wheel',
    spinLabels: WHEEL_LABELS,
    floats: false,
    finishes: true,
    create: (env: ObjectEnv) => new MobiusObject(env),
  },
  shapeEntry('square', 'Impossible square', buildSquare, { spinSeconds: 40 }),
  shapeEntry('pentagon', 'Impossible pentagon', buildPentagon, { spinSeconds: 52 }),
  shapeEntry('rhombus', 'Impossible rhombus', buildRhombus, {}),
  {
    id: 'custom',
    // The name the person gave it, read when asked for.
    get label(): string {
      return customName();
    },
    turn: 'swivel',
    spinName: 'Swivel',
    spinLabels: SWIVEL_LABELS,
    floats: true,
    finishes: false,
    // Nothing shows while the stored model is still being read.
    create: (env: ObjectEnv) => {
      const mesh = customMesh();
      return mesh ? new ModelObject(mesh, env) : new PlaceholderObject();
    },
  },
];

/** The objects that can be picked, cycled to or prepared: your own only once there is one. */
export function availableObjects(): readonly ObjectEntry[] {
  return customState() === 'ready' ? OBJECTS : OBJECTS.filter((o) => o.id !== 'custom');
}

/** With no model of your own, `custom` shows the first object; the saved choice stays. */
export function findObject(id: ObjectId): ObjectEntry {
  if (id === 'custom' && customState() === 'none') return OBJECTS[0] as ObjectEntry;
  return OBJECTS.find((o) => o.id === id) ?? (OBJECTS[0] as ObjectEntry);
}
