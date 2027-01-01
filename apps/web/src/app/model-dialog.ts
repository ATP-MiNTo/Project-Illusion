import { MODELS_MAX, MODELS_MAX_TRIANGLES } from '@pi/geometry';
import type { GlbFailure } from '@pi/geometry';
import { cleanText } from '@pi/schema';
import { MODEL_NAME_MAX } from '../persistence/model-store.ts';
import { el, icon } from './dom.ts';
import type { Child } from './dom.ts';

export type RefusalReason = GlbFailure | 'unreadable' | 'full-count' | 'full-total';

/** Why a file can't be used: a short reason and one sentence. */
const REASONS: Readonly<Record<RefusalReason, readonly [string, string]>> = {
  'not-glb': ['Not a real GLB file', "Its name ends in .glb, but what's inside is something else."],
  broken: ['Damaged or tampered file', "Parts of it are missing, or its numbers don't add up."],
  'hidden-data': ['Hidden extra data', "It carries data that doesn't belong in a 3D model."],
  external: [
    'Links outside the file',
    'It points to other files or web addresses. Export it as one complete GLB.',
  ],
  unsupported: [
    'Unsupported format',
    "It needs a compression or feature Illusion can't read. Export it without compression.",
  ],
  'too-large': ['Too big', 'The limit is 32 MB.'],
  'too-detailed': ['Too detailed', 'The limit is 200,000 triangles.'],
  'too-complex': ['Too complex', 'It has too many parts.'],
  empty: ['No 3D shape', "There's no solid surface in it to show."],
  unreadable: ["Can't be read", "Your computer couldn't open this file."],
  'full-count': [`You already have ${String(MODELS_MAX)} objects`, 'Right-click one to delete it.'],
  'full-total': [
    'Too many triangles in total',
    `Your objects can have ${MODELS_MAX_TRIANGLES.toLocaleString('en-US')} triangles together. Right-click one to delete it.`,
  ],
};

/** The same words where there is no room after all: another window added one meanwhile. */
export function fullMessage(full: 'count' | 'total'): string {
  const [short, sentence] = REASONS[`full-${full}`];
  return `${short}. ${sentence}`;
}

function button(text: string, kind = ''): HTMLButtonElement {
  return el('button', { class: `update-btn ${kind}`.trim(), text, attrs: { type: 'button' } });
}

interface Dialog {
  readonly root: HTMLDialogElement;
  /** True while something is being stored: the dialog cannot be closed then. */
  busy: boolean;
  open(focus: HTMLElement): void;
}

/**
 * A native modal, built when asked and removed when it closes. Escape, and a click on the
 * backdrop, close only it; the focus stays inside and then goes to `returnTo`.
 */
function createDialog(returnTo: HTMLElement, title: Child[], body: Child[]): Dialog {
  const root = el(
    'dialog',
    {
      class: 'update-dialog model-dialog',
      // `data-menu` keeps key presses here from counting as keyboard reactions.
      attrs: { 'aria-labelledby': 'model-dialog-title', 'data-menu': '' },
    },
    el(
      'div',
      { class: 'update-body' },
      el('h2', { class: 'update-title', attrs: { id: 'model-dialog-title' } }, ...title),
      ...body,
    ),
  );
  const dialog: Dialog = {
    root,
    busy: false,
    open(focus) {
      document.body.append(root);
      root.showModal();
      focus.focus({ preventScroll: true });
    },
  };
  root.addEventListener('click', (e) => {
    if (e.target === root && !dialog.busy) root.close();
  });
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      if (dialog.busy) e.preventDefault();
    }
    if (e.key !== 'Tab') return;
    // The focus stays in the dialog.
    const all = [...root.querySelectorAll<HTMLElement>('input, button')].filter(
      (x) => !(x as HTMLButtonElement).disabled,
    );
    const edge = e.shiftKey ? all[0] : all[all.length - 1];
    if (document.activeElement === edge) {
      e.preventDefault();
      (e.shiftKey ? all[all.length - 1] : all[0])?.focus();
    }
  });
  root.addEventListener('cancel', (e) => {
    if (dialog.busy) e.preventDefault();
  });
  root.addEventListener('close', () => {
    root.remove();
    if (returnTo.isConnected) returnTo.focus({ preventScroll: true });
  });
  return dialog;
}

interface NameForm {
  readonly input: HTMLInputElement;
  readonly status: HTMLElement;
  readonly cancel: HTMLButtonElement;
  readonly save: HTMLButtonElement;
}

/** The name field with its Cancel and Save. `fallback` shows pale while the field is empty. */
function nameForm(value: string, fallback: string): NameForm {
  const input = el('input', {
    class: 'text-input',
    attrs: {
      type: 'text',
      'aria-label': 'Object name',
      placeholder: fallback,
      maxlength: String(MODEL_NAME_MAX),
      autocomplete: 'off',
    },
  });
  input.value = value;
  return {
    input,
    status: el('p', { class: 'note', attrs: { role: 'status' } }),
    cancel: button('Cancel'),
    save: button('Save', 'update-primary'),
  };
}

/** While something is being stored or removed, no button works and the dialog stays. */
function setBusy(dialog: Dialog, on: boolean): void {
  dialog.busy = on;
  for (const each of dialog.root.querySelectorAll('button')) each.disabled = on;
}

/** Stores the name; resolves to null, or to why it could not. */
type Store = (name: string) => Promise<string | null>;

/**
 * Enter saves, and an empty field saves the placeholder's name. The dialog stays open, and says
 * why, if storing fails.
 */
function wireForm(dialog: Dialog, form: NameForm, store: Store): void {
  const { input, status, cancel, save } = form;
  const submit = async (): Promise<void> => {
    if (dialog.busy) return;
    setBusy(dialog, true);
    status.textContent = '';
    const failure = await store(cleanText(input.value, MODEL_NAME_MAX) ?? input.placeholder);
    setBusy(dialog, false);
    if (failure === null) dialog.root.close();
    else status.textContent = failure;
  };
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    void submit();
  });
  save.addEventListener('click', () => {
    void submit();
  });
  cancel.addEventListener('click', () => {
    dialog.root.close();
  });
}

/** For a file that passed: name it or not, then Save. Nothing is stored before that. */
export function openAddDialog(o: {
  readonly returnTo: HTMLElement;
  /** The name used when the field is left empty. */
  readonly suggested: string;
  readonly triangles: number;
  readonly save: Store;
}): void {
  const form = nameForm('', o.suggested);
  const count = `${o.triangles.toLocaleString('en-US')} ${o.triangles === 1 ? 'triangle' : 'triangles'}`;
  const dialog = createDialog(
    o.returnTo,
    ['Add your object'],
    [
      form.input,
      el('p', {
        class: 'confirm-text',
        text: `The file passed the safety check. It has ${count}.`,
      }),
      form.status,
      el('div', { class: 'update-actions' }, form.cancel, form.save),
    ],
  );
  wireForm(dialog, form, o.save);
  dialog.open(form.input);
}

/** For a file that was refused: the reason, and no way to save it. */
export function openRefusedDialog(o: {
  readonly returnTo: HTMLElement;
  readonly fileName: string;
  readonly reason: RefusalReason;
  chooseAgain(): void;
}): void {
  const [short, sentence] = REASONS[o.reason];
  const close = button('Close');
  const again = button('Choose another file', 'update-primary');
  const dialog = createDialog(
    o.returnTo,
    [el('span', { class: 'model-refused' }, icon('alert'), "This file can't be used")],
    [
      el('p', { class: 'model-file', text: o.fileName }),
      el(
        'div',
        { attrs: { id: 'model-dialog-reason' } },
        el('p', { class: 'model-reason', text: short }),
        el('p', { class: 'confirm-text', text: sentence }),
      ),
      el('div', { class: 'update-actions' }, close, again),
    ],
  );
  dialog.root.setAttribute('aria-describedby', 'model-dialog-reason');
  close.addEventListener('click', () => {
    dialog.root.close();
  });
  again.addEventListener('click', () => {
    dialog.root.close();
    o.chooseAgain();
  });
  dialog.open(close);
}

/** For a model that is there: its name. */
export function openRenameDialog(o: {
  readonly returnTo: HTMLElement;
  readonly name: string;
  readonly save: Store;
}): void {
  const form = nameForm(o.name, o.name);
  const dialog = createDialog(
    o.returnTo,
    ['Rename object'],
    [form.input, form.status, el('div', { class: 'update-actions' }, form.cancel, form.save)],
  );
  wireForm(dialog, form, o.save);
  dialog.open(form.input);
}
