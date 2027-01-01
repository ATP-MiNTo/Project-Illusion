import type { BackgroundId, ModelId, ObjectId } from '@pi/schema';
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
  /**
   * Your own models, after the built-in tiles, in this order. A tile that stays keeps its node;
   * the object picker only.
   */
  setModels(models: readonly { id: string; name: string }[]): void;
}

interface PickerOptions {
  readonly kind: ThumbKind;
  readonly label: string;
  readonly items: readonly { id: string; label: string }[];
  readonly thumbs: ThumbSource;
  readonly onPick: (id: string) => void;
  /** A right-click (or the Menu key) on a model's tile. */
  readonly onMenu?: (id: string, tile: HTMLButtonElement, e: MouseEvent) => void;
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

  const createTile = (item: { id: string; label: string }): Tile => {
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
    return tile;
  };

  for (const item of o.items) {
    const tile = createTile(item);
    tiles.push(tile);
    row.append(tile.button);
  }

  // Arrow keys move the choice, as in any radio group.
  row.addEventListener('keydown', (e) => {
    const step =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? -1
          : 0;
    const at = tiles.findIndex((t) => t.button === e.target);
    if (step === 0 || at < 0) return;
    e.preventDefault();
    const next = tiles[(at + step + tiles.length) % tiles.length];
    next?.button.focus();
    next?.button.click();
  });

  /** The chosen id, so a tile made later shows it. */
  let selected = '';
  const mark = (t: Tile): void => {
    const on = t.id === selected;
    t.button.setAttribute('aria-checked', String(on));
    t.button.classList.toggle('is-selected', on);
  };

  const root = el('div', { class: 'picker' }, row);

  return {
    root,
    select(id) {
      selected = id;
      tiles.forEach(mark);
    },
    refreshImages() {
      asked = true;
      for (const t of tiles) o.thumbs.request(o.kind, t.id);
    },
    setModels(models) {
      const built = o.items.length;
      for (let i = tiles.length - 1; i >= built; i -= 1) {
        const t = tiles[i] as Tile;
        if (models.some((m) => m.id === t.id)) continue;
        if (previewId === t.id) stopPreview();
        t.button.remove();
        tiles.splice(i, 1);
      }
      models.forEach((model, i) => {
        const at = built + i;
        let tile = tiles.find((t) => t.id === model.id);
        const made = !tile;
        if (!tile) {
          tile = createTile({ id: model.id, label: model.name });
          const { button } = tile;
          button.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            stopPreview();
            o.onMenu?.(model.id, button, e);
          });
          tiles.splice(at, 0, tile);
          row.insertBefore(button, row.children[at] ?? null);
          mark(tile);
        }
        const title = `${model.name}. Right-click to rename or delete.`;
        if (tile.button.title !== title) {
          tile.button.setAttribute('aria-label', model.name);
          tile.button.title = title;
        }
        if (made && asked) o.thumbs.request(o.kind, model.id);
      });
    },
  };
}

export function createObjectPicker(
  thumbs: ThumbSource,
  onPick: (id: ObjectId) => void,
  onMenu: (id: ModelId, tile: HTMLButtonElement, e: MouseEvent) => void,
): PickerHandle {
  return createPicker({
    kind: 'object',
    label: 'Object',
    items: OBJECTS.map((o) => ({ id: o.id, label: o.label })),
    thumbs,
    onPick: (id) => {
      onPick(id as ObjectId);
    },
    onMenu: (id, tile, e) => {
      onMenu(id as ModelId, tile, e);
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
