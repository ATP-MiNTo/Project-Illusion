/**
 * The black hole, the Enchant version of the Fraser spiral: the spiral that never gets closer to its
 * centre becomes a ring of light round a centre that nothing leaves. It is one full screen quad and
 * a set of points with no 3D scene, so that the thin streaks stay sharp. The key presses and beats
 * bend the space, the cursor leaves ripples behind on the water, and the object is mirrored on it.
 */
import {
  BufferAttribute,
  BufferGeometry,
  Mesh,
  OrthographicCamera,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector4,
} from 'three';
import type { DataTexture, IUniform, Vector3 } from 'three';
import type { ReflectionField } from '../../viewport/reflection.ts';
import type { BackgroundEnv } from '../types.ts';
import { BLACK_HOLE_SOUND_RING } from '../shaders.ts';
import { Drops } from './black-hole-drops.ts';
import { GAS_FRAGMENT, noiseTexture } from './black-hole-gas.ts';
import {
  HEAD_GLSL,
  LENS_GLSL,
  PERIOD,
  RADIUS,
  SHAPE_GLSL,
  SPACE_MOST,
  VEIL_GLSL,
  WAKE_LIFE,
  WAKE_MOST,
  WATERLINE,
  WAVES_GLSL,
} from './black-hole-glsl.ts';
import { ScenePalette } from './palette.ts';
import type { RichOptions, RichScene, SceneDetail, SceneFrame } from './scene.ts';

/** "Space ripple": one leaves by itself this often, a whole number of them a loop. */
const SPACE_EVERY = 20;
/** Seconds a space ripple lasts, how far it travels a second, and starts at least this far apart. */
const SPACE_LIFE = 3;
const SPACE_SPEED = 0.28;
const SPACE_GAP = 1;

/** The cursor's wake, in screen units and seconds: a ripple is dropped this far along the water... */
const WAKE_STEP = 0.028;
/** ...and no sooner than this after the last, so the oldest has died before its place is taken. */
const WAKE_GAP = 0.1;
/** A longer move than this in one frame is a jump, which leaves no trail. */
const WAKE_LEAP = 0.35;

/** Strength of the glow pass at High. */
const BLOOM = 0.35;

type Grade = 'high' | 'max' | 'ultra';

const VERTEX = /* glsl */ `
void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
${HEAD_GLSL}
${LENS_GLSL}
${WAVES_GLSL}
${SHAPE_GLSL}
${VEIL_GLSL}
// Streaks: 0 smooth to 1 crisp.
#define CRISP 0.6
// One ring of streaks to the next, as a step of log radius.
#define RING_STEP 0.023

// The Fraser spiral as light: thin concentric rings of separate tilted dashes. Each ring turns a
// whole number of turns a loop, the inner ones faster.
float streaks(float k, float turn, float aa) {
  float width = mix(0.62, 0.3, CRISP);
  float wide = max(width, aa * 0.9);
  float sum = 0.0;
  for (int i = -1; i <= 1; i++) {
    float id = floor(k) + float(i);
    float seed = hash(vec2(id, 7.0));
    float count = 3.0 + floor(seed * 6.0);
    float turns = 2.0 + floor(7.0 * exp(-max(id, 0.0) * 0.07) + seed);
    // A whole number of dashes round the ring, so there is no seam where the angle wraps.
    float s = (turn - turns * uTime / ${PERIOD.toFixed(1)}) * count + seed * 13.0;
    float u = fract(s) - 0.5;
    float h = hash(vec2(mod(floor(s), count), id));
    float len = 0.2 + 0.27 * h;
    float along = 1.0 - smoothstep(len * mix(0.05, 0.55, CRISP), len, abs(u));
    // The Fraser tilt: the dash climbs across its own circle.
    float across = (k - id - 0.5 - 1.15 * u) / wide;
    sum += exp(-across * across) * along * (0.08 + 1.7 * h * h * h);
  }
  return sum * width / wide;
}

// Long thin curved strands that peel off the outside: shallow log spirals, brightened in patches.
float strands(float lr, float turn, float px, float r, float arms, float step, float turns, float salt) {
  float v = lr / step - (turn - turns * uTime / ${PERIOD.toFixed(1)}) * arms;
  float arm = mod(floor(v), arms);
  float h = hash(vec2(arm, salt));
  float thin = 0.0032 / step;
  float wide = max(thin, px / (r * step));
  float across = (fract(v) - 0.5 - (h - 0.5) * 0.4) / wide;
  float patch1 = noise(vec2(lr * 9.0 - h * 40.0, arm * 3.7 + salt));
  patch1 = smoothstep(0.48, 0.92, patch1);
  return exp(-across * across) * patch1 * (0.3 + h) * min(1.0, 1.5 * thin / wide);
}

// The light of the ring at q, in screen units from the hole's centre. px is one pixel in them.
float ringLight(vec2 q, float px) {
  float r = max(length(q), 1e-4);
  float x = r - RADIUS;
  if (x < -0.05) return 0.0;
  float turn = atan(q.y, q.x) / TAU;
  float lr = log(r / RADIUS);
  // Soft but steep at the dark radius, blown out just outside, then falling away.
  float rise = smoothstep(-0.012, 0.024, x);
  float out1 = max(x - 0.016, 0.0);
  float core = exp(-sq(out1 / 0.026));
  float near = exp(-out1 / 0.06);
  float far = exp(-out1 / 0.17);
  float s = streaks(lr / RING_STEP, turn, px / (r * RING_STEP));
  float light = core * (1.7 + 1.6 * s) + near * (0.1 + 1.35 * s) + far * (0.008 + 0.085 * s);
  // Slow uneven brightness round the ring, turning once or twice a loop.
  vec2 dir = q / r;
  float a1 = phase(2.0);
  vec2 spun = vec2(dir.x * cos(a1) + dir.y * sin(a1), dir.y * cos(a1) - dir.x * sin(a1));
  light *= 0.72 + 0.56 * noise(spun * 2.3 + 11.0);
  light *= rise;
  // A thin halo just inside the edge, so the inner rim is soft.
  light += 0.07 * exp(-sq((x + 0.006) / 0.014));
  float peel = smoothstep(0.02, 0.085, x) * exp(-max(x, 0.0) / 0.21);
  if (peel > 0.004) {
    light += peel * (strands(lr, turn, px, r, 13.0, 0.13, 3.0, 3.0) * 3.0
      + strands(lr, turn, px, r, 23.0, 0.05, 4.0, 19.0) * 1.4);
  }
  return light * (1.0 + ${BLACK_HOLE_SOUND_RING.toFixed(2)} * uLoud);
}

vec3 tint(float light) {
  vec3 c = mix(uMain, uBright, smoothstep(0.02, 0.35, light));
  c = mix(c, uHot, smoothstep(0.35, 1.6, light));
  return c * light;
}

float starField(vec2 p, float px, float cell, float share, float salt) {
  vec2 g = p / cell;
  vec2 id = floor(g);
  float h = hash(id + salt);
  if (h > share) return 0.0;
  vec2 at = vec2(hash(id + salt + 17.0), hash(id + salt + 41.0)) * 0.6 + 0.2;
  float big = hash(id + salt + 5.0);
  float size = max(px * (0.5 + 0.7 * big * big * big), 0.0006);
  float d = length(g - id - at) * cell;
  // Slow twinkle, a whole number of cycles a loop and under 1 Hz.
  float twinkle = 0.7 + 0.3 * sin(phase(24.0 + floor(hash(id + salt + 9.0) * 90.0)) + h * 90.0);
  return exp(-sq(d / size)) * (0.15 + 0.85 * big * big) * twinkle;
}

// The sky at q: ring, smoke and stars.
vec3 sky(vec2 q, float px) {
  float r = length(q);
  vec3 col = tint(ringLight(q, px));
  float outside = smoothstep(RADIUS - 0.005, RADIUS + 0.06, r);
  if (outside > 0.0) {
    vec2 drift = vec2(cos(phase(1.0)), sin(phase(1.0))) * 0.55;
    float a = noise(q * 7.0 + drift);
    float b = noise(q * 15.0 - drift.yx * 1.7 + a * 2.5);
    float smoke = sq(max(a * 0.65 + b * 0.45 - 0.38, 0.0)) * 2.6;
    col += uMain * smoke * outside * (0.3 * exp(-(r - RADIUS) / 0.22) + 0.02);
  }
  // Stars hang back from the pointer a little less than the hole, for depth.
  vec2 p = q + uPointer.xy * uPointer.z * 0.004;
  float stars = starField(p, px, 0.055, 0.22, 0.0) + starField(p, px, 0.13, 0.3, 61.0) * 1.3;
  col += uHot * stars * outside * (1.0 - 0.8 * exp(-(r - RADIUS) / 0.09)) * 0.75;
  // Two very faint ones just inside the dark disc.
  vec2 one = q - vec2(-0.83, 0.42) * RADIUS;
  vec2 two = q - vec2(0.68, 0.6) * RADIUS;
  float faint = exp(-dot(one, one) / sq(px * 1.1)) * (0.8 + 0.2 * sin(phase(31.0)))
    + 0.6 * exp(-dot(two, two) / sq(px * 0.9)) * (0.8 + 0.2 * sin(phase(47.0) + 2.0));
  col += uBright * faint * 0.14;
  return col;
}

vec3 water(vec2 q, float px, float depth, float yw) {
  Waves wv = waves(q, depth, yw);
  float wx = wv.wx, wz = wv.wz, w1 = wv.w1, w2 = wv.w2, w3 = wv.w3, fine = wv.fine, calm = wv.calm;
  float dx = wv.dx, dy = wv.dy;

  float slice = w1 * 0.55 + w2 * 0.45 + (fine - 0.5) * 1.8;
  float broken = mix(1.0, 0.12 + 1.35 * smoothstep(-0.55, 0.75, slice), smoothstep(0.004, 0.05, depth));
  float fresnel = mix(0.78, 0.26, smoothstep(0.0, 0.34, depth));
  // One more look at the same light, mirrored, shaken and stretched downwards.
  vec2 m = vec2(q.x + dx, yw + max(depth * 0.62 + dy, 0.0));
  float blur = 1.6 + depth * 14.0;
#ifndef TILE
  // Pushed by the water's own wave, which at the horizon is the sky's.
  m = lensPush(m, wv.swell);
#endif
  vec3 col = tint(ringLight(m, px * blur) * fresnel * broken);

  // The two legs of the ring as broken columns of light.
  float leg = sqrt(max(sq(RADIUS) - sq(yw), 0.0004)) + 0.035;
  float spread = 0.04 + depth * 0.16;
  float column = exp(-sq((abs(q.x + dx * 2.6) - leg) / spread)) * exp(-depth * 4.2);
  float dash = smoothstep(0.1, 1.0, slice) + 0.12;
  col += tint(column * dash * 1.3);

  // The dark glossy sheen and the fine ripple lines.
  float line = smoothstep(0.55, 1.0, w1 * 0.6 + w3 * 0.5 + (fine - 0.5));
  float under = exp(-sq(q.x / (RADIUS * 1.7)));
  col += uMain * (0.008 + 0.075 * line * (0.25 + under) * exp(-depth * 2.6) + 0.014 * sq(max(w3 * w2, 0.0)));
  col += uDeep * 0.5;

  // Fine glints near the columns.
  vec2 cell = vec2(wx * 26.0 + sin(phase(11.0)) * 3.0, wz * 74.0);
  float spark = hash(floor(cell));
  if (spark > 0.95) {
    vec2 f = fract(cell) - 0.5;
    float shine = sq(sin(phase(40.0 + floor(spark * 700.0 - 650.0)) + spark * 400.0));
    col += uHot * exp(-sq(f.x * 2.3) - sq(f.y * 7.0)) * shine * (column * 1.6 + under * 0.12) * calm;
  }

  if (uSilStrength > 0.001) {
    vec4 s = shapeReflection(q.x, depth, yw, vec2(dx * 1.2, dy * 1.5));
    float cover = s.a * uSilStrength * (0.45 + 0.55 * min(broken, 1.0)) * exp(-depth * 1.9);
    col = mix(col, s.rgb * (0.7 + 0.3 * broken), cover * 0.9);
  }
  // The wake's crests and troughs show only in the light that is mirrored there.
  col *= max(1.0 + wv.glint * 1.3, 0.3);
  // On the black water, a faint line of the water's own colour.
  col += uMain * (max(wv.glint, 0.0) * 0.1);
  return col;
}

void main() {
  float unit = min(uRes.x, uRes.y);
  float px = 1.0 / unit;
  vec2 q = (gl_FragCoord.xy - uRes * uCentre) * px;
  float yw = HORIZON;
  float depth = yw - q.y;
  vec3 col = depth > 0.0 ? water(q, px, depth, yw) : sky(lensWarp(q), px) * lensGain(q);
#ifndef TILE
  if (depth <= 0.0) col += veil(lensWarp(q));
#endif

  // The thin bright line of the horizon, and a low mist on it.
  float leg = sqrt(max(sq(RADIUS) - sq(yw), 0.0004));
  float under = exp(-sq((abs(q.x) - leg - 0.03) / 0.13));
  float line = exp(-sq(depth / (1.1 * px + 0.0009)));
  float shimmer = 0.8 + 0.2 * noise(vec2(q.x * 40.0 + 6.0 * sin(phase(3.0)), 3.0));
  col += tint(line * (0.04 + 1.7 * under + 0.12 * exp(-sq(q.x / 0.7))) * shimmer);
  col += uBright * exp(-abs(depth) / 0.016) * (0.008 + 0.16 * under);
#ifndef TILE
  col += spaceCrest(q, depth, yw);
#endif
  gl_FragColor = vec4(min(col, vec3(12.0)), 1.0);
}
`;

/**
 * A ring of light round a black centre over dark water: the Fraser spiral enchanted. High draws the
 * ring of streaks ("Ring"), Very high the flowing gas over a whirlpool ("Whirlpool") and Ultra adds what
 * tears off it ("Storm"). A thumbnail is the High picture without the ripple and the veil.
 */
class BlackHoleScene implements RichScene {
  readonly scene = new Scene();
  readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly geometry = new BufferGeometry();
  /** One per picture, made on first use and kept, so a level compiles only once. */
  private readonly materials = new Map<Grade | 'tile', ShaderMaterial>();
  private readonly mesh: Mesh;
  private readonly drops: Drops;
  private readonly palette: Readonly<Record<string, IUniform<Vector3>>>;
  private detail: SceneDetail;
  private grade: Grade = 'high';
  /** What the material was built for: a thumbnail always uses High. */
  private shown: Grade = 'high';
  /** Whether the material was built for a thumbnail. */
  private tile = false;
  /** The gas noise, made with the first Very high or Ultra material. */
  private noise: DataTexture | null = null;
  /** The wake's ripples, a ring buffer: x, depth, birth time, strength (0 is free). */
  private readonly ripples = new Float64Array(WAKE_MOST * 4);
  private nextRipple = 0;
  /** Where the pointer was last seen on the water, and where and when it last dropped a ripple. */
  private readonly trail = {
    on: false,
    x: 0,
    d: 0,
    clock: 0,
    dropX: 0,
    dropD: 0,
    drop: 0,
    fast: 0,
  };
  private readonly object: ScenePalette;
  private readonly field: ReflectionField;
  private readonly sources: Record<string, IUniform>;
  private readonly uniforms = {
    uTime: { value: 0 },
    uLoud: { value: 0 },
    uRes: { value: new Vector2(1, 1) },
    uCentre: { value: new Vector2(0.5, 0.5) },
    uPointer: { value: [0, 0, 0] },
    uWake: { value: Array.from({ length: WAKE_MOST }, () => new Vector4()) },
    uWakeCount: { value: 0 },
    uShape: { value: [0, 0, 0.3] },
    uRip: { value: Array.from({ length: SPACE_MOST }, () => new Vector2()) },
    uRipCount: { value: 0 },
    uNoise: { value: null as DataTexture | null },
  };

  constructor(
    palette: Readonly<Record<string, IUniform<Vector3>>>,
    detail: SceneDetail,
    env: BackgroundEnv,
  ) {
    this.palette = palette;
    this.detail = detail;
    this.object = new ScenePalette(env.theme, env.fx, 'object');
    this.field = env.reflection;
    this.tile = detail === 'tile';
    const o = this.object.uniforms;
    this.sources = {
      ...palette,
      ...this.uniforms,
      uObjMain: o.uMain as IUniform,
      uObjBright: o.uBright as IUniform,
      uObjHot: o.uHot as IUniform,
      uSil: env.reflection.texture,
      uSilRot: env.reflection.rotation,
      uSilBob: env.reflection.bob,
      uSilStrength: env.reflection.strength,
      uSilWhite: env.reflection.white,
      uPresence: env.reflection.presence,
      uLoose: env.reflection.loose,
      uAura: env.reflection.aura,
      uTrail: env.reflection.trail,
      uLift: env.reflection.lift,
      uSwivel: env.reflection.swivel,
    };
    this.geometry.setAttribute(
      'position',
      new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
    );
    this.mesh = new Mesh(this.geometry, this.material());
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
    this.drops = new Drops(this.sources);
    this.drops.points.visible = false;
    this.scene.add(this.drops.points);
  }

  /** The main quad's material for what is shown. */
  private material(): ShaderMaterial {
    const key = this.tile ? 'tile' : this.shown;
    const kept = this.materials.get(key);
    if (kept) return kept;
    const defines: Record<string, string> = {};
    if (this.tile) defines.TILE = '';
    if (this.shown === 'ultra') defines.STORM = '';
    const made = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: this.shown === 'high' ? FRAGMENT : GAS_FRAGMENT,
      defines,
      uniforms: this.sources,
      depthTest: false,
      depthWrite: false,
    });
    this.materials.set(key, made);
    return made;
  }

  /** Changes the material when the level or the detail asks for another shader. */
  private regrade(): void {
    const tile = this.detail === 'tile';
    const next = tile ? 'high' : this.grade;
    if (next === this.shown && tile === this.tile) return;
    this.shown = next;
    this.tile = tile;
    if (next !== 'high') this.uniforms.uNoise.value = this.noise ??= noiseTexture();
    this.mesh.material = this.material();
  }

  setGrade(grade: Grade): void {
    this.grade = grade;
    this.regrade();
  }

  /** Where the glow must not reach: the dark disc of Very high and Ultra. */
  mask(out: Vector4): void {
    const c = this.uniforms.uCentre.value;
    out.set(c.x, c.y, RADIUS * 1.08, this.shown === 'high' ? 0 : 1);
  }

  get bloom(): number {
    const level = this.shown === 'ultra' ? 1.25 : this.shown === 'max' ? 0.9 : 1;
    return BLOOM * level;
  }

  setDetail(detail: SceneDetail): void {
    this.detail = detail;
    this.regrade();
  }

  resize(width: number, height: number): void {
    this.uniforms.uRes.value.set(width, height);
  }

  update(f: Readonly<SceneFrame>): void {
    this.regrade();
    const u = this.uniforms;
    // The colours of the reflection and the veil. A thumbnail has neither.
    if (!this.tile) this.object.sync();
    u.uTime.value = f.time;
    u.uLoud.value = f.sound;
    const width = u.uRes.value.x;
    const height = u.uRes.value.y;
    const unit = Math.min(width, height);
    const ox = f.px * f.presence * 0.006;
    const oy = f.py * f.presence * 0.006;
    const cu = f.u + (ox * unit) / width;
    const cv = f.v + (oy * unit) / height;
    u.uCentre.value.set(cu, cv);
    this.drops.set(this.tile ? null : this.shown);
    const pointer = u.uPointer.value;
    pointer[0] = ((f.px * 0.5 + 0.5 - cu) * width) / unit;
    pointer[1] = ((f.py * 0.5 + 0.5 - cv) * height) / unit;
    pointer[2] = f.presence;
    const shape = u.uShape.value;
    shape[0] = -ox;
    shape[1] = -oy;
    shape[2] = Math.max(f.size, 0.01);
    if (!this.tile) this.spaceRipples(f);
    this.cursorWake(f, cu, cv, width / unit, height / unit);
  }

  /**
   * Drops a ripple where the pointer moves over the water, and hands the living ones to the shader.
   * `cu`, `cv` are the shifted centre, `wide` and `tall` the screen in its shorter side. Allocation
   * free.
   */
  private cursorWake(
    f: Readonly<SceneFrame>,
    cu: number,
    cv: number,
    wide: number,
    tall: number,
  ): void {
    const t = this.trail;
    const ripples = this.ripples;
    if (this.tile) {
      ripples.fill(0);
      t.on = false;
      this.uniforms.uWakeCount.value = 0;
      return;
    }
    const now = f.clock;
    // The waterline is this far below the unshifted centre.
    const water = 0.5 - WATERLINE;
    // Movement is measured from the unshifted centre, so the parallax alone moves nothing.
    const x = (f.cursorX * 0.5 + 0.5 - f.u) * wide;
    const d = -water - (f.cursorY * 0.5 + 0.5 - f.v) * tall;
    const dt = now - t.clock;
    if (!f.cursor || d <= 0.005) {
      t.on = false;
    } else if (!t.on || dt < 0 || Math.hypot(x - t.x, d - t.d) > WAKE_LEAP) {
      t.on = true;
      t.dropX = x;
      t.dropD = d;
      t.drop = now;
      t.fast = 0;
    } else if (dt > 0) {
      const along = Math.hypot(x - t.x, (d - t.d) * 2.6);
      t.fast = Math.max(t.fast, along / dt);
      const gone = Math.hypot(x - t.dropX, (d - t.dropD) * 2.6);
      if (gone > WAKE_STEP && now - t.drop >= WAKE_GAP) {
        const at = this.nextRipple * 4;
        // Where it is on the water as drawn, so that it is born under the pointer.
        ripples[at] = x + (f.u - cu) * wide;
        ripples[at + 1] = d - (f.v - cv) * tall;
        ripples[at + 2] = now;
        ripples[at + 3] = Math.min(1, 0.5 + 0.4 * t.fast);
        this.nextRipple = (this.nextRipple + 1) % WAKE_MOST;
        t.dropX = x;
        t.dropD = d;
        t.drop = now;
        t.fast = 0;
      }
    }
    t.x = x;
    t.d = d;
    t.clock = now;
    let count = 0;
    for (let i = 0; i < WAKE_MOST; i += 1) {
      const at = i * 4;
      const strength = ripples[at + 3] ?? 0;
      const age = Math.max(0, now - (ripples[at + 2] ?? 0));
      if (strength <= 0 || age >= WAKE_LIFE) {
        ripples[at + 3] = 0;
        continue;
      }
      this.uniforms.uWake.value[count]?.set(ripples[at] ?? 0, ripples[at + 1] ?? 0, age, strength);
      count += 1;
    }
    this.uniforms.uWakeCount.value = count;
  }

  /** The wave that leaves by itself, and those of key presses and beats. Allocation free. */
  private spaceRipples(f: Readonly<SceneFrame>): void {
    let count = this.addRipple(0, f.time % SPACE_EVERY);
    // From the oldest on, each at least a second after the one taken before.
    let last = Infinity;
    for (let n = 0; n < f.count; n += 1) {
      let best = -1;
      for (let i = 0; i < f.count; i += 1) {
        const age = f.ages[i] ?? 0;
        if (age > best && age <= last - SPACE_GAP) best = age;
      }
      if (best < 0) break;
      last = best;
      count = this.addRipple(count, best);
    }
    this.uniforms.uRipCount.value = count;
  }

  private addRipple(count: number, age: number): number {
    if (age <= 0 || age >= SPACE_LIFE || count >= SPACE_MOST) return count;
    const rise = Math.min(1, age / 0.35);
    const fall = Math.min(1, Math.max(0, (SPACE_LIFE - age) / 1.4));
    const strength = rise * rise * (3 - 2 * rise) * fall * fall * (3 - 2 * fall);
    const radius = RADIUS + age * SPACE_SPEED;
    this.uniforms.uRip.value[count]?.set(radius, strength);
    return count + 1;
  }

  dispose(): void {
    this.geometry.dispose();
    for (const material of this.materials.values()) material.dispose();
    this.noise?.dispose();
    this.drops.dispose();
  }
}

export const BLACK_HOLE_SCENE: RichOptions = {
  period: PERIOD,
  still: 4,
  bloom: BLOOM,
  exposure: 1,
  depth: false,
  life: 4,
  // One quad and points: multisampling would only cost.
  samples: false,
  create: (palette, detail: SceneDetail, env) => new BlackHoleScene(palette, detail, env),
};
