import { el } from './dom.ts';

export interface SegmentedItem<T extends string> {
  readonly id: T;
  readonly label: string;
}

export interface SegmentedOptions<T extends string> {
  readonly label: string;
  /** Extra class for the button group, for example to lay it out in two rows. */
  readonly className?: string;
  readonly items: readonly SegmentedItem<T>[];
  readonly value: T;
  onChange(id: T): void;
}

export interface SegmentedHandle<T extends string> {
  readonly root: HTMLElement;
  setValue(id: T): void;
  /** Disables one option, with a title that says why; an empty title clears it. */
  setDisabled(id: T, disabled: boolean, title?: string): void;
}

/** A row of buttons of which exactly one is on. Each button says whether it is pressed. */
export function createSegmented<T extends string>(o: SegmentedOptions<T>): SegmentedHandle<T> {
  const buttons = new Map<T, HTMLButtonElement>();
  const group = el('div', {
    class: o.className ? `segmented ${o.className}` : 'segmented',
    attrs: { role: 'group', 'aria-label': o.label },
  });
  for (const item of o.items) {
    const b = el('button', {
      class: 'segment',
      text: item.label,
      attrs: { type: 'button', 'aria-pressed': 'false' },
    });
    b.addEventListener('click', () => {
      o.onChange(item.id);
    });
    buttons.set(item.id, b);
    group.append(b);
  }
  const root = el(
    'div',
    { class: 'segmented-row' },
    el('span', { class: 'row-label', text: o.label }),
    group,
  );
  const setValue = (id: T): void => {
    for (const [key, b] of buttons) b.setAttribute('aria-pressed', String(key === id));
  };
  const setDisabled = (id: T, disabled: boolean, title = ''): void => {
    const b = buttons.get(id);
    if (!b) return;
    b.disabled = disabled;
    b.title = disabled ? title : '';
  };
  setValue(o.value);
  return { root, setValue, setDisabled };
}
