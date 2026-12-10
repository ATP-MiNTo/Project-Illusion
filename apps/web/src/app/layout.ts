/** How big the object is at size 1, as a fraction of the window's shorter side. */
export const BASE_RADIUS = 0.3;
/** Gap kept between the object and the panel or window edge, in pixels. */
const MARGIN = 24;

export interface Target {
  x: number;
  y: number;
  radius: number;
}

/** The left edge of the part of the window the panel does not cover, in pixels. */
export function freeLeft(width: number, panelRight: number): number {
  return Math.min(panelRight + MARGIN, width - 1);
}

/**
 * Where the object goes. Closed: the window centre. Open: the centre of the part of the window
 * the panel does not cover, shrunk when it would not fit there. Offsets are from the window
 * centre, with y up.
 */
export function computeTarget(
  out: Target,
  width: number,
  height: number,
  size: number,
  panelRight: number | null,
): void {
  const wanted = BASE_RADIUS * Math.min(width, height) * size;
  if (panelRight === null) {
    out.x = 0;
    out.y = 0;
    out.radius = wanted;
    return;
  }
  const left = freeLeft(width, panelRight);
  const free = Math.max(1, width - left - MARGIN);
  const fit = Math.max(8, Math.min(free, height - MARGIN * 2) / 2);
  out.x = left + free / 2 - width / 2;
  out.y = 0;
  out.radius = Math.min(wanted, fit);
}
