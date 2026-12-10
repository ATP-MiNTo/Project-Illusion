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
