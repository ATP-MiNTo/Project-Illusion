import type { ModelId, Settings } from '@pi/schema';
import { customModel, dropCustomModel, setCustomModel } from '../objects/custom-model.ts';
import { OBJECTS } from '../objects/registry.ts';
import { modelName, removeModel, renameModel } from '../persistence/model-store.ts';
import type { AppStore } from '../store/state.ts';
import { askConfirm } from './confirm-dialog.ts';
import { el } from './dom.ts';
import { openRenameDialog } from './model-dialog.ts';

/** The least room kept between the menu and the window's edge. */
const EDGE = 8;

/**
 * The right-click menu of a tile of your own model: Rename and Delete, at the pointer, or at the
 * tile when the keyboard asked. Returns what opens it.
 */
export function createModelMenu(ctx: {
  readonly store: AppStore;
  commit(patch: Partial<Settings>): void;
}): (id: ModelId, tile: HTMLButtonElement, e: MouseEvent) => void {
  let close: ((refocus: boolean) => void) | null = null;

  const rename = (id: ModelId, tile: HTMLButtonElement): void => {
    const model = customModel(id);
    if (!model) return;
    openRenameDialog({
      returnTo: tile,
      name: model.name,
      save: async (next) => {
        if (!(await renameModel(id, next))) return "Your object couldn't be renamed.";
        const now = customModel(id);
        if (now) setCustomModel({ ...now, name: modelName(next) });
        return null;
      },
    });
  };

  const remove = async (id: ModelId, tile: HTMLButtonElement, host: HTMLElement): Promise<void> => {
    const model = customModel(id);
    if (!model) return;
    const row = tile.parentElement;
    const near = tile.nextElementSibling ?? tile.previousElementSibling;
    const { answer } = await askConfirm({
      title: `Delete ${model.name}?`,
      text: ['It is removed from this computer.'],
      buttons: [{ id: 'delete', label: 'Delete', kind: 'danger' }],
      host,
    });
    if (answer !== 'delete' || !(await removeModel(id))) return;
    const showing = ctx.store.get().object === id;
    const first = OBJECTS[0];
    if (showing && first) ctx.commit({ object: first.id });
    dropCustomModel(id);
    const next = showing ? row?.querySelector('[aria-checked="true"]') : near;
    if (next instanceof HTMLElement) next.focus({ preventScroll: true });
  };

  return (id, tile, e) => {
    close?.(false);
    // Inside the menu, so a click in it is not a click outside the panel.
    const host = tile.closest<HTMLElement>('.menu') ?? document.body;
    const items = [
      ['Rename', () => rename(id, tile)],
      ['Delete', () => void remove(id, tile, host)],
    ] as const;
    const root = el('div', {
      class: 'look-menu model-menu',
      // `data-menu` keeps key presses here from counting as keyboard reactions.
      attrs: {
        role: 'menu',
        'aria-label': `${customModel(id)?.name ?? ''} actions`,
        'data-menu': '',
      },
    });
    const buttons = items.map(([text, run]) => {
      const button = el('button', {
        class: 'look-menu-item',
        text,
        attrs: { type: 'button', role: 'menuitem' },
      });
      button.addEventListener('click', () => {
        close?.(true);
        run();
      });
      root.append(button);
      return button;
    });

    const dismiss = (): void => {
      close?.(false);
    };
    const outside = (event: Event): void => {
      if (!(event.target instanceof Node) || !root.contains(event.target)) dismiss();
    };
    close = (refocus) => {
      close = null;
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('scroll', outside, true);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('blur', dismiss);
      if (refocus) tile.focus({ preventScroll: true });
      root.remove();
    };
    root.addEventListener('focusout', (event) => {
      const to = event.relatedTarget;
      if (to instanceof Node && !root.contains(to)) dismiss();
    });
    root.addEventListener('keydown', (event) => {
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const to =
        event.key === 'ArrowDown'
          ? at + 1
          : event.key === 'ArrowUp'
            ? at - 1
            : event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? buttons.length - 1
                : null;
      if (event.key === 'Escape' || event.key === 'Tab') close?.(true);
      else if (to !== null) {
        buttons[(to + buttons.length) % buttons.length]?.focus({ preventScroll: true });
      } else return;
      // The key is the menu's alone: the panel stays.
      event.preventDefault();
      event.stopPropagation();
    });

    host.append(root);
    // A right-click (or a Mac's Control-click) opens at the pointer; the Menu key, Shift+F10 and a
    // long press at the tile.
    const pointer = e.button === 2 || e.ctrlKey;
    const box = tile.getBoundingClientRect();
    const x = pointer ? e.clientX : box.left;
    const y = pointer ? e.clientY : box.bottom;
    const clamp = (v: number, most: number): number => Math.max(EDGE, Math.min(v, most - EDGE));
    root.style.left = `${String(clamp(x, window.innerWidth - root.offsetWidth))}px`;
    root.style.top = `${String(clamp(y, window.innerHeight - root.offsetHeight))}px`;
    buttons[0]?.focus({ preventScroll: true });
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('scroll', outside, true);
    window.addEventListener('resize', dismiss);
    window.addEventListener('blur', dismiss);
  };
}
