import { el } from './dom.ts';

/** The screen number of the label's address, 1 to 8 exactly, or null. */
export function parseScreenNumber(search: string): string | null {
  const n = new URLSearchParams(search).get('n');
  return n !== null && /^[1-8]$/.test(n) ? n : null;
}

/**
 * The label the desktop app puts in the middle of a screen (`/?view=number&n=1`): the logo and the
 * screen's number on a transparent page. It reads nothing and starts no service.
 */
export function startNumber(root: HTMLElement, n: string | null): void {
  document.documentElement.classList.add('number-view');
  if (n === null) return;
  root.append(el('div', { class: 'screen-label' }, el('span', { text: n })));
}
