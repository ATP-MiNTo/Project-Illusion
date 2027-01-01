import { GLB_MAX_BYTES, modelsFull, parseGlb } from '@pi/geometry';
import { cleanText, safeName } from '@pi/schema';
import type { Settings } from '@pi/schema';
import { customModels, setCustomModel } from '../objects/custom-model.ts';
import { MODEL_NAME_DEFAULT, MODEL_NAME_MAX, addModel } from '../persistence/model-store.ts';
import { el, icon } from './dom.ts';
import { fullMessage, openAddDialog, openRefusedDialog } from './model-dialog.ts';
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
 * or sent anywhere.
 */
export function createModelImport(ctx: { commit(patch: Partial<Settings>): void }): ModelImport {
  const name = 'Import your own object';
  const button = el(
    'button',
    { class: 'icon-btn', attrs: { type: 'button', 'aria-label': name, title: name } },
    icon('import'),
  );
  const input = el('input', {
    attrs: { type: 'file', accept: '.glb,model/gltf-binary', hidden: '', tabindex: '-1' },
  });
  let busy = false;

  const choose = (): void => {
    input.click();
  };
  button.addEventListener('click', choose);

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
    const triangles = mesh.indices.length / 3;
    const held = customModels().map((m) => m.mesh.indices.length / 3);
    const full = modelsFull(held, triangles);
    if (full) {
      refuse(`full-${full}`);
      return;
    }
    openAddDialog({
      returnTo: button,
      suggested: safeName(file.name, MODEL_NAME_MAX) ?? MODEL_NAME_DEFAULT,
      triangles,
      save: async (chosen) => {
        const added = await addModel(mesh, chosen);
        if (added === 'failed') return "Your object couldn't be saved.";
        if (typeof added === 'string') return fullMessage(added);
        setCustomModel(added);
        ctx.commit({ object: added.id, hidden: false });
        return null;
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
