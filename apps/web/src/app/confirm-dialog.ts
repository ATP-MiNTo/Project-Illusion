import { el } from './dom.ts';

export interface ConfirmButton {
  readonly id: string;
  readonly label: string;
  /** `primary` is the filled button; `danger` is filled in red. Neither: a plain outline. */
  readonly kind?: 'primary' | 'danger';
}

export interface ConfirmCheckbox {
  readonly id: string;
  readonly label: string;
  /** Ticked when the dialog opens. Default: not ticked. */
  readonly checked?: boolean;
}

/** What `askConfirm` resolves to: the pressed button (null for Cancel) and the box, if any. */
export interface ConfirmResult {
  readonly answer: string | null;
  readonly checked: boolean;
}

export interface ConfirmOptions {
  readonly title: string;
  /** One paragraph each, set through `textContent`. */
  readonly text: readonly string[];
  /** Optional bullet points after the paragraphs, one item each, set through `textContent`. */
  readonly list?: readonly string[];
  /** Left to right. The plain Cancel is always added first and is where the focus starts. */
  readonly buttons: readonly ConfirmButton[];
  /** One optional tick box, between the text and the buttons. */
  readonly checkbox?: ConfirmCheckbox;
  /** Where the dialog is put. Default: the page body. The menu passes itself, so a click in the dialog is not a click outside the menu. */
  readonly host?: HTMLElement;
}

let counter = 0;

/**
 * A small native modal `<dialog>` that asks one question. Resolves to the id of the button that
 * was pressed, or `null` for Cancel, Escape and a click on the backdrop, and to whether the
 * optional tick box was ticked when it closed (false when there is none). It is built when asked
 * and removed when it closes; the focus goes back to where it was. Escape closes only this dialog.
 */
export function askConfirm(options: ConfirmOptions): Promise<ConfirmResult> {
  counter += 1;
  const titleId = `confirm-title-${String(counter)}`;
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let answer: string | null = null;
  const box = options.checkbox
    ? el('input', {
        class: 'welcome-check',
        attrs: { type: 'checkbox', id: `${titleId}-${options.checkbox.id}` },
      })
    : null;
  if (box) box.checked = options.checkbox?.checked === true;

  const cancel = el('button', {
    class: 'update-btn',
    text: 'Cancel',
    attrs: { type: 'button' },
  });
  cancel.addEventListener('click', () => {
    root.close();
  });
  const row = el('div', { class: 'update-actions' }, cancel);
  for (const b of options.buttons) {
    const cls =
      b.kind === 'primary'
        ? 'update-btn update-primary'
        : b.kind === 'danger'
          ? 'update-btn update-danger'
          : 'update-btn';
    const button = el('button', { class: cls, text: b.label, attrs: { type: 'button' } });
    button.addEventListener('click', () => {
      answer = b.id;
      root.close();
    });
    row.append(button);
  }
  const root = el(
    'dialog',
    {
      class: 'update-dialog confirm-dialog',
      // `data-menu` keeps key presses here from counting as keyboard reactions.
      attrs: { 'aria-labelledby': titleId, 'data-menu': '' },
    },
    el(
      'div',
      { class: 'update-body' },
      el('h2', { class: 'update-title', text: options.title, attrs: { id: titleId } }),
      ...options.text.map((t) => el('p', { class: 'confirm-text', text: t })),
      ...(options.list && options.list.length > 0
        ? [el('ul', { class: 'confirm-list' }, ...options.list.map((t) => el('li', { text: t })))]
        : []),
      ...(box && options.checkbox
        ? [
            el(
              'label',
              { class: 'welcome-check-row', attrs: { for: box.id } },
              box,
              el('span', { text: options.checkbox.label }),
            ),
          ]
        : []),
      row,
    ),
  );
  root.addEventListener('click', (e) => {
    if (e.target === root) root.close();
  });
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') e.stopPropagation();
  });
  (options.host ?? document.body).append(root);
  return new Promise((resolve) => {
    root.addEventListener('close', () => {
      root.remove();
      if (previous?.isConnected) previous.focus({ preventScroll: true });
      resolve({ answer, checked: box?.checked === true });
    });
    root.showModal();
    cancel.focus({ preventScroll: true });
  });
}
