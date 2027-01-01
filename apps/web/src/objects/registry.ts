import { buildPentagon, buildRhombus, buildSquare, buildTriangle } from '@pi/geometry';
import type { Shape } from '@pi/geometry';
import { isModelId } from '@pi/schema';
import type { ModelId, ObjectId } from '@pi/schema';
import { CubeObject } from './cube-object.ts';
import { customModel, customModels, modelsLoaded } from './custom-model.ts';
import { MODEL_NAME_DEFAULT } from '../persistence/model-store.ts';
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
    create: (env: ObjectEnv) => new CubeObject(env),
  },
  {
    id: 'mobius',
    label: 'Mobius strip',
    turn: null,
    spinName: 'Wheel',
    spinLabels: WHEEL_LABELS,
    floats: false,
    create: (env: ObjectEnv) => new MobiusObject(env),
  },
  shapeEntry('square', 'Impossible square', buildSquare, { spinSeconds: 40 }),
  shapeEntry('pentagon', 'Impossible pentagon', buildPentagon, { spinSeconds: 52 }),
  shapeEntry('rhombus', 'Impossible rhombus', buildRhombus, {}),
];

/** One entry per model of your own, made when first asked for and then kept. */
const modelEntries = new Map<ModelId, ObjectEntry>();

function modelEntry(id: ModelId): ObjectEntry {
  let entry = modelEntries.get(id);
  if (!entry) {
    entry = {
      id,
      // The name the person gave it, read when asked for.
      get label(): string {
        return customModel(id)?.name ?? MODEL_NAME_DEFAULT;
      },
      turn: 'swivel',
      spinName: 'Swivel',
      spinLabels: SWIVEL_LABELS,
      floats: true,
      // Nothing shows while the stored models are still being read.
      create: (env: ObjectEnv) => {
        const model = customModel(id);
        return model ? new ModelObject(model.mesh, env) : new PlaceholderObject();
      },
    };
    modelEntries.set(id, entry);
  }
  return entry;
}

let listed: ReturnType<typeof customModels> | null = null;
let available: readonly ObjectEntry[] = OBJECTS;

/** The objects that can be picked, cycled to or prepared: the built-in ones, then your own. */
export function availableObjects(): readonly ObjectEntry[] {
  const models = customModels();
  if (models !== listed) {
    listed = models;
    available = [...OBJECTS, ...models.map((m) => modelEntry(m.id))];
  }
  return available;
}

/** A model that is not there shows the first object; the saved choice stays. */
export function findObject(id: ObjectId): ObjectEntry {
  if (isModelId(id) && (!modelsLoaded() || customModel(id))) return modelEntry(id);
  return OBJECTS.find((o) => o.id === id) ?? (OBJECTS[0] as ObjectEntry);
}
