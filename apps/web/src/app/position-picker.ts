import { el } from './dom.ts';

export interface PositionItem<T extends string> {
  readonly id: T;
  readonly label: string;
}

export interface PositionPickerOptions<T extends string> {
  readonly label: string;
  /** An element on the right of the label row (the media status). */
  readonly aside?: HTMLElement;
  /** Six places in reading order: three across the top, then three across the bottom. */
  readonly items: readonly PositionItem<T>[];
  readonly value: T;
  onChange(id: T): void;
}

export interface PositionPickerHandle<T extends string> {
  readonly root: HTMLElement;
  setValue(id: T): void;
}

const COLUMNS = 3;

/**
 * A small rectangle that stands for the screen, with a square for each place the music bubble can
 * take. One radio group: the chosen square is filled, only it is in the tab order, the arrow keys
 * move and choose, Home and End go to the first and the last. Built with DOM calls only.
 */
export function createPositionPicker<T extends string>(
  o: PositionPickerOptions<T>,
): PositionPickerHandle<T> {
  const buttons: HTMLButtonElement[] = [];
  const screen = el('div', {
    class: 'position-picker',
    attrs: { role: 'radiogroup', 'aria-label': o.label },
  });
  let current = o.value;
  const sync = (): void => {
    const at = o.items.findIndex((x) => x.id === current);
    buttons.forEach((b, i) => {
      b.setAttribute('aria-checked', String(i === at));
      // Roving tabindex: the chosen square, or the first when none is chosen.
      b.tabIndex = i === at || (at < 0 && i === 0) ? 0 : -1;
    });
  };
  const choose = (i: number, focus: boolean): void => {
    const item = o.items[i];
    const b = buttons[i];
    if (!item || !b) return;
    if (focus) b.focus({ preventScroll: true });
    if (item.id === current) return;
    current = item.id;
    sync();
    o.onChange(item.id);
  };
  o.items.forEach((item, i) => {
    const b = el('button', {
      class: 'position-dot',
      attrs: {
        type: 'button',
        role: 'radio',
        'aria-checked': 'false',
        'aria-label': item.label,
        title: item.label,
        'data-position': item.id,
      },
    });
    b.addEventListener('click', () => {
      choose(i, false);
    });
    b.addEventListener('keydown', (e) => {
      const n = o.items.length;
      let next: number;
      switch (e.key) {
        case 'ArrowRight':
          next = (i + 1) % n;
          break;
        case 'ArrowLeft':
          next = (i - 1 + n) % n;
          break;
        case 'ArrowDown':
        case 'ArrowUp':
          next = (i + COLUMNS) % n;
          break;
        case 'Home':
          next = 0;
          break;
        case 'End':
          next = n - 1;
          break;
        default:
          return;
      }
      e.preventDefault();
      choose(next, true);
    });
    buttons.push(b);
    screen.append(b);
  });
  sync();
  const root = el(
    'div',
    { class: 'segmented-row position-row' },
    el(
      'div',
      { class: 'position-head' },
      el('span', { class: 'row-label', text: o.label }),
      ...(o.aside ? [o.aside] : []),
    ),
    screen,
  );
  return {
    root,
    setValue: (id) => {
      current = id;
      sync();
    },
  };
}
