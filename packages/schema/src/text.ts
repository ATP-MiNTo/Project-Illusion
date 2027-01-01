const DEFAULT_MAX = 200;

function isStripped(code: number): boolean {
  return (
    code <= 0x1f ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x2028 ||
    code === 0x2029 ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069) ||
    code === 0xfeff
  );
}

/**
 * Control and bidirectional override characters removed, trimmed, capped at `max` characters
 * (200 unless told otherwise).
 */
export function cleanText(value: unknown, max = DEFAULT_MAX): string | null {
  if (typeof value !== 'string') return null;
  // Work on a bounded prefix so a huge string costs nothing.
  const head = value.slice(0, max * 4);
  let out = '';
  for (let i = 0; i < head.length; i++) {
    if (!isStripped(head.charCodeAt(i))) out += head[i];
  }
  out = out.trim().slice(0, max);
  // Do not end on half of a surrogate pair.
  const last = out.charCodeAt(out.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) out = out.slice(0, -1);
  return out === '' ? null : out;
}

/** Letters, their marks, numbers and "-" stay in a safe name. */
const UNSAFE_RUN = /[^\p{L}\p{M}\p{N}-]+/gu;
/** A mark with nothing to sit on, such as the one that follows an emoji. */
const LOOSE_MARKS = /(?<![\p{L}\p{M}\p{N}])\p{M}+/gu;
const EDGES = /^[_-]+|[_-]+$/g;

/**
 * A name suggested from a file name: `def read().glb` gives `def_read`. At most `max` characters,
 * or null when nothing is left.
 */
export function safeName(value: unknown, max: number): string | null {
  const clean = cleanText(value, Math.max(DEFAULT_MAX, max * 4));
  if (clean === null) return null;
  let out = clean
    .replace(/\.glb$/i, '')
    .normalize('NFC')
    .replace(LOOSE_MARKS, '')
    .replace(UNSAFE_RUN, '_')
    .replace(EDGES, '')
    .slice(0, max);
  // Do not end on half of a surrogate pair.
  const last = out.charCodeAt(out.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) out = out.slice(0, -1);
  out = out.replace(EDGES, '');
  return out === '' ? null : out;
}
