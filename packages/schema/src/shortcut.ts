/**
 * The settings shortcut as the page sends it to the desktop app: modifiers in a fixed order and
 * one key token, joined by "-" (`ctrl-alt-i`, `f8`). The app checks it again with its own list.
 */
export const DEFAULT_SHORTCUT = 'ctrl-alt-i';

const MODIFIERS = ['ctrl', 'alt', 'shift', 'cmd'] as const;

/** `KeyboardEvent.code` to the key token, for the keys that are not a letter, digit or F-key. */
const NAMED: Readonly<Record<string, string>> = {
  Space: 'space',
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  Home: 'home',
  End: 'end',
  PageUp: 'pageup',
  PageDown: 'pagedown',
  Insert: 'insert',
  Delete: 'delete',
  Minus: 'minus',
  Equal: 'equal',
  BracketLeft: 'bracketleft',
  BracketRight: 'bracketright',
  Semicolon: 'semicolon',
  Quote: 'quote',
  Backquote: 'backquote',
  Backslash: 'backslash',
  Comma: 'comma',
  Period: 'period',
  Slash: 'slash',
};

/** What a key cap shows for a token that is not just its own capital. */
const CAPS: Readonly<Record<string, string>> = {
  ctrl: 'Ctrl',
  alt: 'Alt',
  shift: 'Shift',
  cmd: 'Cmd',
  space: 'Space',
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
  home: 'Home',
  end: 'End',
  pageup: 'Page Up',
  pagedown: 'Page Down',
  insert: 'Insert',
  delete: 'Delete',
  minus: '-',
  equal: '=',
  bracketleft: '[',
  bracketright: ']',
  semicolon: ';',
  quote: "'",
  backquote: '`',
  backslash: '\\',
  comma: ',',
  period: '.',
  slash: '/',
};

const F_KEY = /^f([1-9]|1[0-9]|2[0-4])$/;
const NAMED_TOKENS: ReadonlySet<string> = new Set(Object.values(NAMED));

function isKeyToken(token: string): boolean {
  return /^[a-z0-9]$/.test(token) || F_KEY.test(token) || NAMED_TOKENS.has(token);
}

export function keyToken(code: string): string | null {
  const plain = /^(?:Key([A-Z])|Digit([0-9])|(F[0-9]{1,2}))$/.exec(code);
  const token = plain ? (plain[1] ?? plain[2] ?? plain[3] ?? '').toLowerCase() : NAMED[code];
  return token !== undefined && isKeyToken(token) ? token : null;
}

/** A combo in the exact grammar, or null. Without Ctrl, Alt or Cmd only an F-key is taken. */
export function parseShortcut(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 40) return null;
  const parts = value.split('-');
  const key = parts.pop() ?? '';
  if (!isKeyToken(key)) return null;
  let from = 0;
  for (const part of parts) {
    const at = MODIFIERS.indexOf(part as (typeof MODIFIERS)[number]);
    if (at < from) return null;
    from = at + 1;
  }
  return F_KEY.test(key) || parts.some((p) => p !== 'shift') ? value : null;
}

/** The names on the key caps, in order: `ctrl-alt-i` is Ctrl, Alt, I. */
export function shortcutCaps(combo: string): string[] {
  return combo.split('-').map((t) => CAPS[t] ?? t.toUpperCase());
}

/** The fields of a `keydown` event the recorder reads. */
export interface KeyPress {
  readonly key: string;
  readonly code: string;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
}

export type Recorded =
  /** Only modifiers are down so far. */
  | { readonly kind: 'held'; readonly caps: string[] }
  /** A key that would open settings while typing. */
  | { readonly kind: 'need-modifier' }
  /** A key or the Windows key that cannot be used. */
  | { readonly kind: 'unavailable'; readonly caps: string[] }
  | { readonly kind: 'combo'; readonly combo: string };

const MODIFIER_KEYS: ReadonlySet<string> = new Set(['Control', 'Alt', 'Shift', 'Meta', 'AltGraph']);

/** What one `keydown` means while a shortcut is being recorded. `mac` makes Meta the Cmd key. */
export function recordKey(e: KeyPress, mac: boolean): Recorded {
  const down = [e.ctrlKey, e.altKey, e.shiftKey, e.metaKey && mac];
  const mods: string[] = MODIFIERS.filter((_, i) => down[i]);
  const caps = mods.map((m) => CAPS[m] as string);
  const win = e.metaKey && !mac;
  if (MODIFIER_KEYS.has(e.key)) return { kind: 'held', caps: win ? [...caps, 'Win'] : caps };
  const token = keyToken(e.code);
  const last = token === null ? e.key : (CAPS[token] ?? token.toUpperCase());
  if (win) return { kind: 'unavailable', caps: [...caps, 'Win', last] };
  const strong = mods.some((m) => m !== 'shift');
  if (!strong && !(token !== null && F_KEY.test(token))) return { kind: 'need-modifier' };
  if (token === null) return { kind: 'unavailable', caps: [...caps, last] };
  return { kind: 'combo', combo: [...mods, token].join('-') };
}
