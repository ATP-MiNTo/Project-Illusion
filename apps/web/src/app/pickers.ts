import type { BackgroundId, ObjectId } from '@pi/schema';
import { BACKGROUNDS } from '../backgrounds/registry.ts';
import { OBJECTS } from '../objects/registry.ts';
import type { ThumbKind } from '../viewport/thumbnails.ts';
import { el, icon } from './dom.ts';

/** Pointer travel, in pixels, past which a press is a drag and not a click. */
export const DRAG_THRESHOLD = 4;

interface Tile {
  readonly id: string;
  readonly button: HTMLButtonElement;
  /** The tile's own canvas, owned and drawn by `Thumbnails`; the page only shows it. */
  readonly image: HTMLCanvasElement;
  readonly live: HTMLCanvasElement;
}

/** What the pickers ask of whatever draws the tiles: the app's `Thumbnails`, or a lazy stand-in. */
export interface ThumbSource {
  canvasFor(kind: ThumbKind, id: string): HTMLCanvasElement;
  request(kind: ThumbKind, id: string): void;
  startPreview(kind: ThumbKind, id: string, canvas: HTMLCanvasElement): void;
  stopPreview(): void;
}

export interface PickerHandle {
  readonly root: HTMLElement;
  /** Marks the selected tile. */
  select(id: string): void;
  /** Asks for every tile's thumbnail. Tiles not yet drawn join the queue; drawn ones stay as they are. */
  refreshImages(): void;
  /** Re-checks which scroll arrows show, after the panel has been laid out. */
  layout(): void;
}

interface PickerOptions {
  readonly kind: ThumbKind;
  readonly label: string;
  readonly items: readonly { id: string; label: string }[];
  readonly thumbs: ThumbSource;
  readonly onPick: (id: string) => void;
  readonly scrolling: boolean;
}

function createPicker(o: PickerOptions): PickerHandle {
  const row = el('div', {
    class: o.scrolling ? 'picker-row is-scrolling' : 'picker-row is-grid',
    attrs: { role: 'radiogroup', 'aria-label': o.label },
  });
  const tiles: Tile[] = [];
  let previewId: string | null = null;
  let dragging = false;
  let suppressClick = false;

  const stopPreview = (): void => {
    if (previewId === null) return;
    const tile = tiles.find((t) => t.id === previewId);
    previewId = null;
    o.thumbs.stopPreview();
    if (tile) {
      tile.live.hidden = true;
      tile.image.hidden = false;
    }
  };

  const startPreview = (tile: Tile): void => {
    if (dragging || previewId === tile.id) return;
    stopPreview();
    previewId = tile.id;
    o.thumbs.startPreview(o.kind, tile.id, tile.live);
    tile.live.hidden = false;
    tile.image.hidden = true;
  };

  for (const item of o.items) {
    // Drawn by Thumbnails, pixels bottom row first: the CSS flips it, like the live preview. The
    // button's own label names the tile, so the canvas is hidden from assistive technology.
    const image = o.thumbs.canvasFor(o.kind, item.id);
    image.classList.add('tile-image');
    image.setAttribute('aria-hidden', 'true');
    const live = el('canvas', { class: 'tile-live' });
    live.hidden = true;
    const button = el(
      'button',
      {
        class: 'tile',
        attrs: {
          type: 'button',
          role: 'radio',
          'aria-checked': 'false',
          'aria-label': item.label,
          title: item.label,
          'data-id': item.id,
        },
      },
      image,
      live,
    );
    const tile: Tile = { id: item.id, button, image, live };
    tiles.push(tile);
    row.append(button);
    button.addEventListener('click', () => {
      if (suppressClick) return;
      o.onPick(item.id);
    });
    button.addEventListener('pointerenter', () => {
      startPreview(tile);
    });
    button.addEventListener('pointerleave', () => {
      if (!button.matches(':focus-visible')) stopPreview();
    });
    button.addEventListener('focus', () => {
      if (button.matches(':focus-visible')) {
        startPreview(tile);
        button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    });
    button.addEventListener('blur', stopPreview);
  }

  const root = el('div', { class: 'picker' });
  let left: HTMLButtonElement | null = null;
  let right: HTMLButtonElement | null = null;

  const updateArrows = (): void => {
    if (!left || !right) return;
    left.hidden = row.scrollLeft <= 1;
    right.hidden = row.scrollLeft + row.clientWidth >= row.scrollWidth - 1;
  };

  if (o.scrolling) {
    left = el('button', {
      class: 'arrow arrow-left',
      attrs: { type: 'button', 'aria-label': `Scroll ${o.label.toLowerCase()} left` },
    });
    left.append(icon('chevron-left'));
    right = el('button', {
      class: 'arrow arrow-right',
      attrs: { type: 'button', 'aria-label': `Scroll ${o.label.toLowerCase()} right` },
    });
    right.append(icon('chevron-right'));
    const scrollBy = (dir: number): void => {
      row.scrollBy({ left: dir * row.clientWidth * 0.8, behavior: 'smooth' });
    };
    left.addEventListener('click', () => {
      scrollBy(-1);
    });
    right.addEventListener('click', () => {
      scrollBy(1);
    });
    row.addEventListener('scroll', updateArrows, { passive: true });
    new ResizeObserver(updateArrows).observe(row);

    // Drag with the cursor. A drag never selects.
    let startX = 0;
    let startScroll = 0;
    let pointer = -1;
    row.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      pointer = e.pointerId;
      startX = e.clientX;
      startScroll = row.scrollLeft;
      dragging = false;
    });
    row.addEventListener('pointermove', (e) => {
      if (e.pointerId !== pointer) return;
      const dx = e.clientX - startX;
      if (!dragging && Math.abs(dx) > DRAG_THRESHOLD) {
        dragging = true;
        stopPreview();
        row.setPointerCapture(e.pointerId);
        row.classList.add('is-dragging');
      }
      if (dragging) row.scrollLeft = startScroll - dx;
    });
    const end = (e: PointerEvent): void => {
      if (e.pointerId !== pointer) return;
      pointer = -1;
      if (dragging) {
        suppressClick = true;
        window.setTimeout(() => {
          suppressClick = false;
        }, 0);
        row.classList.remove('is-dragging');
      }
      dragging = false;
    };
    row.addEventListener('pointerup', end);
    row.addEventListener('pointercancel', end);

    // Wheel and trackpad: a vertical wheel scrolls the row sideways.
    row.addEventListener(
      'wheel',
      (e) => {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && row.scrollWidth > row.clientWidth) {
          row.scrollLeft += e.deltaY;
          e.preventDefault();
        }
      },
      { passive: false },
    );
    root.append(left, row, right);
  } else {
    root.append(row);
  }

  return {
    root,
    select(id) {
      for (const t of tiles) {
        const on = t.id === id;
        t.button.setAttribute('aria-checked', String(on));
        t.button.classList.toggle('is-selected', on);
        if (on && o.scrolling) t.button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    },
    refreshImages() {
      for (const t of tiles) o.thumbs.request(o.kind, t.id);
    },
    layout: updateArrows,
  };
}

export function createObjectPicker(
  thumbs: ThumbSource,
  onPick: (id: ObjectId) => void,
): PickerHandle {
  return createPicker({
    kind: 'object',
    label: 'Object',
    items: OBJECTS.map((o) => ({ id: o.id, label: o.label })),
    thumbs,
    onPick: (id) => {
      onPick(id as ObjectId);
    },
    scrolling: true,
  });
}

export function createBackgroundPicker(
  thumbs: ThumbSource,
  onPick: (id: BackgroundId) => void,
): PickerHandle {
  return createPicker({
    kind: 'background',
    label: 'Background',
    items: BACKGROUNDS.map((b) => ({ id: b.id, label: b.label })),
    thumbs,
    onPick: (id) => {
      onPick(id as BackgroundId);
    },
    scrolling: false,
  });
}
