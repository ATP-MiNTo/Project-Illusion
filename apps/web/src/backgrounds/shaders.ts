/** Fragment shaders of the eight backgrounds. Each one runs after the shared header in base.ts. */

export const SCINT_CELL = 64;
/** Grid cells the scintillating grid drifts per loop, across and down. */
export const SCINT_DRIFT: readonly [number, number] = [6, 3];

export const TUNNEL = /* glsl */ `
void main() {
  vec2 R = uRes / uDpr;
  vec2 p = gl_FragCoord.xy / uDpr;
  vec2 c = R * 0.5 + (uPointer - 0.5) * R * 0.35 * uPresence;
  float scale = 0.5 * min(R.x, R.y);
  float r = length((p - c) / scale);
  float depth = log(r + 0.03);
  // 16 rings pass per loop, so the loop is seamless. Rings move towards the vanishing point.
  float w = 3.2 * depth + 16.0 * (uTime / uPeriod);
  float band = cos(TAU * w);
  float e = fwidth(band) * 0.8 * aaw() + 0.002;
  float b = smoothstep(-e, e, band);
  vec3 col = mix(uBgDark, uBgMid, b);
  float edge = 1.0 - smoothstep(0.0, e * 2.5 + 0.02, abs(band));
  col = mix(col, uBgLine, edge * 0.5);
  col = mix(uBgDark * 0.5, col, smoothstep(0.02, 0.5, r));
  for (int i = 0; i < 4; i++) {
    float age = uPulse[i].z;
    if (age >= 0.0) {
      float head = log(1.8 * exp(-1.2 * age) + 0.03);
      float dd = depth - head;
      float g = exp(-dd * dd / 0.012) * smoothstep(2.6, 1.6, age);
      col += uBgAccent * g * 0.6;
    }
  }
  gl_FragColor = vec4(col, 1.0);
}
`;

export const GRID = /* glsl */ `
void main() {
  vec2 R = uRes / uDpr;
  vec2 p = gl_FragCoord.xy / uDpr;
  vec2 m = uPointer * R;
  float ph = uTime / uPeriod * TAU;
  float cell = 48.0;
  vec2 q = p;
  // Slow wobble, two cycles per loop.
  q += vec2(sin(p.y * 0.012 + ph * 2.0), cos(p.x * 0.011 - ph * 2.0)) * 9.0;
  if (uDetail > 1.5) {
    q += vec2(sin(p.y * 0.031 - ph * 3.0), cos(p.x * 0.027 + ph * 3.0)) * 3.0;
  }
  // The cursor bulges the grid.
  vec2 dm = q - m;
  float wm = uPresence * exp(-dot(dm, dm) / (2.0 * 150.0 * 150.0));
  q = m + dm * (1.0 - 0.5 * wm);
  // One ripple per key.
  for (int i = 0; i < 4; i++) {
    float age = uPulse[i].z;
    if (age >= 0.0) {
      vec2 o = uPulse[i].xy * R;
      vec2 dd = q - o;
      float dist = length(dd);
      float front = age * 240.0;
      float k = (dist - front) / 70.0;
      float amp = exp(-k * k) * (1.0 - age / 3.0) * 16.0;
      q += dd / max(dist, 1.0) * amp * cos(k * 3.0);
    }
  }
  vec2 f = abs(fract(q / cell + 0.5) - 0.5) * cell;
  float d = min(f.x, f.y);
  float aa = aaw();
  float line = 1.0 - smoothstep(1.1 - aa * 0.5, 1.1 + aa, d);
  float glow = exp(-d * 0.22) * 0.25;
  vec3 col = uBgDark;
  col = mix(col, uBgMid, glow);
  col = mix(col, uBgLine, line);
  float cellFill = smoothstep(0.0, 0.5, min(f.x, f.y) / (cell * 0.5));
  col += uBgMid * 0.12 * cellFill;
  gl_FragColor = vec4(col, 1.0);
}
`;

export const MOIRE = /* glsl */ `
void main() {
  vec2 R = uRes / uDpr;
  vec2 p = gl_FragCoord.xy / uDpr;
  float ph = uTime / uPeriod * TAU;
  vec2 c1 = R * 0.5;
  // The second set drifts round a small circle, once per loop, and follows the cursor.
  vec2 c2 = c1 + vec2(cos(ph), sin(ph)) * R.y * 0.04 + (uPointer - 0.5) * R * 0.25 * uPresence;
  float lam = 9.0;
  float d1 = abs(fract(length(p - c1) / lam + 0.5) - 0.5) * lam;
  float d2 = abs(fract(length(p - c2) / lam + 0.5) - 0.5) * lam;
  float aa = aaw();
  float w = 1.15;
  float m1 = 1.0 - smoothstep(w - aa * 0.5, w + aa, d1);
  float m2 = 1.0 - smoothstep(w - aa * 0.5, w + aa, d2);
  vec3 col = uBgDark;
  col += uBgMid * m1 * 1.1;
  col += uBgMid * m2 * 1.1;
  col = mix(col, uBgLine, m1 * m2 * 0.9);
  gl_FragColor = vec4(col, 1.0);
}
`;

export const WAVES = /* glsl */ `
void main() {
  vec2 R = uRes / uDpr;
  vec2 p = gl_FragCoord.xy / uDpr;
  vec2 m = uPointer * R;
  float ph = uTime / uPeriod * TAU;
  float y = p.y;
  y += 26.0 * sin(p.x * 0.0105 + ph * 2.0);
  y += 14.0 * sin(p.x * 0.023 - ph * 3.0 + 1.3);
  if (uDetail > 1.5) y += 6.0 * sin(p.y * 0.02 + p.x * 0.01 + ph * 4.0);
  // The cursor bends the waves around it.
  vec2 dm = p - m;
  float wm = uPresence * exp(-dot(dm, dm) / (2.0 * 170.0 * 170.0));
  y -= dm.y * 0.55 * wm;
  float u = y / 22.0;
  float t = abs(fract(u * 0.5) * 2.0 - 1.0);
  float e = fwidth(t) * 0.8 * aaw() + 0.002;
  float s = smoothstep(0.5 - e, 0.5 + e, t);
  vec3 col = mix(uBgDark, uBgMid, s);
  float edge = 1.0 - smoothstep(0.0, e * 2.0 + 0.03, abs(t - 0.5));
  col = mix(col, uBgLine, edge * 0.45);
  gl_FragColor = vec4(col, 1.0);
}
`;

export const CAFE = /* glsl */ `
void main() {
  vec2 R = uRes / uDpr;
  vec2 p = gl_FragCoord.xy / uDpr;
  vec2 m = uPointer * R;
  float T = 52.0;
  // The mortar is a tenth of a tile high and mid grey, between the dark and light tiles.
  float mortarW = T * 0.1;
  float row = floor(p.y / T);
  float rowC = (row + 0.5) * T;
  float odd = mod(row, 2.0);
  float dir = odd < 0.5 ? 1.0 : -1.0;
  // Neighbouring rows slide opposite ways: 10 pattern repeats (two tiles each) per loop.
  float shift = dir * (uTime / uPeriod) * 10.0 * 2.0 * T;
  // The cursor shifts the rows nearby.
  float k = (rowC - m.y) / (T * 2.2);
  shift += dir * uPresence * exp(-k * k) * T * 0.8;
  float base = odd * T * 0.5;
  float u = (p.x - shift - base) / T;
  float v = sin(3.14159265 * u);
  float e = fwidth(v) * 0.75 * aaw() + 1e-4;
  float tile = smoothstep(-e, e, v);
  vec3 col = mix(uBgDark, uBgLine, tile);
  float fy = fract(p.y / T);
  float dy = min(fy, 1.0 - fy) * T;
  float aa = aaw();
  float mortar = 1.0 - smoothstep(mortarW * 0.5 - aa * 0.5, mortarW * 0.5 + aa, dy);
  col = mix(col, mix(uBgDark, uBgLine, 0.5), mortar);
  gl_FragColor = vec4(col, 1.0);
}
`;

export const SCINTILLATING = /* glsl */ `
void main() {
  vec2 R = uRes / uDpr;
  vec2 p = gl_FragCoord.xy / uDpr;
  vec2 m = uPointer * R;
  float cell = ${SCINT_CELL.toFixed(1)};
  vec2 drift = vec2(${SCINT_DRIFT[0].toFixed(1)}, ${SCINT_DRIFT[1].toFixed(1)}) * cell * (uTime / uPeriod);
  vec2 g = (p + drift) / cell;
  vec2 f = abs(fract(g + 0.5) - 0.5) * cell;
  float aa = aaw();
  float barW = cell * 0.05;
  float bars = max(
    1.0 - smoothstep(barW - aa, barW + aa, f.x),
    1.0 - smoothstep(barW - aa, barW + aa, f.y)
  );
  vec2 node = floor(g + 0.5);
  float dotR = cell * 0.17;
  float dotM = 1.0 - smoothstep(dotR - aa, dotR + aa, length(f));
  vec2 nodeScreen = node * cell - drift;
  vec2 dn = nodeScreen - m;
  float near = uPresence * exp(-dot(dn, dn) / (2.0 * 140.0 * 140.0));
  // Light discs on grey bars on a dark field: the dark dots then seem to flicker.
  vec3 dotCol = uBgLine * (1.25 + near * 0.6);
  float glow = 0.0;
  for (int i = 0; i < 4; i++) {
    float age = uPulse[i].z;
    if (age >= 0.0 && uPulse[i].x == node.x && uPulse[i].y == node.y) {
      glow += exp(-age * 1.2) * smoothstep(0.0, 0.2, age);
    }
  }
  dotCol += uBgAccent * glow * 0.9;
  vec3 col = uBgDark;
  col = mix(col, uBgMid * 0.85, bars);
  col = mix(col, dotCol, dotM);
  gl_FragColor = vec4(col, 1.0);
}
`;

export const ZOLLNER = /* glsl */ `
void main() {
  vec2 R = uRes / uDpr;
  vec2 p = gl_FragCoord.xy / uDpr;
  vec2 m = uPointer * R;
  float ang = 0.5236;
  vec2 c = p - R * 0.5;
  float ca = cos(ang);
  float sa = sin(ang);
  vec2 q = vec2(ca * c.x + sa * c.y, -sa * c.x + ca * c.y);
  float S = 88.0;
  float H = 22.0;
  float i = floor(q.y / S + 0.5);
  float vl = q.y - i * S;
  float aa = aaw();
  float line = 1.0 - smoothstep(3.0 - aa, 3.0 + aa, abs(vl));
  float par = mod(i, 2.0) < 0.5 ? 1.0 : -1.0;
  // The hatching travels along the lines: 6 hatch spacings per loop.
  float u2 = q.x + par * H * 6.0 * (uTime / uPeriod);
  float j = floor(u2 / H + 0.5);
  float lu0 = u2 - j * H;
  // The cursor changes the hatch angle nearby.
  vec2 dm = p - m;
  float w = uPresence * exp(-dot(dm, dm) / (2.0 * 220.0 * 220.0));
  float th = par * (0.78 + w * 0.7);
  float ct = cos(th);
  float st = sin(th);
  float tick = 0.0;
  for (int k = -1; k <= 1; k++) {
    float lu = lu0 + float(k) * H;
    float al = lu * ct + vl * st;
    float ac = -lu * st + vl * ct;
    float mk = (1.0 - smoothstep(1.4 - aa, 1.4 + aa, abs(ac))) *
      (1.0 - smoothstep(21.0 - aa, 21.0 + aa, abs(al)));
    tick = max(tick, mk);
  }
  vec3 col = uBgDark;
  // Thick long lines and thin hatches in one tone. Neighbouring lines (par) mirror the hatch angle, +45 and -45 degrees to the line, so the lines seem to converge and diverge.
  col = mix(col, uBgLine, max(line, tick));
  gl_FragColor = vec4(col, 1.0);
}
`;

/**
 * Fraser spiral: concentric rings of tilted arc dashes, alternately black and white, on a flat
 * middle tone. Lengths are fractions of the ring radius.
 */
export const FRASER = /* glsl */ `
const float DASHES = 20.0;
const float GROWTH = 4.0 / 3.0;
const float RISE = 0.083;
const float THICKNESS = 0.077;
const float GAP = 0.011;
const float REFERENCE = 45.7 / 632.0;
const float MIN_RADIUS = 4.0;

void main() {
  vec2 R = uRes / uDpr;
  vec2 p = gl_FragCoord.xy / uDpr;
  vec2 c = R * 0.5 + (uPointer - 0.5) * R * 0.4 * uPresence;
  vec2 d = p - c;
  float dist = length(d);
  float r0 = REFERENCE * min(R.x, R.y);
  float L = log(GROWTH);
  float k = floor(log(max(dist, 0.001) / r0) / L + 0.5);
  float rk = r0 * exp(k * L);

  vec3 mid = uFraserMid;
  for (int i = 0; i < 4; i++) {
    float age = uPulse[i].z;
    if (age >= 0.0) {
      float front = age * 0.4 * min(R.x, R.y);
      float x = (dist - front) / (0.05 * min(R.x, R.y));
      mid += vec3(0.1) * exp(-x * x) * (1.0 - age / 3.0);
    }
  }
  vec3 col = mid;

  if (rk >= MIN_RADIUS && dist > 0.5) {
    float S = TAU / DASHES;
    // Neighbouring rings turn opposite ways, two full turns per loop. Each ring is 9 degrees on.
    float rot = (mod(k, 2.0) < 0.5 ? 1.0 : -1.0) * (uTime / uPeriod) * 2.0 * TAU;
    float a = (atan(d.y, d.x) - rot - k * (TAU / 40.0)) / S;
    float j = floor(a);
    float ar = (a - j - 0.5) * S;
    float dash = S - GAP;
    float aa = aaw() / max(dist, 1.0);
    float angIn = 1.0 - smoothstep(dash * 0.5 - aa, dash * 0.5 + aa, abs(ar));
    float centre = log(rk) + RISE * ar / dash;
    float dr = log(dist) - centre;
    float radIn = 1.0 - smoothstep(THICKNESS * 0.5 - aa, THICKNESS * 0.5 + aa, abs(dr));
    vec3 dashCol = mod(j, 2.0) < 0.5 ? vec3(0.0) : vec3(1.0);
    col = mix(mid, dashCol, angIn * radIn);
  }
  gl_FragColor = vec4(col, 1.0);
}
`;
