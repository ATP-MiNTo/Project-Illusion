import type { BackgroundId, ObjectId } from '@pi/schema';
import { BACKGROUNDS } from '../backgrounds/registry.ts';
import { OBJECTS } from '../objects/registry.ts';
import type { ThumbKind } from '../viewport/thumbnails.ts';
import { el } from './dom.ts';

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
  /** Shows or hides one tile. A hidden tile is not drawn. */
  setAvailable(id: string, on: boolean): void;
  /** Renames one tile: its accessible name and tooltip. */
  setLabel(id: string, label: string): void;
}

interface PickerOptions {
  readonly kind: ThumbKind;
  readonly label: string;
  readonly items: readonly { id: string; label: string }[];
  readonly thumbs: ThumbSource;
  readonly onPick: (id: string) => void;
}

function createPicker(o: PickerOptions): PickerHandle {
  const row = el('div', {
    class: `picker-row is-${o.kind}`,
    attrs: { role: 'radiogroup', 'aria-label': o.label },
  });
  const tiles: Tile[] = [];
  let previewId: string | null = null;
  /** The tiles' images have been asked for at least once. */
  let asked = false;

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
    if (previewId === tile.id) return;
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
      }
    });
    button.addEventListener('blur', stopPreview);
  }

  const root = el('div', { class: 'picker' }, row);

  return {
    root,
    select(id) {
      for (const t of tiles) {
        const on = t.id === id;
        t.button.setAttribute('aria-checked', String(on));
        t.button.classList.toggle('is-selected', on);
      }
    },
    refreshImages() {
      asked = true;
      for (const t of tiles) if (!t.button.hidden) o.thumbs.request(o.kind, t.id);
    },
    setLabel(id, label) {
      const tile = tiles.find((t) => t.id === id);
      tile?.button.setAttribute('aria-label', label);
      tile?.button.setAttribute('title', label);
    },
    setAvailable(id, on) {
      const tile = tiles.find((t) => t.id === id);
      if (tile?.button.hidden !== on) return;
      if (!on && previewId === id) stopPreview();
      tile.button.hidden = !on;
      // An odd number of tiles needs its own columns, so none is left alone on a row.
      row.classList.toggle(`has-${id}`, on);
      if (on && asked) o.thumbs.request(o.kind, id);
    },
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
  });
}
