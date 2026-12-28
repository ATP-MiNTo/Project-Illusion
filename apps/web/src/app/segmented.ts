import { el } from './dom.ts';

export interface SegmentedItem<T extends string> {
  readonly id: T;
  readonly label: string;
  /** Shown instead of the label (the label stays the name for assistive technology). */
  readonly content?: Node;
}

export interface SegmentedOptions<T extends string> {
  readonly label: string;
  readonly items: readonly SegmentedItem<T>[];
  /** Null, or a value no item has, shows no selection. */
  readonly value: T | null;
  /** Items in a row. Default: all of them up to six, else four. */
  readonly columns?: number;
  /** An item was chosen by a click, a key or at the end of a drag. */
  onChange(id: T): void;
}

export interface SegmentedHandle<T extends string> {
  readonly root: HTMLElement;
  setValue(id: T | null): void;
  /** Disables one option, with a title that says why; an empty title clears it. */
  setDisabled(id: T, disabled: boolean, title?: string): void;
  /** Replaces the options. Nothing happens while they are the same. */
  setItems(items: readonly SegmentedItem<T>[]): void;
  setName(name: string): void;
}

/** Pointer travel, in pixels, past which a press is a drag and not a click. */
const DRAG_THRESHOLD = 5;
/** Fewer items than this sit beside the label; more take their own line under it. */
const INLINE_BELOW = 4;
const ITEM_WIDTH = 118;
const LONG_ITEM_WIDTH = 150;
const LONG_LABEL = 12;

interface Grab {
  readonly pointer: number;
  readonly x: number;
  readonly y: number;
  /** Set once the pointer has travelled far enough. */
  box: DOMRect | null;
  near: number;
}

const clamp = (v: number, max: number): number => Math.max(0, Math.min(max, v));

/**
 * The one option picker: a row (or grid) of buttons of which at most one is pressed, with a light
 * selector that slides under it. The selector can be dragged, across rows too; it snaps and applies
 * on release. Click and the arrow keys work as well. Each button says whether it is pressed.
 */
export function createSegmented<T extends string>(o: SegmentedOptions<T>): SegmentedHandle<T> {
  let items: readonly SegmentedItem<T>[] = [];
  let buttons: HTMLButtonElement[] = [];
  let value = o.value;
  let cols = 1;
  let rows = 1;
  let grab: Grab | null = null;
  let suppressClick = false;

  const thumb = el('span', { class: 'segment-thumb', attrs: { 'aria-hidden': 'true' } });
  const grid = el('div', { class: 'segment-grid' }, thumb);
  const group = el(
    'div',
    { class: 'segmented', attrs: { role: 'group', 'aria-label': o.label } },
    grid,
  );
  const name = el('span', { class: 'row-label', text: o.label });
  const root = el('div', { class: 'segmented-row' }, name, group);

  const indexOfValue = (): number => items.findIndex((x) => x.id === value);

  /** Puts the selector at `x` (in items) on row `y`; `near` is the item it is over, or -1. */
  const place = (x: number, y: number, near: number): void => {
    thumb.hidden = near < 0;
    grid.style.setProperty('--x', String(x));
    grid.style.setProperty('--y', String(y));
    buttons.forEach((b, i) => b.classList.toggle('is-near', i === near));
  };

  const rest = (): void => {
    const at = indexOfValue();
    buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(i === at)));
    place(at < 0 ? 0 : at % cols, at < 0 ? 0 : Math.floor(at / cols), at);
  };

  const choose = (i: number): void => {
    const item = items[i];
    if (!item || buttons[i]?.disabled) return;
    value = item.id;
    rest();
    o.onChange(item.id);
  };

  const build = (next: readonly SegmentedItem<T>[]): void => {
    const focused = buttons.indexOf(document.activeElement as HTMLButtonElement);
    items = next;
    const n = items.length;
    cols = Math.max(1, o.columns ?? (n <= 6 ? n : 4));
    rows = Math.max(1, Math.ceil(n / cols));
    buttons = items.map((item, i) => {
      const b = el('button', {
        class: 'segment',
        attrs: { type: 'button', 'aria-pressed': 'false', title: item.label },
      });
      if (item.content) {
        b.setAttribute('aria-label', item.label);
        b.append(item.content);
      } else {
        b.textContent = item.label;
      }
      b.addEventListener('click', () => {
        if (!suppressClick) choose(i);
      });
      return b;
    });
    grid.replaceChildren(thumb, ...buttons);
    grid.style.setProperty('--cols', String(cols));
    grid.style.setProperty('--rows', String(rows));
    grid.style.touchAction = rows > 1 ? 'none' : 'pan-y';
    const inline = n < INLINE_BELOW;
    root.classList.toggle('is-inline', inline);
    const wide = items.some((x) => x.label.length > LONG_LABEL) ? LONG_ITEM_WIDTH : ITEM_WIDTH;
    group.style.flexBasis = inline ? `${String(n * wide)}px` : '';
    rest();
    buttons[focused]?.focus({ preventScroll: true });
  };

  /** Where the selector is for a pointer, and the item it would snap to. */
  const spot = (g: Grab, e: PointerEvent): { x: number; y: number; near: number } => {
    const box = g.box as DOMRect;
    const wide = box.width / cols;
    const y = clamp(Math.floor((e.clientY - box.top) / (box.height / rows)), rows - 1);
    const x = clamp(
      (e.clientX - box.left) / wide - 0.5,
      Math.min(cols, items.length - y * cols) - 1,
    );
    return { x, y, near: y * cols + Math.round(x) };
  };

  const endDrag = (): void => {
    grab = null;
    grid.classList.remove('is-dragging');
    rest();
  };

  grid.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    grab = { pointer: e.pointerId, x: e.clientX, y: e.clientY, box: null, near: -1 };
  });
  grid.addEventListener('pointermove', (e) => {
    const g = grab;
    if (e.pointerId !== g?.pointer) return;
    if ((e.buttons & 1) === 0) {
      endDrag();
      return;
    }
    if (!g.box) {
      if (Math.hypot(e.clientX - g.x, e.clientY - g.y) < DRAG_THRESHOLD) return;
      g.box = grid.getBoundingClientRect();
      grid.setPointerCapture(e.pointerId);
      grid.classList.add('is-dragging');
    }
    const at = spot(g, e);
    g.near = at.near;
    place(at.x, at.y, at.near);
  });
  grid.addEventListener('pointerup', (e) => {
    const g = grab;
    if (e.pointerId !== g?.pointer) return;
    const dragged = g.box !== null;
    const near = dragged ? spot(g, e).near : -1;
    endDrag();
    if (!dragged) return;
    // The click that follows a drag is not a second choice.
    suppressClick = true;
    window.setTimeout(() => {
      suppressClick = false;
    }, 0);
    if (near !== indexOfValue()) choose(near);
  });
  grid.addEventListener('pointercancel', endDrag);

  grid.addEventListener('keydown', (e) => {
    const step =
      e.key === 'ArrowRight'
        ? 1
        : e.key === 'ArrowLeft'
          ? -1
          : e.key === 'ArrowDown' && rows > 1
            ? cols
            : e.key === 'ArrowUp' && rows > 1
              ? -cols
              : 0;
    if (step === 0) return;
    e.preventDefault();
    let i = buttons.indexOf(e.target as HTMLButtonElement) + step;
    while (buttons[i]?.disabled) i += step;
    const b = buttons[i];
    if (!b) return;
    b.focus({ preventScroll: true });
    choose(i);
  });

  build(o.items);
  return {
    root,
    setValue(id) {
      value = id;
      if (!grab?.box) rest();
    },
    setDisabled(id, disabled, title = '') {
      const i = items.findIndex((x) => x.id === id);
      const b = buttons[i];
      if (!b) return;
      b.disabled = disabled;
      b.title = disabled ? title : (items[i]?.label ?? '');
    },
    setItems(next) {
      const same =
        next.length === items.length &&
        next.every((x, i) => x.id === items[i]?.id && x.label === items[i]?.label);
      if (!same) build(next);
    },
    setName(text) {
      name.textContent = text;
      group.setAttribute('aria-label', text);
    },
  };
}
