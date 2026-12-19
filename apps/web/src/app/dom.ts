export type Child = Node | string;

export interface ElProps {
  class?: string;
  text?: string;
  attrs?: Readonly<Record<string, string>>;
}

/** Builds an element with text set through `textContent`, never `innerHTML`. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: ElProps = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.class) node.className = props.class;
  if (props.text !== undefined) node.textContent = props.text;
  if (props.attrs) {
    for (const [k, v] of Object.entries(props.attrs)) node.setAttribute(k, v);
  }
  for (const c of children) node.append(c);
  return node;
}

/**
 * A word with the glitch effect (see `.glitch-word` in styles.css). Each letter is its own span
 * with two CSS-made copies of the letter (from `data-text`) that flicker by a pixel or two in a
 * short burst; the bursts run across the letters in order, one at a time, then loop. The word is
 * one `aria-label` and the letters are hidden from assistive technology, so it reads as the
 * word. Built with the DOM (`textContent` and `style.setProperty`), never from markup. The
 * custom properties are `--n` (the letter count) on the word and `--i` (the position) on each
 * letter; the cycle is `--n` times `--step`.
 */
export function glitchText(text: string): HTMLElement {
  const letters = Array.from(text);
  const word = el('span', { class: 'glitch-word', attrs: { 'aria-label': text } });
  word.style.setProperty('--n', String(letters.length));
  letters.forEach((letter, index) => {
    const node = el('span', {
      class: 'glitch',
      text: letter,
      attrs: { 'data-text': letter, 'aria-hidden': 'true' },
    });
    node.style.setProperty('--i', String(index));
    word.append(node);
  });
  return word;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Readonly<Record<string, string>> = {},
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

export type IconName =
  | 'close'
  | 'burger'
  | 'fullscreen'
  | 'fullscreen-exit'
  | 'eye'
  | 'eye-off'
  | 'rotate'
  | 'direction'
  | 'chevron-left'
  | 'chevron-right'
  | 'play'
  | 'pause'
  | 'skip-back'
  | 'skip-forward'
  | 'refresh'
  | 'check'
  | 'alert'
  | 'arrow-down'
  | 'clock'
  | 'settings'
  | 'more';

const ICON_PATHS: Readonly<Record<IconName, readonly string[]>> = {
  close: ['M6 6l12 12', 'M18 6L6 18'],
  burger: ['M4 7h16', 'M4 12h16', 'M4 17h16'],
  fullscreen: [
    'M4 9V6.5A2.5 2.5 0 0 1 6.5 4H9',
    'M15 4h2.5A2.5 2.5 0 0 1 20 6.5V9',
    'M20 15v2.5a2.5 2.5 0 0 1-2.5 2.5H15',
    'M9 20H6.5A2.5 2.5 0 0 1 4 17.5V15',
  ],
  'fullscreen-exit': [
    'M9 4v2.5A2.5 2.5 0 0 1 6.5 9H4',
    'M20 9h-2.5A2.5 2.5 0 0 1 15 6.5V4',
    'M15 20v-2.5a2.5 2.5 0 0 1 2.5-2.5H20',
    'M4 15h2.5A2.5 2.5 0 0 1 9 17.5V20',
  ],
  eye: ['M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'],
  'eye-off': [
    'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z',
    'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
    'M4 4l16 16',
  ],
  rotate: ['M20 12a8 8 0 1 1-2.6-5.9', 'M20 4v5h-5'],
  direction: ['M4 8h15', 'M15 4l4 4-4 4', 'M20 16H5', 'M9 12l-4 4 4 4'],
  'chevron-left': ['M15 6l-6 6 6 6'],
  'chevron-right': ['M9 6l6 6-6 6'],
  play: ['M8.5 6v12l9.5-6z'],
  pause: ['M8 6h2.5v12H8z', 'M13.5 6H16v12h-2.5z'],
  'skip-back': ['M17.5 6v12L9 12z', 'M6.5 6v12'],
  'skip-forward': ['M6.5 6v12L15 12z', 'M17.5 6v12'],
  refresh: ['M20 12a8 8 0 1 1-2.6-5.9', 'M20 4v5h-5'],
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  alert: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 7.5v5.5', 'M12 16.5h.01'],
  'arrow-down': ['M12 5v14', 'M6 13l6 6 6-6'],
  more: ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'],
  clock: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 7.5V12l3 2'],
  settings: [
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z',
  ],
};

/** Solid icons: filled shapes with a thin rounded outline. */
const FILLED: ReadonlySet<IconName> = new Set<IconName>([
  'play',
  'pause',
  'skip-back',
  'skip-forward',
]);

/** A 24 by 24 stroke icon. Decorative: the button around it carries the accessible name. */
export function icon(name: IconName, size = 20): SVGSVGElement {
  const svg = svgEl('svg', {
    viewBox: '0 0 24 24',
    width: String(size),
    height: String(size),
    fill: FILLED.has(name) ? 'currentColor' : 'none',
    stroke: 'currentColor',
    'stroke-width': FILLED.has(name) ? '1.5' : '2',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  for (const d of ICON_PATHS[name]) svg.append(svgEl('path', { d }));
  return svg;
}

/** Swaps the icon inside a button. */
export function setIcon(button: HTMLElement, name: IconName): void {
  button.querySelector('svg')?.remove();
  button.prepend(icon(name));
}
