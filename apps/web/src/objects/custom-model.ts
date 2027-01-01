import type { ModelMesh } from '@pi/geometry';
import type { ModelId } from '@pi/schema';
import { loadModel, loadModels, watchModels } from '../persistence/model-store.ts';
import type { StoredModel } from '../persistence/model-store.ts';
import type { AppStore } from '../store/state.ts';

/** A read that takes longer than this counts as failed, so no object is left invisible. */
const READ_LIMIT_MS = 3000;

/** The ids whose shape came, changed or went; null when the list was first read. */
export type ShapeListener = (ids: readonly ModelId[] | null) => void;

let loaded = false;
/** In the order added. A new array on every change, so a caller may keep what it made from one. */
let list: readonly StoredModel[] = [];
const byId = new Map<ModelId, StoredModel>();
/** Counts every change of the list, a new name too. */
let revision = 0;
/** For each model changed since the start, the count at that change: an older read is dropped. */
const changedAt = new Map<ModelId, number>();
let clock = 0;
const shapeListeners = new Set<ShapeListener>();
const listeners = new Set<() => void>();

export function modelsLoaded(): boolean {
  return loaded;
}

export function customModels(): readonly StoredModel[] {
  return list;
}

export function customModel(id: ModelId): StoredModel | undefined {
  return byId.get(id);
}

/** Tells the watchers of `ids` (shapes, then the list). */
function publish(ids: readonly ModelId[] | null): void {
  list = [...byId.values()].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  revision += 1;
  if (ids === null || ids.length > 0) for (const listener of shapeListeners) listener(ids);
  for (const listener of listeners) listener();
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

function stamp(id: ModelId): number {
  clock += 1;
  changedAt.set(id, clock);
  return clock;
}

/** Puts `next` under `id` (none: takes it out) and says whether the shape changed. */
function put(id: ModelId, next: StoredModel | null): boolean {
  const had = byId.get(id);
  if (!next) return byId.delete(id);
  // Only renamed: the mesh in hand stays, so nothing is rebuilt.
  const same = had !== undefined && sameShape(had.mesh, next.mesh);
  byId.set(id, same ? { ...next, mesh: had.mesh } : next);
  return !same;
}

/** A model saved or renamed in this window. */
export function setCustomModel(model: StoredModel): void {
  stamp(model.id);
  publish(put(model.id, model) ? [model.id] : []);
}

/** A model deleted in this window. */
export function dropCustomModel(id: ModelId): void {
  stamp(id);
  publish(put(id, null) ? [id] : []);
}

/** Reads one model another window changed. A later change of it wins over what was read. */
async function reread(id: ModelId): Promise<void> {
  const ticket = stamp(id);
  const stored = await loadModel(id);
  // A failed read keeps the model that is there.
  if (changedAt.get(id) !== ticket || stored === 'failed') return;
  publish(put(id, stored === 'none' ? null : stored) ? [id] : []);
}

async function readList(): Promise<void> {
  const start = clock;
  const limit = window.setTimeout(() => {
    // Not an answer: one that still comes is applied.
    loaded = true;
    publish(null);
  }, READ_LIMIT_MS);
  const stored = await loadModels();
  window.clearTimeout(limit);
  for (const model of stored ?? []) {
    // Changed while the list was being read: the newer state stands.
    if ((changedAt.get(model.id) ?? 0) <= start) put(model.id, model);
  }
  loaded = true;
  publish(null);
}

/** Calls `listener` when a shape comes, changes or goes. */
export function onModelShapes(listener: ShapeListener): void {
  shapeListeners.add(listener);
}

/**
 * For each window that draws objects, once at start: reads the stored models, follows the other
 * windows, and counts every change in the store as `modelRevision`.
 */
export function followCustomModels(store: AppStore): void {
  listeners.add(() => {
    store.set({ modelRevision: revision });
  });
  watchModels((id) => {
    if (id !== null) {
      void reread(id);
      return;
    }
    const gone = [...byId.keys()];
    gone.forEach(stamp);
    byId.clear();
    publish(gone);
  });
  void readList();
}
