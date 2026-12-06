/**
 * Where each physical key sits on a staggered keyboard, as a position from 0 to 1 from the top-left
 * of the layout. `KeyboardEvent.code` names the physical key, so the position does not depend on the
 * keyboard language. Only this position is ever kept, never the key itself.
 *
 * Each row lists key codes left to right in key units. A number is a gap, `Code*w` is a key `w`
 * units wide, and any other token is a key one unit wide. Keys that the page ignores (Tab, Enter,
 * Shift and the other modifiers) are left as gaps. Numpad, arrows and function keys are not mapped.
 */
const ROW_WIDTH = 15;

const ROWS: readonly string[] = [
  'Backquote Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0 Minus Equal Backspace*2',
  '1.5 KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight Backslash*1.5',
  'CapsLock*1.75 KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote 2.25',
  '2.25 KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash 2.75',
  '3.75 Space*7.5 3.75',
];

export interface KeyPosition {
  readonly x: number;
  readonly y: number;
}

function build(): ReadonlyMap<string, KeyPosition> {
  const map = new Map<string, KeyPosition>();
  ROWS.forEach((row, r) => {
    let cursor = 0;
    for (const token of row.split(' ')) {
      const gap = Number(token);
      if (!Number.isNaN(gap)) {
        cursor += gap;
        continue;
      }
      const [code = '', widthText] = token.split('*');
      const width = widthText === undefined ? 1 : Number(widthText);
      map.set(code, { x: (cursor + width / 2) / ROW_WIDTH, y: (r + 0.5) / ROWS.length });
      cursor += width;
    }
  });
  return map;
}

/** Built once when the module loads. Looking a code up allocates nothing. */
export const KEY_LAYOUT: ReadonlyMap<string, KeyPosition> = build();
