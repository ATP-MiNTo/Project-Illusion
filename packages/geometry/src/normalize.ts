import type { Face } from './types.ts';

export function signedArea(pts: readonly number[]): number {
  let a = 0;
  const n = pts.length / 2;
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    a += (pts[2 * i] ?? 0) * (pts[2 * j + 1] ?? 0) - (pts[2 * j] ?? 0) * (pts[2 * i + 1] ?? 0);
  }
  return a / 2;
}

/** Makes a face counter-clockwise, keeping its path values matched to the vertices. */
export function ccw(face: Face): Face {
  if (signedArea(face.pts) >= 0) return face;
  const n = face.pts.length / 2;
  const pts: number[] = [];
  const path: number[] = [];
  for (let i = n - 1; i >= 0; i -= 1) {
    pts.push(face.pts[2 * i] ?? 0, face.pts[2 * i + 1] ?? 0);
    if (face.path) path.push(face.path[i] ?? 0);
  }
  return face.path ? { pts, shade: face.shade, path } : { pts, shade: face.shade };
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function boundsOf(faces: readonly Face[]): Bounds {
  const b: Bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const f of faces) {
    for (let i = 0; i < f.pts.length; i += 2) {
      const x = f.pts[i] ?? 0;
      const y = f.pts[i + 1] ?? 0;
      b.minX = Math.min(b.minX, x);
      b.maxX = Math.max(b.maxX, x);
      b.minY = Math.min(b.minY, y);
      b.maxY = Math.max(b.maxY, y);
    }
  }
  return b;
}

/** Moves the faces so `centre` is the origin and scales them so the farthest vertex is at 1. */
export function fitToUnitCircle(faces: readonly Face[], cx: number, cy: number): Face[] {
  let radius = 0;
  for (const f of faces) {
    for (let i = 0; i < f.pts.length; i += 2) {
      radius = Math.max(radius, Math.hypot((f.pts[i] ?? 0) - cx, (f.pts[i + 1] ?? 0) - cy));
    }
  }
  const k = radius > 0 ? 1 / radius : 1;
  return faces.map((f) => {
    const pts: number[] = [];
    for (let i = 0; i < f.pts.length; i += 2) {
      pts.push(((f.pts[i] ?? 0) - cx) * k, ((f.pts[i + 1] ?? 0) - cy) * k);
    }
    return f.path ? { pts, shade: f.shade, path: f.path } : { pts, shade: f.shade };
  });
}

export function boundsCentre(faces: readonly Face[]): [number, number] {
  const b = boundsOf(faces);
  return [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];
}
