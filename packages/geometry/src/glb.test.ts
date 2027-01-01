import { describe, expect, it } from 'vitest';
import {
  GLB_MAX_BYTES,
  GLB_MAX_JSON_BYTES,
  MODEL_MAX_TRIANGLES,
  checkModelMesh,
  parseGlb,
  MODELS_MAX,
  MODELS_MAX_TRIANGLES,
  modelsFull,
} from './glb.ts';
import type { GlbFailure, ModelMesh } from './glb.ts';

type Json = Record<string, unknown>;

const pad = (bytes: Uint8Array, fill: number): Uint8Array => {
  const out = new Uint8Array(Math.ceil(bytes.length / 4) * 4).fill(fill);
  out.set(bytes);
  return out;
};

/** A GLB of the given chunks, each `[type, data]`. */
function container(chunks: readonly (readonly [number, Uint8Array])[]): Uint8Array {
  const total = 12 + chunks.reduce((n, [, d]) => n + 8 + d.length, 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  let offset = 12;
  for (const [type, data] of chunks) {
    view.setUint32(offset, data.length, true);
    view.setUint32(offset + 4, type, true);
    out.set(data, offset + 8);
    offset += 8 + data.length;
  }
  return out;
}

const text = (s: string): Uint8Array => pad(new TextEncoder().encode(s), 0x20);
const JSON_TYPE = 0x4e4f534a;
const BIN_TYPE = 0x004e4942;

function glb(json: unknown, bin?: Uint8Array): Uint8Array {
  const raw = typeof json === 'string' ? json : JSON.stringify(json);
  const chunks: [number, Uint8Array][] = [[JSON_TYPE, text(raw)]];
  if (bin) chunks.push([BIN_TYPE, pad(bin, 0)]);
  return container(chunks);
}

// A cube from -1 to 1: 8 corners, 12 triangles wound counter-clockwise seen from outside.
const CORNERS = [
  -1, -1, -1, 1, -1, -1, 1, 1, -1, -1, 1, -1, -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1,
];
const FACES = [
  0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6,
  1, 6, 5,
];

interface Options {
  positions?: number[];
  indices?: number[] | null;
  normals?: number[];
  /** Merged over the primitive. */
  primitive?: Json;
  /** Merged over the top level of the JSON. */
  extra?: Json;
}

function model(o: Options = {}): { json: Json; bin: Uint8Array } {
  const positions = new Float32Array(o.positions ?? CORNERS);
  const indices = o.indices === null ? null : new Uint16Array(o.indices ?? FACES);
  const normals = o.normals ? new Float32Array(o.normals) : null;
  const parts = [positions, normals, indices].filter((p) => p !== null);
  const bin: number[] = [];
  const views: Json[] = [];
  const accessors: Json[] = [];
  for (const part of parts) {
    const bytes = new Uint8Array(part.buffer);
    views.push({ buffer: 0, byteOffset: bin.length, byteLength: bytes.length });
    for (const byte of bytes) bin.push(byte);
    while (bin.length % 4 !== 0) bin.push(0);
    const isIndex = part instanceof Uint16Array;
    accessors.push({
      bufferView: views.length - 1,
      componentType: isIndex ? 5123 : 5126,
      type: isIndex ? 'SCALAR' : 'VEC3',
      count: isIndex ? part.length : part.length / 3,
    });
  }
  const primitive: Json = {
    attributes: normals ? { POSITION: 0, NORMAL: 1 } : { POSITION: 0 },
    ...(indices ? { indices: accessors.length - 1 } : {}),
    ...o.primitive,
  };
  return {
    json: {
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [primitive] }],
      accessors,
      bufferViews: views,
      buffers: [{ byteLength: bin.length }],
      ...o.extra,
    },
    bin: new Uint8Array(bin),
  };
}

const build = (o: Options = {}): Uint8Array => {
  const m = model(o);
  return glb(m.json, m.bin);
};

function good(bytes: Uint8Array): ModelMesh {
  const result = parseGlb(bytes);
  if (!result.ok) throw new Error(result.reason);
  expect(checkModelMesh(result.model)).not.toBeNull();
  return result.model;
}

function bad(bytes: Uint8Array, reason: GlbFailure): void {
  expect(parseGlb(bytes)).toEqual({ ok: false, reason });
}

/** Every triangle's winding and stored normals point away from the centre. */
function outward(mesh: ModelMesh): void {
  const p = (i: number): [number, number, number] => [
    mesh.positions[i * 3] as number,
    mesh.positions[i * 3 + 1] as number,
    mesh.positions[i * 3 + 2] as number,
  ];
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => p(mesh.indices[t + k] as number)) as [
      [number, number, number],
      [number, number, number],
      [number, number, number],
    ];
    const u = b.map((v, k) => v - (a[k] as number));
    const v = c.map((x, k) => x - (a[k] as number));
    const n = [
      (u[1] as number) * (v[2] as number) - (u[2] as number) * (v[1] as number),
      (u[2] as number) * (v[0] as number) - (u[0] as number) * (v[2] as number),
      (u[0] as number) * (v[1] as number) - (u[1] as number) * (v[0] as number),
    ];
    const out = n.reduce((s, x, k) => s + x * ((a[k] as number) + (b[k] as number)), 0);
    expect(out).toBeGreaterThan(0);
    const stored = mesh.indices[t] as number;
    const dot = n.reduce((s, x, k) => s + x * (mesh.normals[stored * 3 + k] as number), 0);
    expect(dot).toBeGreaterThan(0);
  }
}

describe('parseGlb: good files', () => {
  it('reads an indexed cube, centred, its farthest vertex at radius 1', () => {
    const mesh = good(build({ positions: CORNERS.map((v) => v * 5 + 40) }));
    expect(mesh.indices.length).toBe(36);
    for (const v of mesh.positions) expect(Math.abs(v)).toBeCloseTo(1 / Math.sqrt(3), 5);
    outward(mesh);
  });

  it('reads the same cube without indices, and from an ArrayBuffer', () => {
    const soup = FACES.flatMap((i) => CORNERS.slice(i * 3, i * 3 + 3));
    const bytes = build({ positions: soup, indices: null });
    const mesh = good(bytes);
    expect(mesh.indices.length).toBe(36);
    outward(mesh);
    const buffer = new Uint8Array(bytes).buffer;
    expect(parseGlb(buffer).ok).toBe(true);
  });

  it('shares a vertex that has a normal', () => {
    const mesh = good(build({ normals: CORNERS.map((v) => v / Math.sqrt(3)) }));
    expect(mesh.tones.length).toBe(8);
    outward(mesh);
  });

  it('uses the face normal where a normal is zero', () => {
    const mesh = good(build({ normals: CORNERS.map(() => 0) }));
    expect(mesh.tones.length).toBe(36);
    outward(mesh);
  });

  it('turns a strip and a fan into triangles', () => {
    const square = [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0];
    const strip = good(build({ positions: square, indices: [0, 1, 2, 3], primitive: { mode: 5 } }));
    const fan = good(build({ positions: square, indices: [0, 1, 3, 2], primitive: { mode: 6 } }));
    for (const mesh of [strip, fan]) {
      expect(mesh.indices.length).toBe(6);
      for (let i = 2; i < mesh.normals.length; i += 3) expect(mesh.normals[i]).toBeCloseTo(1);
    }
  });

  it('applies nested transforms and keeps the faces outward when mirrored', () => {
    const matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 0, 0, 1];
    const mesh = good(
      build({
        normals: CORNERS.map((v) => v / Math.sqrt(3)),
        extra: {
          nodes: [
            { children: [1], matrix },
            { children: [2], rotation: [0, 0.7071068, 0, 0.7071068], translation: [0, 2, 0] },
            { mesh: 0, scale: [-2, 1, 1] },
          ],
        },
      }),
    );
    outward(mesh);
    // Scaled by 2 along x, then turned a quarter about y: the long side runs along z.
    const span = (k: number): number =>
      Math.max(...mesh.positions.filter((_, i) => i % 3 === k).map(Math.abs));
    expect(span(2)).toBeCloseTo(span(0) * 2, 5);
  });

  it('walks the roots when there is no scene, and skips points, lines and flat triangles', () => {
    const { json, bin } = model({
      positions: [...CORNERS, 0, 0, 0],
      indices: [...FACES, 8, 8, 8, 0, 1, 1],
    });
    delete json.scenes;
    delete json.scene;
    const prim = (json.meshes as { primitives: Json[] }[])[0]?.primitives;
    prim?.push({ mode: 1, attributes: { POSITION: 99 } }, { attributes: {} });
    expect(good(glb(json, bin)).indices.length).toBe(36);
  });

  it('gives each material its tone', () => {
    const tone = (material: Json): number =>
      good(build({ primitive: { material: 0 }, extra: { materials: [material] } }))
        .tones[0] as number;
    expect(tone({})).toBe(0);
    expect(tone({ emissiveFactor: [0, 0.2, 0] })).toBe(2);
    expect(tone({ pbrMetallicRoughness: { baseColorFactor: [0.05, 0.05, 0.05, 1] } })).toBe(1);
    expect(tone({ pbrMetallicRoughness: {} })).toBe(0);
    expect(
      tone({
        pbrMetallicRoughness: { baseColorFactor: [0, 0, 0, 1], baseColorTexture: { index: 9 } },
      }),
    ).toBe(0);
    expect(good(build()).tones[0]).toBe(0);
  });

  it('never decodes an image held inside the file', () => {
    const extra = { images: [{ bufferView: 99, mimeType: 'image/png' }], extensionsUsed: ['X'] };
    expect(good(build({ extra })).indices.length).toBe(36);
  });
});

describe('parseGlb: hostile files', () => {
  it('refuses other files renamed to .glb', () => {
    for (const s of ['', 'hello', '<!doctype html><script>alert(1)</script>', 'o cube\nv 1 1 1']) {
      bad(new TextEncoder().encode(s), 'not-glb');
    }
    bad(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13]), 'not-glb');
  });

  it('refuses a file cut at any byte, and a wrong length', () => {
    const whole = build();
    for (const n of whole.keys()) expect(parseGlb(whole.subarray(0, n)).ok).toBe(false);
    const longer = new Uint8Array(whole.length + 4);
    longer.set(whole);
    bad(longer, 'broken');
  });

  it('refuses any chunk that does not belong', () => {
    const { json, bin } = model();
    const head: [number, Uint8Array] = [JSON_TYPE, text(JSON.stringify(json))];
    const data: [number, Uint8Array] = [BIN_TYPE, pad(bin, 0)];
    const other: [number, Uint8Array] = [0x58585858, new Uint8Array(8)];
    for (const chunks of [
      [head, data, other],
      [head, other],
      [head, data, data],
      [head, head],
      [other, data],
      [data],
    ]) {
      bad(container(chunks), 'hidden-data');
    }
  });

  it('refuses a wrong version, chunk order, chunk length or JSON', () => {
    const version = build();
    new DataView(version.buffer).setUint32(4, 1, true);
    bad(version, 'unsupported');
    bad(container([]), 'broken');
    const length = build();
    new DataView(length.buffer).setUint32(12, 0xffff_fffc, true);
    bad(length, 'broken');
    const odd = build();
    new DataView(odd.buffer).setUint32(12, 7, true);
    bad(odd, 'broken');
    for (const json of ['{', '[]', 'null', '1']) bad(glb(json), 'broken');
    bad(container([[JSON_TYPE, new Uint8Array([0xff, 0xfe, 0x7b, 0x7d])]]), 'broken');
    bad(glb(`{"nodes":${'['.repeat(100_000)}`), 'broken');
    bad(glb(`{"a":${'['.repeat(100_000)}${']'.repeat(100_000)}}`), 'empty');
  });

  it('refuses a file or a JSON chunk over its limit', () => {
    bad(new Uint8Array(GLB_MAX_BYTES + 1), 'too-large');
    bad(glb(`{${' '.repeat(GLB_MAX_JSON_BYTES)}}`), 'too-complex');
  });

  it('refuses references outside what is there', () => {
    const broken = (patch: (json: Json) => void, reason: GlbFailure = 'broken'): void => {
      const { json, bin } = model();
      patch(json);
      bad(glb(json, bin), reason);
    };
    const first = (json: Json, key: string): Json => (json[key] as Json[])[0] as Json;
    for (const value of [-1, 99, 1.5, '0', null, 2 ** 53]) {
      broken((j) => (first(j, 'nodes').mesh = value));
      broken((j) => (first(j, 'accessors').bufferView = value));
      broken((j) => (first(j, 'bufferViews').buffer = value));
    }
    for (const value of [-4, 1e300, 2 ** 31, 2, '8']) {
      broken((j) => (first(j, 'accessors').count = value));
      broken((j) => (first(j, 'bufferViews').byteLength = value));
    }
    for (const value of [-4, 2, 4096, 2 ** 53 - 1]) {
      broken((j) => (first(j, 'accessors').byteOffset = value));
      broken((j) => (first(j, 'bufferViews').byteOffset = value));
    }
    for (const value of [0, 4, 11, 256, -12]) {
      broken((j) => (first(j, 'bufferViews').byteStride = value));
    }
    broken((j) => (first(j, 'accessors').count = 0));
    broken((j) => (first(j, 'buffers').byteLength = 1_000_000));
    broken((j) => (j.scene = 3));
    broken((j) => (j.scenes = [{ nodes: [7] }]));
    broken((j) => (j.nodes = {}));
    broken((j) => (first(j, 'nodes').translation = [0, 'a', 0]));
    broken((j) => (first(j, 'nodes').rotation = [0, 0, 0, 0]));
    broken((j) => (first(j, 'nodes').scale = [1, 1]));
    broken((j) => (first(j, 'nodes').matrix = new Array<number>(16).fill(1)));
    broken((j) => (first(j, 'accessors').componentType = 5123), 'unsupported');
    broken((j) => (((j.accessors as Json[])[1] as Json).componentType = 5126));
    broken((j) => (((j.accessors as Json[])[1] as Json).type = 'VEC3'));
    bad(build({ indices: [0, 1, 8] }), 'broken');
    bad(build({ indices: [0, 1] }), 'broken');
    bad(build({ primitive: { mode: 7 } }), 'broken');
    bad(build({ primitive: { material: 0 } }), 'broken');
    bad(build({ normals: [0, 0, 1] }), 'broken');
    const noBin = model();
    bad(glb(noBin.json), 'broken');
  });

  it('refuses NaN, Infinity and transforms that overflow', () => {
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      bad(build({ positions: [value, ...CORNERS.slice(1)] }), 'broken');
      bad(build({ normals: [value, ...CORNERS.slice(1)] }), 'broken');
    }
    const nodes = [
      { scale: [1e300, 1e300, 1e300], children: [1] },
      { mesh: 0, scale: [1e300, 1, 1] },
    ];
    bad(build({ extra: { nodes } }), 'broken');
  });

  it('refuses a node cycle, deep nesting and a bomb of instances', () => {
    bad(build({ extra: { nodes: [{ children: [0] }] } }), 'broken');
    bad(build({ extra: { nodes: [{ children: [1] }, { children: [0] }] } }), 'broken');
    const chain = Array.from({ length: 80 }, (_, i) => (i < 79 ? { children: [i + 1] } : {}));
    bad(build({ extra: { nodes: chain } }), 'too-complex');
    // Each node uses the next twice: a handful of nodes, millions of visits.
    const fan = Array.from({ length: 30 }, (_, i) =>
      i < 29 ? { children: [i + 1, i + 1] } : { mesh: 0 },
    );
    bad(build({ extra: { nodes: fan } }), 'too-complex');
    const wide = [{ children: new Array<number>(20_000).fill(1) }, { mesh: 0 }];
    bad(build({ extra: { nodes: wide } }), 'too-complex');
    // 8,000 uses of one cube are 96,000 triangles; of a 30 triangle strip, too many.
    const uses = [{ children: new Array<number>(8000).fill(1) }, { mesh: 0 }];
    const strip = Array.from({ length: 32 }, (_, i) => [i, i % 2, 0]).flat();
    bad(
      build({ positions: strip, indices: null, primitive: { mode: 5 }, extra: { nodes: uses } }),
      'too-detailed',
    );
    const many = { primitives: new Array<Json>(3).fill({ mode: 0 }) };
    bad(build({ extra: { nodes: uses, meshes: [many] } }), 'too-complex');
  });

  it('refuses more triangles than the limit', () => {
    const indices = new Array<number>((MODEL_MAX_TRIANGLES + 1) * 3).fill(0);
    bad(build({ indices }), 'too-detailed');
  });

  it('refuses outside files, required extensions and sparse data', () => {
    for (const uri of ['model.bin', 'https://example.invalid/x', 'data:,AAAA', '']) {
      const { json, bin } = model();
      json.buffers = [{ byteLength: bin.length, uri }];
      bad(glb(json, bin), 'external');
      bad(glb(json), 'external');
    }
    for (const key of ['buffers', 'images']) {
      const linked = model();
      const own = { byteLength: linked.bin.length };
      linked.json[key] = [own, { byteLength: 4, uri: 'https://example.invalid/unused' }];
      bad(glb(linked.json, linked.bin), 'external');
    }
    const second = model();
    second.json.buffers = [{ byteLength: 4 }, { byteLength: 4 }];
    ((second.json.bufferViews as Json[])[0] as Json).buffer = 1;
    bad(glb(second.json, second.bin), 'broken');
    bad(build({ extra: { extensionsRequired: ['KHR_draco_mesh_compression'] } }), 'unsupported');
    const sparse = model();
    ((sparse.json.accessors as Json[])[0] as Json).sparse = { count: 1 };
    bad(glb(sparse.json, sparse.bin), 'unsupported');
  });

  it('refuses a file with no shape', () => {
    bad(glb({ asset: { version: '2.0' } }), 'empty');
    bad(build({ extra: { nodes: [{}] } }), 'empty');
    bad(build({ primitive: { mode: 0 } }), 'empty');
    bad(build({ positions: new Array<number>(24).fill(1) }), 'empty');
    bad(build({ positions: [0, 0, 0, 1, 1, 1, 2, 2, 2], indices: [0, 1, 2] }), 'empty');
  });

  it('never takes a prototype from the file', () => {
    const { json, bin } = model();
    const raw = JSON.stringify(json).replace(
      '{"asset"',
      '{"__proto__":{"polluted":1,"extensionsRequired":["x"]},"constructor":{"prototype":{"polluted":1}},"asset"',
    );
    good(glb(raw, bin));
    expect(({} as Json).polluted).toBeUndefined();
    bad(glb('{"__proto__":{"meshes":[]},"nodes":[{"__proto__":{"mesh":0}}]}'), 'empty');
  });

  it('never throws on random damage, and what it accepts is sound', () => {
    const whole = build({ normals: CORNERS.map((v) => v / 2) });
    // A fixed seed, so a failure repeats.
    let seed = 12345;
    const next = (n: number): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return (seed >>> 8) % n;
    };
    for (let round = 0; round < 4000; round += 1) {
      const copy = whole.slice();
      for (let flips = 1 + next(6); flips > 0; flips -= 1) copy[next(copy.length)] = next(256);
      const result = parseGlb(copy);
      if (result.ok) expect(checkModelMesh(result.model)).not.toBeNull();
    }
    expect(parseGlb(null as unknown as ArrayBuffer).ok).toBe(false);
  });
});

describe('checkModelMesh', () => {
  const sound = (): ModelMesh => good(build());

  it('returns the mesh it was given', () => {
    const mesh = sound();
    expect(checkModelMesh(mesh)).toEqual(mesh);
  });

  it('refuses anything else', () => {
    const mesh = sound();
    const cases: unknown[] = [
      null,
      7,
      {},
      { ...mesh, positions: [...mesh.positions] },
      { ...mesh, normals: mesh.normals.subarray(3) },
      { ...mesh, tones: new Float32Array(mesh.tones) },
      { ...mesh, tones: new Uint8Array(2) },
      { ...mesh, indices: new Uint32Array(0) },
      { ...mesh, indices: mesh.indices.subarray(1) },
      { ...mesh, indices: mesh.indices.map(() => mesh.tones.length) },
      { ...mesh, indices: new Uint32Array((MODEL_MAX_TRIANGLES + 1) * 3) },
      { ...mesh, positions: mesh.positions.map(() => 1) },
      { ...mesh, positions: mesh.positions.map(() => Number.NaN) },
      { ...mesh, normals: mesh.normals.map(() => Number.POSITIVE_INFINITY) },
      { ...mesh, tones: mesh.tones.map(() => 3) },
    ];
    for (const value of cases) expect(checkModelMesh(value)).toBeNull();
  });
});

describe('room for another model', () => {
  it('stops at the count and at the triangles of all together', () => {
    expect(modelsFull([], MODELS_MAX_TRIANGLES)).toBeNull();
    expect(modelsFull(Array<number>(MODELS_MAX - 1).fill(1), 1)).toBeNull();
    expect(modelsFull(Array<number>(MODELS_MAX).fill(1), 1)).toBe('count');
    expect(modelsFull([200_000, 200_000], 200_000)).toBeNull();
    expect(modelsFull([200_000, 200_000], 200_001)).toBe('total');
  });
});
