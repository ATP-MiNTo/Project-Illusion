import { GLB_MAX_BYTES, parseGlb } from '@pi/geometry';
import { cleanText, safeName } from '@pi/schema';
import type { Settings } from '@pi/schema';
import { customMesh, customName, customState, setCustomModel } from '../objects/custom-model.ts';
import {
  MODEL_NAME_DEFAULT,
  MODEL_NAME_MAX,
  removeModel,
  saveModel,
} from '../persistence/model-store.ts';
import type { AppStore } from '../store/state.ts';
import { el, icon } from './dom.ts';
import { openAddDialog, openEditDialog, openRefusedDialog } from './model-dialog.ts';
import type { RefusalReason } from './model-dialog.ts';

export interface ModelImport {
  /** The icon button beside the eye. */
  readonly button: HTMLButtonElement;
  /** The hidden file input. */
  readonly input: HTMLInputElement;
}

/**
 * "Import your own object": one `.glb` file, read in the page by the strict reader. A file that
 * passes is kept, on this computer, only when the person saves it; the file itself is never kept
 * or sent anywhere. With a model already there, the button offers to rename, remove or replace it.
 */
export function createModelImport(ctx: {
  readonly store: AppStore;
  commit(patch: Partial<Settings>): void;
}): ModelImport {
  const button = el('button', { class: 'icon-btn', attrs: { type: 'button' } }, icon('import'));
  const input = el('input', {
    attrs: { type: 'file', accept: '.glb,model/gltf-binary', hidden: '', tabindex: '-1' },
  });
  let busy = false;

  const label = (): void => {
    const text = customState() === 'ready' ? 'Change your own object' : 'Import your own object';
    button.setAttribute('aria-label', text);
    button.title = text;
  };
  label();
  ctx.store.subscribe((s) => s.modelRevision, label);

  const choose = (): void => {
    input.click();
  };

  const rename = async (name: string): Promise<boolean> => {
    const mesh = customMesh();
    if (!mesh || !(await saveModel(mesh, name))) return false;
    setCustomModel(mesh, name);
    return true;
  };

  const remove = async (): Promise<boolean> => {
    if (!(await removeModel())) return false;
    if (ctx.store.get().object === 'custom') ctx.commit({ object: 'triangle' });
    setCustomModel(null);
    return true;
  };

  button.addEventListener('click', () => {
    if (customState() !== 'ready') {
      choose();
      return;
    }
    openEditDialog({
      returnTo: button,
      name: customName(),
      save: rename,
      remove,
      chooseAgain: choose,
    });
  });

  const take = async (file: File): Promise<void> => {
    const refuse = (reason: RefusalReason): void => {
      openRefusedDialog({
        returnTo: button,
        fileName: cleanText(file.name) ?? 'Unnamed file',
        reason,
        chooseAgain: choose,
      });
    };
    // The size is checked before a byte is read.
    if (file.size > GLB_MAX_BYTES) {
      refuse('too-large');
      return;
    }
    let bytes: ArrayBuffer;
    try {
      bytes = await file.arrayBuffer();
    } catch {
      refuse('unreadable');
      return;
    }
    const result = parseGlb(bytes);
    if (!result.ok) {
      refuse(result.reason);
      return;
    }
    const mesh = result.model;
    openAddDialog({
      returnTo: button,
      suggested: safeName(file.name, MODEL_NAME_MAX) ?? MODEL_NAME_DEFAULT,
      triangles: mesh.indices.length / 3,
      save: async (name) => {
        if (!(await saveModel(mesh, name))) return false;
        setCustomModel(mesh, name);
        ctx.commit({ object: 'custom', hidden: false });
        return true;
      },
    });
  };

  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.value = '';
    // A second file picked while one is being read is ignored.
    if (!file || busy) return;
    busy = true;
    void take(file).finally(() => {
      busy = false;
    });
  });

  return { button, input };
}
