import type { ModelMesh } from '@pi/geometry';
import { MODEL_NAME_DEFAULT, loadModel, watchModel } from '../persistence/model-store.ts';
import type { AppStore } from '../store/state.ts';

/** `loading`: not read yet. `none`: no model (or one that cannot be read). */
export type CustomState = 'loading' | 'none' | 'ready';

/** A read that takes longer than this counts as failed, so the object is never left invisible. */
const READ_LIMIT_MS = 3000;

let state: CustomState = 'loading';
let mesh: ModelMesh | null = null;
let name = MODEL_NAME_DEFAULT;
/** Counts the changes of the shape; a new name alone leaves it. */
let revision = 0;
/** The newest read or change. An older read that answers later is dropped. */
let latest = 0;
const listeners = new Set<() => void>();

export function customState(): CustomState {
  return state;
}

export function customMesh(): ModelMesh | null {
  return mesh;
}

export function customName(): string {
  return name;
}

function apply(next: ModelMesh | null, nextName: string): void {
  const nextState = next ? 'ready' : 'none';
  if (next !== mesh || nextState !== state) revision += 1;
  mesh = next;
  state = nextState;
  name = nextName;
  for (const listener of listeners) listener();
}

/** The model changed in this window: a new one, a new name, or none. */
export function setCustomModel(next: ModelMesh | null, nextName = MODEL_NAME_DEFAULT): void {
  latest += 1;
  apply(next, nextName);
}

function sameArray(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function sameShape(a: ModelMesh, b: ModelMesh): boolean {
  return (
    sameArray(a.positions, b.positions) &&
    sameArray(a.normals, b.normals) &&
    sameArray(a.tones, b.tones) &&
    sameArray(a.indices, b.indices)
  );
}

/** Reads the stored model. A change made while it is being read wins over what was read. */
async function read(): Promise<void> {
  latest += 1;
  const ticket = latest;
  const limit = window.setTimeout(() => {
    // Not a change: an answer that still comes is applied.
    if (ticket === latest && state === 'loading') apply(null, MODEL_NAME_DEFAULT);
  }, READ_LIMIT_MS);
  const stored = await loadModel();
  window.clearTimeout(limit);
  if (ticket !== latest) return;
  // A failed re-read keeps the model that is showing.
  if (stored.state === 'failed' && state !== 'loading') return;
  if (stored.state !== 'found') {
    apply(null, MODEL_NAME_DEFAULT);
    return;
  }
  // Another window only renamed it: the shape in hand stays, so nothing is rebuilt.
  apply(mesh && sameShape(mesh, stored.mesh) ? mesh : stored.mesh, stored.name);
}

/**
 * For each window that draws objects, once at start: reads the stored model, follows the other
 * windows, and puts every change in the store as `modelRevision` and `modelName`.
 */
export function followCustomModel(store: AppStore): void {
  listeners.add(() => {
    store.set({ modelRevision: revision, modelName: name });
  });
  watchModel(() => {
    void read();
  });
  void read();
}
