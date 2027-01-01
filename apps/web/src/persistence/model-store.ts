import { checkModelMesh, modelsFull } from '@pi/geometry';
import type { ModelMesh } from '@pi/geometry';
import { cleanText, isModelId } from '@pi/schema';
import type { ModelId } from '@pi/schema';

/**
 * The person's own models, one record each in IndexedDB: the cleaned mesh, the name they gave it
 * and its place in the order added, never the file it came from or its date. All are checked again
 * on every read, a bad record never hides the good ones, and nothing here throws.
 */
const DB_NAME = 'project-illusion';
/** 2: one record per model. The single record of version 1 was never released. */
const DB_VERSION = 2;
const STORE = 'models';
const CHANNEL = 'project-illusion:model';
/** The message that says every model went. */
const ALL = '*';

export const MODEL_NAME_MAX = 40;
export const MODEL_NAME_DEFAULT = 'Your object';

export function modelName(value: unknown): string {
  return cleanText(value, MODEL_NAME_MAX) ?? MODEL_NAME_DEFAULT;
}

export interface StoredModel {
  readonly id: ModelId;
  readonly mesh: ModelMesh;
  readonly name: string;
  /** Rises with each model added. */
  readonly order: number;
}

export type AddResult = StoredModel | 'count' | 'total' | 'failed';

/** One channel per window, so a window never hears its own changes. Null where it is missing. */
let channel: BroadcastChannel | null = null;

function channelFor(): BroadcastChannel | null {
  if (channel === null && typeof BroadcastChannel === 'function') {
    channel = new BroadcastChannel(CHANNEL);
  }
  return channel;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    let gaveUp = false;
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const name of Array.from(db.objectStoreNames)) db.deleteObjectStore(name);
      db.createObjectStore(STORE);
    };
    // Another window holds an older version open: fail now, never wait for it.
    request.onblocked = () => {
      gaveUp = true;
      reject(new Error('blocked'));
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
      };
      if (gaveUp) db.close();
      else resolve(db);
    };
    request.onerror = () => {
      reject(new Error('open'));
    };
  });
}

/**
 * One transaction: `act` starts its requests and gives back how to read the answer, which is
 * read once the transaction is done.
 */
async function run<T>(
  mode: IDBTransactionMode,
  act: (store: IDBObjectStore) => () => T,
): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const answer = act(transaction.objectStore(STORE));
      transaction.oncomplete = () => {
        resolve(answer());
      };
      transaction.onabort = () => {
        reject(new Error('aborted'));
      };
    });
  } finally {
    db.close();
  }
}

/** The record as a model, or null when any part of it is not as it was written. */
function check(id: unknown, value: unknown): StoredModel | null {
  const mesh = checkModelMesh(value);
  if (!mesh || !isModelId(id)) return null;
  const { name, order } = value as { name?: unknown; order?: unknown };
  return {
    id,
    mesh,
    name: modelName(name),
    order: typeof order === 'number' && Number.isSafeInteger(order) ? order : 0,
  };
}

/** Reads every record in `store`; `done` gets the good ones. */
function readAll(store: IDBObjectStore, done: (models: StoredModel[]) => void): void {
  const models: StoredModel[] = [];
  const request = store.openCursor();
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) {
      done(models);
      return;
    }
    const model = check(cursor.key, cursor.value);
    if (model) models.push(model);
    cursor.continue();
  };
}

/** Every model that reads, in no set order, or null when the storage could not be read. */
export async function loadModels(): Promise<readonly StoredModel[] | null> {
  try {
    return await run('readonly', (store) => {
      let out: StoredModel[] = [];
      readAll(store, (models) => {
        out = models;
      });
      return () => out;
    });
  } catch {
    return null;
  }
}

/** `none`: there is no such model (or it no longer reads). */
export async function loadModel(id: ModelId): Promise<StoredModel | 'none' | 'failed'> {
  try {
    return await run('readonly', (store) => {
      const request = store.get(id);
      return () => check(id, request.result) ?? 'none';
    });
  } catch {
    return 'failed';
  }
}

function newId(): ModelId {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return `model:${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** Writes one new record, unless the limits say there is no room for it. */
export async function addModel(mesh: ModelMesh, name: string): Promise<AddResult> {
  const { positions, normals, tones, indices } = mesh;
  const id = newId();
  try {
    const result = await run('readwrite', (store) => {
      let out: AddResult = 'failed';
      // The limits are read in the same transaction as the write, so two windows cannot pass.
      readAll(store, (models) => {
        const full = modelsFull(
          models.map((m) => m.mesh.indices.length / 3),
          indices.length / 3,
        );
        if (full) {
          out = full;
          return;
        }
        const order = models.reduce((most, m) => Math.max(most, m.order), 0) + 1;
        const record = { positions, normals, tones, indices, name: modelName(name), order };
        store.add(record, id);
        out = { id, mesh, name: record.name, order };
      });
      return () => out;
    });
    if (typeof result === 'object') channelFor()?.postMessage(id);
    return result;
  } catch {
    return 'failed';
  }
}

/** Returns false when storage refused, or the model is gone: it is never written back. */
export async function renameModel(id: ModelId, name: string): Promise<boolean> {
  try {
    const done = await run('readwrite', (store) => {
      let found = false;
      const request = store.get(id);
      request.onsuccess = () => {
        const record = request.result as object | undefined;
        if (!record) return;
        found = true;
        store.put({ ...record, name: modelName(name) }, id);
      };
      return () => found;
    });
    if (done) channelFor()?.postMessage(id);
    return done;
  } catch {
    return false;
  }
}

async function erase(
  act: (store: IDBObjectStore) => IDBRequest,
  message: string,
): Promise<boolean> {
  try {
    await run('readwrite', (store) => {
      act(store);
      return () => undefined;
    });
    channelFor()?.postMessage(message);
    return true;
  } catch {
    return false;
  }
}

/** Returns false when storage refused. */
export function removeModel(id: ModelId): Promise<boolean> {
  return erase((store) => store.delete(id), id);
}

/** Every model, for "Delete data". Returns false when storage refused. */
export function clearModels(): Promise<boolean> {
  return erase((store) => store.clear(), ALL);
}

/**
 * Calls `onChange` with the id of a model another window of the app saved, renamed or deleted, or
 * null when it deleted them all.
 */
export function watchModels(onChange: (id: ModelId | null) => void): void {
  channelFor()?.addEventListener('message', (e: MessageEvent) => {
    if (e.data === ALL) onChange(null);
    else if (isModelId(e.data)) onChange(e.data);
  });
}
