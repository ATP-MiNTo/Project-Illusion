import { checkModelMesh } from '@pi/geometry';
import type { ModelMesh } from '@pi/geometry';
import { cleanText } from '@pi/schema';

/**
 * The person's own model, one record in IndexedDB: the cleaned mesh and the name they gave it,
 * never the file it came from or its date. Both are checked again on every read, and nothing here
 * throws.
 */
const DB_NAME = 'project-illusion';
const STORE = 'model';
const KEY = 'model';
const CHANNEL = 'project-illusion:model';

export const MODEL_NAME_MAX = 40;
export const MODEL_NAME_DEFAULT = 'Your object';

export function modelName(value: unknown): string {
  return cleanText(value, MODEL_NAME_MAX) ?? MODEL_NAME_DEFAULT;
}

export type StoredModel =
  | { readonly state: 'found'; readonly mesh: ModelMesh; readonly name: string }
  | { readonly state: 'none' }
  | { readonly state: 'failed' };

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
    const request = window.indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(new Error('open'));
    };
  });
}

/** One request in its own transaction. Resolves once the transaction is done. */
async function run(
  mode: IDBTransactionMode,
  act: (store: IDBObjectStore) => IDBRequest,
): Promise<unknown> {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = act(transaction.objectStore(STORE));
      transaction.oncomplete = () => {
        resolve(request.result);
      };
      transaction.onabort = () => {
        reject(new Error('aborted'));
      };
    });
  } finally {
    db.close();
  }
}

export async function loadModel(): Promise<StoredModel> {
  try {
    const value = await run('readonly', (store) => store.get(KEY));
    if (value === undefined) return { state: 'none' };
    const mesh = checkModelMesh(value);
    if (!mesh) return { state: 'failed' };
    return { state: 'found', mesh, name: modelName((value as { name?: unknown }).name) };
  } catch {
    return { state: 'failed' };
  }
}

async function change(act: (store: IDBObjectStore) => IDBRequest): Promise<boolean> {
  try {
    await run('readwrite', act);
    channelFor()?.postMessage('changed');
    return true;
  } catch {
    return false;
  }
}

/** Returns false when storage refused. */
export function saveModel(mesh: ModelMesh, name: string): Promise<boolean> {
  const { positions, normals, tones, indices } = mesh;
  const record = { positions, normals, tones, indices, name: modelName(name) };
  return change((store) => store.put(record, KEY));
}

/** Returns false when storage refused. */
export function removeModel(): Promise<boolean> {
  return change((store) => store.delete(KEY));
}

/** Calls `onChange` when another window of the app saved or removed the model. */
export function watchModel(onChange: () => void): void {
  channelFor()?.addEventListener('message', () => {
    onChange();
  });
}
