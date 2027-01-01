/**
 * A small strict reader for the one thing the app takes from a `.glb` file: its triangles. The
 * file is untrusted. Nothing is fetched or decoded beyond the JSON and the numbers of the meshes:
 * textures, samplers, animations, skins, cameras, extras, extensions and names are never read, and
 * of an image only whether it points elsewhere. Every count is checked against its limit before anything is allocated for it.
 */

/** The largest file, in bytes. */
export const GLB_MAX_BYTES = 32 * 1024 * 1024;
/** The largest JSON chunk, in bytes. */
export const GLB_MAX_JSON_BYTES = 4 * 1024 * 1024;
/** Counted after node instancing: one mesh used by many nodes counts each time. */
export const MODEL_MAX_TRIANGLES = 200_000;
/** Each output vertex belongs to a triangle corner, so there are never more than this. */
export const MODEL_MAX_VERTICES = MODEL_MAX_TRIANGLES * 3;
export const GLB_MAX_NODE_VISITS = 10_000;
export const GLB_MAX_NODE_DEPTH = 64;
/** Primitives drawn over all instances: bounds the work of a file of many tiny ones. */
export const GLB_MAX_PRIMITIVES = 10_000;
/** The most models of your own that are kept, and the most triangles they may have together. */
export const MODELS_MAX = 12;
export const MODELS_MAX_TRIANGLES = 600_000;

/** Why another model of `adding` triangles has no room beside the `held` ones, or null. */
export function modelsFull(held: readonly number[], adding: number): 'count' | 'total' | null {
  if (held.length >= MODELS_MAX) return 'count';
  return held.reduce((sum, t) => sum + t, adding) > MODELS_MAX_TRIANGLES ? 'total' : null;
}

/** What is kept of a model: centred on its bounding box, its farthest vertex at radius 1. */
export interface ModelMesh {
  readonly positions: Float32Array<ArrayBuffer>;
  readonly normals: Float32Array<ArrayBuffer>;
  /** Per vertex: 0 plain, 1 dark, 2 light. */
  readonly tones: Uint8Array<ArrayBuffer>;
  readonly indices: Uint32Array<ArrayBuffer>;
}

export type GlbFailure =
  | 'too-large'
  | 'not-glb'
  | 'broken'
  | 'hidden-data'
  | 'unsupported'
  | 'external'
  | 'too-detailed'
  | 'too-complex'
  | 'empty';

export type GlbResult =
  | { readonly ok: true; readonly model: ModelMesh }
  | { readonly ok: false; readonly reason: GlbFailure };

const MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const FLOAT = 5126;
const INDEX_SIZES: Readonly<Record<number, number>> = { 5121: 1, 5123: 2, 5125: 4 };
const EMISSIVE_LIGHT = 0.05;
const DARK_LUMINANCE = 0.12;
/** The square of the sine of the smallest corner a triangle may have and still be kept. */
const FLAT_TRIANGLE = 1e-16;

class Refused extends Error {
  constructor(readonly reason: GlbFailure) {
    super(reason);
  }
}

function fail(reason: GlbFailure = 'broken'): never {
  throw new Refused(reason);
}

type Json = Readonly<Record<string, unknown>>;

/** An own property only, so nothing is ever read from a prototype. */
function get(from: Json, key: string): unknown {
  return Object.hasOwn(from, key) ? from[key] : undefined;
}

function obj(value: unknown): Json {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail();
  return value as Json;
}

/** A missing list reads as empty. */
function list(value: unknown): readonly unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) fail();
  return value as readonly unknown[];
}

/** A non-negative safe integer; `fallback` when the key is missing. */
function count(value: unknown, fallback?: number): number {
  const v = value === undefined ? fallback : value;
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) fail();
  return v;
}

/** The item of `items` at the index `value`. */
function at(items: readonly unknown[], value: unknown): unknown {
  const i = count(value);
  if (i >= items.length) fail();
  return items[i];
}

function numbers(value: unknown, length: number, fallback: readonly number[]): readonly number[] {
  if (value === undefined) return fallback;
  if (!Array.isArray(value) || value.length !== length) fail();
  for (const v of value as unknown[]) {
    if (typeof v !== 'number' || !Number.isFinite(v)) fail();
  }
  return value as number[];
}

interface Parts {
  readonly json: Json;
  readonly bin: DataView | null;
}

/** The header and the chunks. */
function readChunks(bytes: Uint8Array): Parts {
  if (bytes.byteLength > GLB_MAX_BYTES) fail('too-large');
  if (bytes.byteLength < 12) fail('not-glb');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== MAGIC) fail('not-glb');
  if (view.getUint32(4, true) !== 2) fail('unsupported');
  if (view.getUint32(8, true) !== bytes.byteLength) fail();
  let json: Json | null = null;
  let bin: DataView | null = null;
  let offset = 12;
  for (let chunk = 0; offset < bytes.byteLength; chunk += 1) {
    if (offset + 8 > bytes.byteLength) fail();
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (length % 4 !== 0 || length > bytes.byteLength - start) fail();
    // The JSON, then the numbers: anything else does not belong in a model.
    if (chunk > 1 || type !== (chunk === 0 ? CHUNK_JSON : CHUNK_BIN)) fail('hidden-data');
    if (chunk === 0) {
      if (length > GLB_MAX_JSON_BYTES) fail('too-complex');
      const text = new TextDecoder('utf-8', { fatal: true }).decode(
        bytes.subarray(start, start + length),
      );
      json = obj(JSON.parse(text));
    } else {
      bin = new DataView(bytes.buffer, bytes.byteOffset + start, length);
    }
    offset = start + length;
  }
  if (!json) fail();
  return { json, bin };
}

/** A 3 by 4 affine transform, row by row. */
type Affine = readonly number[];
const IDENTITY: Affine = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

function multiply(a: Affine, b: Affine): Affine {
  const out = new Array<number>(12);
  for (let r = 0; r < 3; r += 1) {
    for (let c = 0; c < 4; c += 1) {
      let sum = c === 3 ? (a[r * 4 + 3] as number) : 0;
      for (let k = 0; k < 3; k += 1) sum += (a[r * 4 + k] as number) * (b[k * 4 + c] as number);
      if (!Number.isFinite(sum)) fail();
      out[r * 4 + c] = sum;
    }
  }
  return out;
}

/** A node's own transform: its matrix (column by column in the file), or its translation, rotation and scale. */
function localTransform(node: Json): Affine {
  const matrix = get(node, 'matrix');
  if (matrix !== undefined) {
    const m = numbers(matrix, 16, []) as number[];
    if (m[3] !== 0 || m[7] !== 0 || m[11] !== 0 || m[15] !== 1) fail();
    return [0, 1, 2].flatMap((r) => [0, 1, 2, 3].map((c) => m[c * 4 + r] as number));
  }
  const t = numbers(get(node, 'translation'), 3, [0, 0, 0]);
  const s = numbers(get(node, 'scale'), 3, [1, 1, 1]);
  const q = numbers(get(node, 'rotation'), 4, [0, 0, 0, 1]);
  const length = Math.hypot(...q);
  if (!(length > 0) || !Number.isFinite(length)) fail();
  const [x, y, z, w] = q.map((v) => v / length) as [number, number, number, number];
  const [sx, sy, sz] = s as [number, number, number];
  return [
    (1 - 2 * (y * y + z * z)) * sx,
    2 * (x * y - z * w) * sy,
    2 * (x * z + y * w) * sz,
    t[0] as number,
    2 * (x * y + z * w) * sx,
    (1 - 2 * (x * x + z * z)) * sy,
    2 * (y * z - x * w) * sz,
    t[1] as number,
    2 * (x * z - y * w) * sx,
    2 * (y * z + x * w) * sy,
    (1 - 2 * (x * x + y * y)) * sz,
    t[2] as number,
  ];
}

interface Instance {
  readonly mesh: unknown;
  readonly world: Affine;
}

interface Visit {
  readonly index: number;
  readonly parent: Visit | null;
  readonly depth: number;
  readonly world: Affine;
}

/** Every use of a mesh by the default scene, with where it stands. */
function walk(json: Json): Instance[] {
  const nodes = list(get(json, 'nodes'));
  const scenes = list(get(json, 'scenes'));
  let roots: readonly unknown[];
  if (scenes.length > 0) {
    const chosen = get(json, 'scene');
    roots = list(get(obj(at(scenes, chosen === undefined ? 0 : chosen)), 'nodes'));
  } else {
    const children = new Set<unknown>();
    for (const node of nodes) {
      for (const child of list(get(obj(node), 'children'))) children.add(child);
    }
    roots = nodes.map((_, i) => i).filter((i) => !children.has(i));
  }

  const instances: Instance[] = [];
  const stack: Visit[] = [];
  let visits = 0;
  const push = (items: readonly unknown[], parent: Visit | null): void => {
    visits += items.length;
    if (visits > GLB_MAX_NODE_VISITS) fail('too-complex');
    const depth = parent ? parent.depth + 1 : 1;
    if (items.length > 0 && depth > GLB_MAX_NODE_DEPTH) fail('too-complex');
    for (const item of items) {
      const node = obj(at(nodes, item));
      const index = item as number;
      for (let up = parent; up; up = up.parent) if (up.index === index) fail();
      const local = localTransform(node);
      const world = multiply(parent ? parent.world : IDENTITY, local);
      stack.push({ index, parent, depth, world });
    }
  };
  push(roots, null);
  for (let visit = stack.pop(); visit; visit = stack.pop()) {
    const node = obj(at(nodes, visit.index));
    const mesh = get(node, 'mesh');
    if (mesh !== undefined) instances.push({ mesh, world: visit.world });
    push(list(get(node, 'children')), visit);
  }
  return instances;
}

/** Where an accessor's numbers are in the BIN chunk, all of them known to be inside it. */
interface Accessor {
  readonly componentType: number;
  readonly count: number;
  readonly offset: number;
  readonly stride: number;
}

class Reader {
  private readonly accessors: readonly unknown[];
  private readonly views: readonly unknown[];
  private readonly buffers: readonly unknown[];

  constructor(
    json: Json,
    readonly bin: DataView | null,
  ) {
    this.accessors = list(get(json, 'accessors'));
    this.views = list(get(json, 'bufferViews'));
    this.buffers = list(get(json, 'buffers'));
  }

  accessor(index: unknown, kind: 'vec3' | 'index'): Accessor {
    const a = obj(at(this.accessors, index));
    if (get(a, 'sparse') !== undefined) fail('unsupported');
    const componentType = count(get(a, 'componentType'));
    const type = get(a, 'type');
    let size: number;
    let components: number;
    if (kind === 'vec3') {
      if (componentType !== FLOAT || type !== 'VEC3') fail('unsupported');
      size = 4;
      components = 3;
    } else {
      size = INDEX_SIZES[componentType] ?? fail();
      if (type !== 'SCALAR') fail();
      components = 1;
    }
    const total = count(get(a, 'count'));
    const offset = count(get(a, 'byteOffset'), 0);

    const view = obj(at(this.views, get(a, 'bufferView')));
    const bufferIndex = get(view, 'buffer');
    const buffer = obj(at(this.buffers, bufferIndex));
    if (bufferIndex !== 0 || !this.bin) fail();
    const bufferLength = count(get(buffer, 'byteLength'));
    const viewOffset = count(get(view, 'byteOffset'), 0);
    const viewLength = count(get(view, 'byteLength'));
    if (bufferLength > this.bin.byteLength || viewOffset > bufferLength) fail();
    if (viewLength > bufferLength - viewOffset) fail();

    const element = size * components;
    const byteStride = get(view, 'byteStride');
    if (byteStride !== undefined && kind === 'index') fail();
    const stride = byteStride === undefined ? element : count(byteStride);
    if (stride < element || stride > 252 || stride % size !== 0) fail();
    if (offset % size !== 0 || (viewOffset + offset) % size !== 0) fail();
    // `total` is held to the view's length first, so the product below stays a safe integer.
    if (total < 1 || total > viewLength || offset > viewLength) fail();
    if (offset + (total - 1) * stride + element > viewLength) fail();
    return { componentType, count: total, offset: viewOffset + offset, stride };
  }
}

interface Primitive {
  readonly mode: number;
  readonly position: Accessor;
  readonly normal: Accessor | null;
  readonly index: Accessor | null;
  readonly triangles: number;
  readonly tone: number;
  readonly world: Affine;
}

function toneOf(materials: readonly unknown[], index: unknown): number {
  if (index === undefined) return 0;
  const material = obj(at(materials, index));
  const emissive = numbers(get(material, 'emissiveFactor'), 3, [0, 0, 0]);
  if (emissive.some((v) => v > EMISSIVE_LIGHT)) return 2;
  const pbr = get(material, 'pbrMetallicRoughness');
  if (pbr === undefined) return 0;
  const o = obj(pbr);
  if (get(o, 'baseColorTexture') !== undefined) return 0;
  const [r, g, b] = numbers(get(o, 'baseColorFactor'), 4, [1, 1, 1, 1]) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < DARK_LUMINANCE ? 1 : 0;
}

/** The triangle primitives of every instance, counted against the limits before any is read. */
function gather(json: Json, reader: Reader): Primitive[] {
  const meshes = list(get(json, 'meshes'));
  const materials = list(get(json, 'materials'));
  const out: Primitive[] = [];
  let primitives = 0;
  let triangles = 0;
  let vertices = 0;
  for (const instance of walk(json)) {
    const parts = list(get(obj(at(meshes, instance.mesh)), 'primitives'));
    primitives += parts.length;
    if (primitives > GLB_MAX_PRIMITIVES) fail('too-complex');
    for (const part of parts) {
      const p = obj(part);
      const mode = count(get(p, 'mode'), 4);
      if (mode > 6) fail();
      // Points and lines have no surface.
      if (mode < 4) continue;
      const attributes = obj(get(p, 'attributes'));
      const positionIndex = get(attributes, 'POSITION');
      if (positionIndex === undefined) continue;
      const position = reader.accessor(positionIndex, 'vec3');
      const normalIndex = get(attributes, 'NORMAL');
      const normal = normalIndex === undefined ? null : reader.accessor(normalIndex, 'vec3');
      if (normal && normal.count !== position.count) fail();
      const indices = get(p, 'indices');
      const index = indices === undefined ? null : reader.accessor(indices, 'index');
      const corners = index ? index.count : position.count;
      if (mode === 4 ? corners % 3 !== 0 : corners < 3) fail();
      const own = mode === 4 ? corners / 3 : corners - 2;
      triangles += own;
      vertices += position.count;
      if (triangles > MODEL_MAX_TRIANGLES || vertices > MODEL_MAX_VERTICES) fail('too-detailed');
      const tone = toneOf(materials, get(p, 'material'));
      out.push({ mode, position, normal, index, triangles: own, tone, world: instance.world });
    }
  }
  return out;
}

/** The three floats of element `i`, all finite. */
function vec3(bin: DataView, a: Accessor, i: number, out: Float64Array, to: number): void {
  const offset = a.offset + i * a.stride;
  for (let k = 0; k < 3; k += 1) {
    const v = bin.getFloat32(offset + k * 4, true);
    if (!Number.isFinite(v)) fail();
    out[to + k] = v;
  }
}

function readIndex(bin: DataView, a: Accessor, i: number): number {
  const offset = a.offset + i * a.stride;
  if (a.componentType === 5121) return bin.getUint8(offset);
  if (a.componentType === 5123) return bin.getUint16(offset, true);
  return bin.getUint32(offset, true);
}

/** Scales `v[at..at+2]` to length 1. False when it has no direction. */
function unit(v: Float64Array, at: number): boolean {
  const x = v[at] as number;
  const y = v[at + 1] as number;
  const z = v[at + 2] as number;
  const length = Math.hypot(x, y, z);
  if (!(length > 0) || !Number.isFinite(length)) return false;
  v[at] = x / length;
  v[at + 1] = y / length;
  v[at + 2] = z / length;
  return true;
}

/**
 * The face normal of the triangle at `a`, `b`, `c` of `p` into `out`. False when the triangle has
 * no area. The edges are scaled first, so neither huge nor tiny models lose the answer.
 */
function faceNormal(p: Float64Array, a: number, b: number, c: number, out: Float64Array): boolean {
  const ux = (p[b] as number) - (p[a] as number);
  const uy = (p[b + 1] as number) - (p[a + 1] as number);
  const uz = (p[b + 2] as number) - (p[a + 2] as number);
  const vx = (p[c] as number) - (p[a] as number);
  const vy = (p[c + 1] as number) - (p[a + 1] as number);
  const vz = (p[c + 2] as number) - (p[a + 2] as number);
  const u = Math.max(Math.abs(ux), Math.abs(uy), Math.abs(uz));
  const v = Math.max(Math.abs(vx), Math.abs(vy), Math.abs(vz));
  if (!(u > 0) || !(v > 0)) return false;
  const x = (uy / u) * (vz / v) - (uz / u) * (vy / v);
  const y = (uz / u) * (vx / v) - (ux / u) * (vz / v);
  const z = (ux / u) * (vy / v) - (uy / u) * (vx / v);
  out[0] = x;
  out[1] = y;
  out[2] = z;
  return x * x + y * y + z * z > FLAT_TRIANGLE && unit(out, 0);
}

function build(primitives: readonly Primitive[], bin: DataView): ModelMesh {
  let triangles = 0;
  let most = 0;
  for (const p of primitives) {
    triangles += p.triangles;
    most = Math.max(most, p.position.count);
  }
  const corners = triangles * 3;
  const positions = new Float64Array(corners * 3);
  const normals = new Float64Array(corners * 3);
  const tones = new Uint8Array(corners);
  const indices = new Uint32Array(corners);
  // One primitive at a time: its vertices moved into place, and where each has been written.
  const moved = new Float64Array(most * 3);
  const turned = new Float64Array(most * 3);
  const written = new Int32Array(most);
  const smooth = new Uint8Array(most);
  const source = new Float64Array(3);
  const flat = new Float64Array(3);
  const corner = [0, 0, 0];
  let vertices = 0;
  let used = 0;

  for (const p of primitives) {
    const [a = 0, b = 0, c = 0, tx = 0, d = 0, e = 0, f = 0, ty = 0, g = 0, h = 0, i = 0, tz = 0] =
      p.world;
    // The cofactors: the inverse transpose times the determinant. Only the direction matters.
    const co = [
      e * i - f * h,
      f * g - d * i,
      d * h - e * g,
      c * h - b * i,
      a * i - c * g,
      b * g - a * h,
      b * f - c * e,
      c * d - a * f,
      a * e - b * d,
    ] as const;
    const det = a * co[0] + b * co[1] + c * co[2];
    const mirrored = det < 0;
    const sign = mirrored ? -1 : 1;
    const total = p.position.count;
    for (let v = 0; v < total; v += 1) {
      vec3(bin, p.position, v, source, 0);
      const [x, y, z] = source as unknown as [number, number, number];
      const px = a * x + b * y + c * z + tx;
      const py = d * x + e * y + f * z + ty;
      const pz = g * x + h * y + i * z + tz;
      if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) fail();
      moved[v * 3] = px;
      moved[v * 3 + 1] = py;
      moved[v * 3 + 2] = pz;
      written[v] = -1;
      smooth[v] = 0;
      if (p.normal) {
        vec3(bin, p.normal, v, source, 0);
        const [nx, ny, nz] = source as unknown as [number, number, number];
        turned[v * 3] = sign * (co[0] * nx + co[1] * ny + co[2] * nz);
        turned[v * 3 + 1] = sign * (co[3] * nx + co[4] * ny + co[5] * nz);
        turned[v * 3 + 2] = sign * (co[6] * nx + co[7] * ny + co[8] * nz);
        // A flattened transform leaves no normal to trust.
        smooth[v] = det !== 0 && unit(turned, v * 3) ? 1 : 0;
      }
    }

    const at = (k: number): number => {
      const v = p.index ? readIndex(bin, p.index, k) : k;
      if (v >= total) fail();
      return v;
    };
    for (let t = 0; t < p.triangles; t += 1) {
      const first = p.mode === 4 ? t * 3 : t;
      let i0 = at(p.mode === 6 ? 0 : first);
      let i1 = at(p.mode === 6 ? t + 1 : first + 1);
      const i2 = at(p.mode === 6 ? t + 2 : first + 2);
      // Every other triangle of a strip is wound the other way round, and so is a mirrored one.
      if ((p.mode === 5 && t % 2 === 1) !== mirrored) {
        const swap = i0;
        i0 = i1;
        i1 = swap;
      }
      if (!faceNormal(moved, i0 * 3, i1 * 3, i2 * 3, flat)) continue;
      corner[0] = i0;
      corner[1] = i1;
      corner[2] = i2;
      for (const v of corner) {
        let out = smooth[v] === 1 ? (written[v] as number) : -1;
        if (out < 0) {
          out = vertices;
          vertices += 1;
          const from = smooth[v] === 1 ? turned : flat;
          const n = smooth[v] === 1 ? v * 3 : 0;
          for (let k = 0; k < 3; k += 1) {
            positions[out * 3 + k] = moved[v * 3 + k] as number;
            normals[out * 3 + k] = from[n + k] as number;
          }
          tones[out] = p.tone;
          if (smooth[v] === 1) written[v] = out;
        }
        indices[used] = out;
        used += 1;
      }
    }
  }
  if (used === 0) fail('empty');

  return {
    positions: fit(positions.subarray(0, vertices * 3)),
    normals: new Float32Array(normals.subarray(0, vertices * 3)),
    tones: tones.slice(0, vertices),
    indices: indices.slice(0, used),
  };
}

/** Centred on the bounding box, the farthest vertex at radius 1. */
function fit(positions: Float64Array): Float32Array<ArrayBuffer> {
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 1) {
    const k = i % 3;
    low[k] = Math.min(low[k] as number, positions[i] as number);
    high[k] = Math.max(high[k] as number, positions[i] as number);
  }
  // Halved before they are added, so huge numbers stay finite.
  const centre = low.map((v, k) => v / 2 + (high[k] as number) / 2);
  let radius = 0;
  for (let i = 0; i < positions.length; i += 3) {
    radius = Math.max(
      radius,
      Math.hypot(
        (positions[i] as number) - (centre[0] as number),
        (positions[i + 1] as number) - (centre[1] as number),
        (positions[i + 2] as number) - (centre[2] as number),
      ),
    );
  }
  if (!Number.isFinite(radius)) fail();
  if (!(radius > 0)) fail('empty');
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 1) {
    out[i] = ((positions[i] as number) - (centre[i % 3] as number)) / radius;
  }
  return out;
}

/** A model is complete in itself: no buffer or image may point anywhere, used or not. */
function refuseLinks(json: Json): void {
  for (const key of ['buffers', 'images']) {
    for (const entry of list(get(json, key))) {
      if (get(obj(entry), 'uri') !== undefined) fail('external');
    }
  }
}

/** Reads the triangles of a `.glb` file. Never throws, for any input. */
export function parseGlb(input: Uint8Array | ArrayBuffer): GlbResult {
  try {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    const { json, bin } = readChunks(bytes);
    refuseLinks(json);
    if (list(get(json, 'extensionsRequired')).length > 0) fail('unsupported');
    const primitives = gather(json, new Reader(json, bin));
    if (primitives.length === 0 || !bin) fail('empty');
    return { ok: true, model: build(primitives, bin) };
  } catch (error) {
    return { ok: false, reason: error instanceof Refused ? error.reason : 'broken' };
  }
}

/** Every number finite and from -1.001 to 1.001, taken as vectors of three. */
function shortVectors(values: Float32Array): boolean {
  for (let i = 0; i < values.length; i += 3) {
    const length = Math.hypot(
      values[i] as number,
      values[i + 1] as number,
      values[i + 2] as number,
    );
    if (!(length <= 1.001)) return false;
  }
  return true;
}

/** A stored model, checked again on every read: types, lengths, limits and ranges. */
export function checkModelMesh(value: unknown): ModelMesh | null {
  if (typeof value !== 'object' || value === null) return null;
  const { positions, normals, tones, indices } = value as Record<string, unknown>;
  if (!(positions instanceof Float32Array) || !(normals instanceof Float32Array)) return null;
  if (!(tones instanceof Uint8Array) || !(indices instanceof Uint32Array)) return null;
  const vertices = tones.length;
  if (vertices < 3 || vertices > MODEL_MAX_VERTICES) return null;
  if (positions.length !== vertices * 3 || normals.length !== vertices * 3) return null;
  if (indices.length === 0 || indices.length % 3 !== 0) return null;
  if (indices.length > MODEL_MAX_TRIANGLES * 3) return null;
  if (!shortVectors(positions) || !shortVectors(normals)) return null;
  if (tones.some((t) => t > 2) || indices.some((i) => i >= vertices)) return null;
  return { positions, normals, tones, indices } as ModelMesh;
}
