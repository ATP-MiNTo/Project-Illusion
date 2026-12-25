import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Mesh,
  PerspectiveCamera,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
} from 'three';
import type { IUniform } from 'three';
import { MAX_INSTANCES } from '../reactions.ts';
import { PALETTE_GLSL } from './palette.ts';
import { envelope } from './pulse.ts';
import type { RichOptions, RichScene, SceneDetail, SceneFrame } from './scene.ts';

const PERIOD = 240;
const FOV = 46;
const CAMERA_Y = 8;
/** Downward pitch of the camera, radians. */
const PITCH = 0.27;
/** How far the whole view is moved down, as a share of the height: the well shows under the object. */
const SHIFT = 0.08;
/** Where the object's weight rests, on the ground plane. */
const WELL_Z = -18.5;
/** The distance of the well along the view direction. */
const WELL_DEPTH = Math.cos(PITCH) * -WELL_Z + Math.sin(PITCH) * CAMERA_Y;
const CELL = 0.95;
/** The object radius against the height that the well was shaped for. */
const TUNED_SIZE = 0.3;
/** Vertices across and along. */
const FULL = [160, 150] as const;
const LIGHT = [112, 104] as const;

/** Radians a second of `cycles` whole turns per loop. */
const rate = (cycles: number): string => ((cycles * Math.PI * 2) / PERIOD).toFixed(8);

const VERTEX = /* glsl */ `
uniform float uTime;
uniform float uDepth;
uniform float uLoud;
// The well: x and z on the sheet, its width against the tuned one, and how much of the object.
uniform vec4 uWell;
uniform vec4 uPoint; // x, z on the sheet, strength, unused
uniform vec2 uRings[${MAX_INSTANCES}]; // radius, strength
uniform int uRingCount;
varying vec2 vGrid;
varying vec3 vPos;
varying vec3 vNormal;
varying float vWell;
varying float vRing;

float h;
vec2 slope;

void swell(vec2 p, vec2 k, float speed, float amp) {
  float a = dot(k, p) + uTime * speed;
  h += amp * sin(a);
  slope += amp * cos(a) * k;
}

void dent(vec2 d, float depth, float size) {
  float g = depth * exp(-dot(d, d) / (size * size));
  h -= g;
  slope += g * 2.0 * d / (size * size);
}

void main() {
  // One static grid, packed towards the middle and the foreground.
  float a = position.x * 2.0 - 1.0;
  float v = position.y;
  vec2 p = vec2(55.0 * (0.25 * a + 0.75 * a * a * a), -5.0 - 24.0 * v - 62.0 * v * v * v);
  h = 0.0;
  slope = vec2(0.0);
  float heave = 1.0 + 0.3 * sin(uTime * ${rate(18)}) * sin(uTime * ${rate(7)} + 1.0) + 0.9 * uLoud;
  swell(p, vec2(0.21, 0.13), ${rate(13)}, 0.34 * heave);
  swell(p, vec2(-0.11, 0.27), ${rate(9)}, 0.22 * heave);
  swell(p, vec2(0.37, -0.31), -${rate(16)}, 0.08);

  vec2 d = p - uWell.xy;
  dent(d, uDepth * 0.68, 4.6 * uWell.z);
  dent(d, uDepth * 0.32, 2.0 * uWell.z);
  vec2 toPoint = p - uPoint.xy;
  dent(toPoint, uPoint.z * 0.7, 1.5);

  // Rings that run out from the well after a press.
  float r = length(d);
  float ringLight = 0.0;
  for (int i = 0; i < ${MAX_INSTANCES}; i++) {
    if (i >= uRingCount) break;
    float k = (r - uRings[i].x) / 1.4;
    float g = uRings[i].y * exp(-k * k);
    h += g * (1.0 - 2.0 * k * k) * 0.6;
    slope += g * (4.0 * k * k * k - 6.0 * k) / 1.4 * 0.6 * d / max(r, 1e-3);
    ringLight += g;
  }

  // The lines are drawn towards the well, so they crowd as they fall in.
  vec2 pulled = d * (1.0 + 0.6 * uWell.w * exp(-dot(d, d) / (16.0 * uWell.z * uWell.z)));
  pulled += toPoint * 0.25 * uPoint.z * exp(-dot(toPoint, toPoint) / 3.0);
  vGrid = (pulled + uWell.xy) / ${CELL.toFixed(2)} + vec2(0.5, 0.0);
  vPos = vec3(p.x, h, p.y);
  vNormal = vec3(-slope.x, 1.0, -slope.y);
  vWell = dot(d, d) / (uWell.z * uWell.z);
  vRing = ringLight;
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
}
`;

/** The sky's colour by height on screen, shared with the fog so the far edge melts into it. */
const SKY = /* glsl */ `
uniform float uHorizon;
uniform vec2 uRes;
vec3 sky(float y) {
  float k = y - uHorizon;
  return uDeep * (0.03 + 0.3 * exp(-abs(k) * 9.0)) + uMid * 0.09 * exp(-k * k * 260.0);
}
`;

const FRAGMENT = /* glsl */ `
precision highp float;
${PALETTE_GLSL}
${SKY}
uniform float uTime;
uniform float uPx;
uniform vec4 uWell;
// Where the object is: centre (0 to 1), radius against the shorter side, and how much of it.
uniform vec4 uObject;
varying vec2 vGrid;
varying vec3 vPos;
varying vec3 vNormal;
varying float vWell;
varying float vRing;

// Coverage of the grid lines, a set number of pixels wide; they thin out before they can shimmer.
vec2 lines(vec2 g, vec2 fw, float width) {
  vec2 d = abs(fract(g + 0.5) - 0.5) / fw;
  vec2 l = 1.0 - smoothstep(vec2(width - 0.6), vec2(width + 0.8), d);
  return l * (1.0 - smoothstep(vec2(0.16), vec2(0.45), fw));
}

// A spark that falls along one line into the well, faster the nearer it gets.
float packet(float line, float away) {
  float seed = fract(sin(line * 91.345) * 47453.1);
  if (seed > 0.45) return 0.0;
  float a = away - 4.0 * tanh(away / 5.0);
  float phase = fract((a + uTime * ${((23 * 9) / PERIOD).toFixed(6)}) / 9.0 + seed * 7.0);
  float k = phase - 0.3;
  return exp(-k * k * (k < 0.0 ? 900.0 : 160.0));
}

void main() {
  vec3 n = normalize(vNormal);
  vec3 toEye = cameraPosition - vPos;
  float dist = length(toEye);
  vec3 view = toEye / max(dist, 1e-4);
  vec3 light = normalize(vec3(-0.55, 0.6, -0.35));
  float diffuse = max(dot(n, light), 0.0);
  float gloss = max(dot(n, normalize(light + view)), 0.0);
  gloss *= gloss;
  gloss *= gloss * gloss;
  // At thin far triangles, multisampling can carry a varying past its range: keep it in.
  float well = max(vWell, 0.0);
  float pool = exp(-well * 0.085) * uWell.w;

  // Near black cells with a satin sheen that follows the folds.
  vec3 col = uDeep * (0.02 + 0.2 * diffuse * diffuse) + uMid * gloss * 0.11;
  col += uMain * pool * (0.04 + 0.1 * diffuse);

  vec2 fw = max(fwidth(vGrid), vec2(1e-4));
  vec2 minor = lines(vGrid, fw, 0.6 * uPx);
  vec2 major = lines(vGrid * 0.25, fw * 0.25, 1.15 * uPx);
  float thin = max(minor.x, minor.y);
  float thick = max(major.x, major.y);
  float lit = 0.45 + 0.75 * diffuse;
  vec3 lineColour = mix(uMain * 0.34, uBright * 0.85, pool);
  col = mix(col, lineColour * lit, thin * 0.85);
  col = mix(col, mix(uMain * 0.85, uBright * 1.1, pool) * lit, thick);

  float spark = max(minor.x, major.x) * packet(floor(vGrid.x + 0.5), abs(vPos.z - uWell.y))
    + max(minor.y, major.y) * packet(floor(vGrid.y + 0.5) + 137.0, abs(vPos.x - uWell.x));
  col += mix(uBright, uHot, 0.5) * spark * (1.5 - smoothstep(14.0, 40.0, dist));

  // The object's light lying in the well, and on the crest of a ripple.
  col += uBright * exp(-well * 0.16) * 0.085 * uWell.w;
  col += uBright * clamp(vRing, -1.0, 1.0) * (0.05 + 0.6 * max(thin, thick));

  vec2 screen = gl_FragCoord.xy / uRes;
  // Wholly the sky's own colour before the sheet ends, so no edge shows at the horizon.
  float fog = max(1.0 - exp(-sq(max(dist - 17.0, 0.0) / 25.0)), smoothstep(42.0, 74.0, dist));
  col = mix(col, sky(screen.y), fog);
  // Calmer behind the object, so it stands clear.
  vec2 centre = (gl_FragCoord.xy - uRes * uObject.xy) / min(uRes.x, uRes.y)
    * (0.3 / max(uObject.z, 0.05));
  col *= 1.0 - 0.45 * uObject.w * exp(-dot(centre, centre) * 14.0);
  gl_FragColor = vec4(clamp(col, 0.0, 2.0), 1.0);
}
`;

const SKY_VERTEX = /* glsl */ `
void main() {
  gl_Position = vec4(position.xy, 0.99999, 1.0);
}
`;

const SKY_FRAGMENT = /* glsl */ `
precision highp float;
${PALETTE_GLSL}
${SKY}
void main() {
  gl_FragColor = vec4(sky(gl_FragCoord.y / uRes.y), 1.0);
}
`;

function grid([across, along]: readonly [number, number]): BufferGeometry {
  const position = new Float32Array(across * along * 3);
  for (let j = 0; j < along; j += 1) {
    for (let i = 0; i < across; i += 1) {
      const at = (j * across + i) * 3;
      position[at] = i / (across - 1);
      position[at + 1] = j / (along - 1);
    }
  }
  const index = new Uint32Array((across - 1) * (along - 1) * 6);
  let n = 0;
  // Near rows first, so the depth test can skip what the folds hide.
  for (let j = 0; j + 1 < along; j += 1) {
    for (let i = 0; i + 1 < across; i += 1) {
      const a = j * across + i;
      index.set([a, a + 1, a + across, a + 1, a + across + 1, a + across], n);
      n += 6;
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(position, 3));
  g.setIndex(new BufferAttribute(index, 1));
  return g;
}

/** A glowing fabric grid that the object weighs down. */
class SheetScene implements RichScene {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(FOV, 1, 0.5, 200);
  private readonly uniforms = {
    uTime: { value: 0 },
    uDepth: { value: 3 },
    uLoud: { value: 0 },
    uWell: { value: new Vector4(0, WELL_Z, 1, 1) },
    uObject: { value: new Vector4(0.5, 0.5, 0.3, 1) },
    uPoint: { value: new Vector4(0, WELL_Z, 0, 0) },
    uRings: { value: Array.from({ length: MAX_INSTANCES }, () => new Vector2()) },
    uRingCount: { value: 0 },
    uHorizon: { value: 0.8 },
    uRes: { value: new Vector2(1, 1) },
    uPx: { value: 1 },
  };
  private readonly materials: readonly ShaderMaterial[];
  private readonly quad = new BufferGeometry();
  private readonly mesh: Mesh;
  private light: boolean;
  private readonly ray = new Vector3();

  constructor(palette: Readonly<Record<string, IUniform<Vector3>>>, detail: SceneDetail) {
    const uniforms = { ...palette, ...this.uniforms };
    const material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms,
      side: DoubleSide,
    });
    const sky = new ShaderMaterial({
      vertexShader: SKY_VERTEX,
      fragmentShader: SKY_FRAGMENT,
      uniforms,
      depthWrite: false,
    });
    this.materials = [material, sky];
    this.quad.setAttribute(
      'position',
      new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
    );
    this.light = detail !== 'full';
    this.mesh = new Mesh(grid(this.light ? LIGHT : FULL), material);
    // The sky goes last, so it only shades what the sheet left open.
    const skyMesh = new Mesh(this.quad, sky);
    skyMesh.renderOrder = 1;
    for (const o of [this.mesh, skyMesh]) o.frustumCulled = false;
    this.scene.add(this.mesh, skyMesh);
    this.camera.position.set(0, CAMERA_Y, 0);
    this.camera.rotation.set(-PITCH, 0, 0);
  }

  setDetail(detail: SceneDetail): void {
    const light = detail !== 'full';
    if (light === this.light) return;
    this.light = light;
    this.mesh.geometry.dispose();
    this.mesh.geometry = grid(light ? LIGHT : FULL);
  }

  resize(width: number, height: number): void {
    const camera = this.camera;
    camera.aspect = width / height;
    camera.setViewOffset(width, height, 0, -SHIFT * height, width, height);
    this.uniforms.uRes.value.set(width, height);
    this.uniforms.uPx.value = Math.max(0.8, Math.min(width, height) / 800);
    this.uniforms.uHorizon.value =
      0.5 + (0.5 * Math.tan(PITCH)) / Math.tan((FOV * Math.PI) / 360) - SHIFT;
  }

  update(f: Readonly<SceneFrame>): void {
    const u = this.uniforms;
    const bob = Math.sin((f.time * 21 * Math.PI * 2) / PERIOD);
    u.uTime.value = f.time;
    u.uLoud.value = f.sound;
    // Heavier as the object grows, and flat when it is hidden.
    const size = Math.min(1.6, Math.max(0.4, f.tall / TUNED_SIZE));
    u.uDepth.value = (3.1 - bob * 0.22) * size * f.strength;
    // Under the object: the screen's left to right mapped onto the sheet at the well's distance.
    const reach = WELL_DEPTH * Math.tan((FOV * Math.PI) / 360) * this.camera.aspect;
    u.uWell.value.set((f.u * 2 - 1) * reach, WELL_Z, Math.sqrt(size), f.strength);
    u.uObject.value.set(f.u, f.v, f.size, f.strength);
    u.uRingCount.value = f.count;
    for (let i = 0; i < f.count; i += 1) {
      const age = f.ages[i] ?? 0;
      u.uRings.value[i]?.set(age * 6.5, envelope(age, 0.4, 3.4));
    }

    const ox = f.px * f.presence;
    const oy = f.py * f.presence;
    const c = this.camera;
    c.position.set(ox * 0.5, CAMERA_Y + oy * 0.25, 0);
    c.updateMatrixWorld();

    // Where the pointer's ray meets the sheet at rest.
    const ray = this.ray.set(f.px, f.py, 0.5).unproject(c).sub(c.position).normalize();
    const near = Math.min(1, Math.max(0, (-ray.y - 0.03) / 0.08));
    const along = c.position.y / Math.max(-ray.y, 0.08);
    u.uPoint.value.set(c.position.x + ray.x * along, ray.z * along, f.presence * near, 0);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.quad.dispose();
    for (const m of this.materials) m.dispose();
  }
}

export const SHEET_SCENE: RichOptions = {
  period: PERIOD,
  still: 4,
  bloom: 0.7,
  exposure: 1,
  depth: true,
  life: 3.8,
  sound: 'shader',
  create: (palette, detail) => new SheetScene(palette, detail),
};
