import { LOOK_NAME_MAX } from '@pi/schema';
import { el } from './dom.ts';
import { createSegmented } from './segmented.ts';

export interface SaveDialogOptions {
  /** Where the dialog is put: inside the menu, so a click in it is not a click outside. */
  readonly host: HTMLElement;
  /** The rows of what will be saved, for the picture only or for every setting. */
  rows(every: boolean): readonly (readonly [string, string])[];
  onSave(name: string, every: boolean): void;
}

const NOTE_PICTURE =
  'Using this preset changes only the picture. Your other settings stay as they are.';
const NOTE_EVERY =
  'Using this preset changes all of these. App mode, the shortcut, Start on sign in and your screens are not saved.';

/**
 * The "Save as new preset" modal: a name, what to save, a live list of it, Cancel and Save.
 * Escape, Cancel and a click on the backdrop close it; the focus stays inside and goes back to
 * where it was. Built when asked and removed when it closes.
 */
export function openSaveDialog(o: SaveDialogOptions): void {
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let every = false;
  const input = el('input', {
    class: 'text-input',
    attrs: {
      type: 'text',
      'aria-label': 'Preset name',
      placeholder: 'Name this preset',
      maxlength: String(LOOK_NAME_MAX),
      autocomplete: 'off',
    },
  });
  const list = el('dl');
  const note = el('p', { class: 'note' });
  const draw = (): void => {
    list.replaceChildren(
      ...o
        .rows(every)
        .map(([label, text]) => el('div', {}, el('dt', { text: label }), el('dd', { text }))),
    );
    note.textContent = every ? NOTE_EVERY : NOTE_PICTURE;
  };
  const scope = createSegmented<'picture' | 'every'>({
    label: 'What to save',
    items: [
      { id: 'picture', label: 'Picture only' },
      { id: 'every', label: 'Every setting' },
    ],
    value: 'picture',
    onChange: (id) => {
      every = id === 'every';
      draw();
    },
  });
  const cancel = el('button', { class: 'update-btn', text: 'Cancel', attrs: { type: 'button' } });
  const save = el('button', {
    class: 'update-btn update-primary',
    text: 'Save',
    attrs: { type: 'button' },
  });
  save.disabled = true;
  const root = el(
    'dialog',
    {
      class: 'update-dialog preset-dialog',
      // `data-menu` keeps key presses here from counting as keyboard reactions.
      attrs: { 'aria-labelledby': 'preset-dialog-title', 'data-menu': '' },
    },
    el(
      'div',
      { class: 'update-body' },
      el('h2', {
        class: 'update-title',
        text: 'Save as new preset',
        attrs: { id: 'preset-dialog-title' },
      }),
      input,
      scope.root,
      el(
        'div',
        {
          class: 'preset-summary',
          attrs: { role: 'region', 'aria-label': 'What will be saved', tabindex: '0' },
        },
        list,
      ),
      note,
      el('div', { class: 'update-actions' }, cancel, save),
    ),
  );
  const submit = (): void => {
    const name = input.value.trim();
    if (name === '') return;
    root.close();
    o.onSave(name, every);
  };
  input.addEventListener('input', () => {
    save.disabled = input.value.trim() === '';
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submit();
    }
  });
  cancel.addEventListener('click', () => {
    root.close();
  });
  save.addEventListener('click', submit);
  root.addEventListener('click', (e) => {
    if (e.target === root) root.close();
  });
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') e.stopPropagation();
    if (e.key !== 'Tab') return;
    // The focus stays in the dialog.
    const all = [...root.querySelectorAll<HTMLElement>('input, button, [tabindex]')].filter(
      (x) => !(x as HTMLButtonElement).disabled,
    );
    const edge = e.shiftKey ? all[0] : all[all.length - 1];
    if (document.activeElement === edge) {
      e.preventDefault();
      (e.shiftKey ? all[all.length - 1] : all[0])?.focus();
    }
  });
  root.addEventListener('close', () => {
    root.remove();
    if (previous?.isConnected) previous.focus({ preventScroll: true });
  });
  draw();
  o.host.append(root);
  root.showModal();
  input.focus({ preventScroll: true });
}
