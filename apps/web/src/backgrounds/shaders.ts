/**
 * Fragment shaders of the eight backgrounds. Each one runs after the shared header in base.ts,
 * which declares the key effect uniforms: `uKey[8]` (x, y, age in reaction seconds with -1 for a free
 * slot, and a per-instance value in w), `uLife` and `uPhase`, and `uSound`, the eased loudness.
 * Loudness only changes how strong a look is and never touches the clock. A shader skips free slots
 * at once.
 * Each one defines `vec3 bgColour(vec2 fragCoord, float tm)`, the colour at a window position and a
 * time in the loop; `main` in base.ts calls it once, or four times when supersampling.
 */

/** Pixels between the rings of the moire sets. */
export const MOIRE_SPACING = 12;
/** Moire ring pull from a key, in spacings. */
export const MOIRE_PULL = 2.1;
/** Warped grid: extra bend at full loudness, and the key ripple amplitude in pixels. */
export const GRID_SOUND_GAIN = 1.2;
export const GRID_RIPPLE_AMP = 24;
/** Op-art waves: extra height at full loudness, and the key crest height in pixels. */
export const WAVES_SOUND_GAIN = 0.9;
export const WAVES_CREST_HEIGHT = 57;
/** Cafe wall: how far a key slides its row, in tiles. */
export const CAFE_SLIDE = 0.75;
/** Hypnotic tunnel: ring edges wider (times 1 + this) and brighter (added to 0.5) at full loudness. */
export const TUNNEL_SOUND_WIDTH = 2.5;
export const TUNNEL_SOUND_GAIN = 0.5;
/** Moire rings: line brightness and crossing glow added at full loudness. */
export const MOIRE_SOUND_GAIN = 0.35;
export const MOIRE_SOUND_GLOW = 0.8;
/** Cafe wall: brighter light tiles and thicker mortar at full loudness, as shares. */
export const CAFE_SOUND_LIGHT = 0.45;
export const CAFE_SOUND_MORTAR = 0.5;
/** Zollner lines: thicker and longer hatches at full loudness, as shares. */
export const ZOLLNER_SOUND_WIDTH = 0.6;
export const ZOLLNER_SOUND_LENGTH = 0.3;
/**
 * Fraser spiral: steeper and thicker dashes at full loudness, as shares. A dash stays inside half
 * the ring spacing either side of its ring, so neighbouring rings never touch.
 */
export const FRASER_SOUND_RISE = 0.35;
export const FRASER_SOUND_THICKNESS = 0.25;
/** Deep tunnel: brighter rims and wet sheen at full loudness, as shares. */
export const DEEP_TUNNEL_SOUND_RIM = 1.3;
export const DEEP_TUNNEL_SOUND_SHEEN = 0.8;
/** Stardust sea: taller waves, and brightness added to the crests, at full loudness. */
export const SEA_SOUND_HEIGHT = 0.6;
export const SEA_SOUND_CREST = 1.2;
/** Black hole: brightness added at full loudness to the ring and to the water. */
export const BLACK_HOLE_SOUND_RING = 0.35;
export const BLACK_HOLE_SOUND_WATER = 0.4;
/** Scintillating grid: brightness added at full loudness, and the key glow strength. */
export const SPARKLE_SOUND_GAIN = 0.525;
export const SPARKLE_GLOW = 1.35;
/** Pixels per tile of the cafe wall. */
export const CAFE_TILE = 52;
/** Zollner lines: the tilt of the lines in radians and the distance between them in pixels. */
export const ZOLLNER_ANGLE = 0.5236;
export const ZOLLNER_SPACING = 88;
/**
 * Op-art waves: how fast a crest rolls in pixels per reaction second, how far off screen it starts,
 * and how wide it is.
 */
export const WAVES_CREST_SPEED = 520;
export const WAVES_CREST_MARGIN = 420;
export const WAVES_CREST_WIDTH = 280;

export const SCINT_CELL = 64;
/** Grid cells the scintillating grid drifts per loop, across and down. */
export const SCINT_DRIFT: readonly [number, number] = [6, 3];

export const TUNNEL = /* glsl */ `
vec3 bgColour(vec2 fragCoord, float tm) {
  vec2 R = uRes / uDpr;
  vec2 p = bendPos(fragCoord);
  vec2 c = R * 0.5 + (uPointer - 0.5) * R * 0.35 * uPresence;
  float scale = 0.5 * min(R.x, R.y);
  float r = length((p - c) / scale);
  float depth = log(r + 0.03);
  // 16 rings pass per loop, so the loop is seamless. Rings move towards the vanishing point.
  // uPhase is the speed burst: whole rings the CPU has added, wrapped at one ring.
  float w = 3.2 * depth + 16.0 * (tm / uPeriod) + uPhase;
  // The hue flows continuously with the ring coordinate, so it never steps.
  fxSetup(w - 0.25);
  float band = cos(TAU * w);
  float e = fwidth(band) * 0.8 * aaw() + 0.002;
  float b = smoothstep(-e, e, band);
  vec3 col = mix(uBgDark, uBgMid, b);
  // Loud sound makes the light edges wider and brighter. The rings stay where they are.
  float edgeW = (e * 2.5 + 0.02) * (1.0 + ${TUNNEL_SOUND_WIDTH.toFixed(2)} * uSound);
  float edge = 1.0 - smoothstep(0.0, edgeW, abs(band));
  col = mix(col, uBgLine, edge * (0.5 + ${TUNNEL_SOUND_GAIN.toFixed(2)} * uSound));
  col = mix(uBgDark * 0.5, col, smoothstep(0.02, 0.5, r));
  return col;
}
`;

export const GRID = /* glsl */ `
vec3 bgColour(vec2 fragCoord, float tm) {
  vec2 R = uRes / uDpr;
  vec2 p = bendPos(fragCoord);
  vec2 m = uPointer * R;
  float ph = tm / uPeriod * TAU;
  float cell = 48.0;
  vec2 q = p;
  // Slow wobble, two cycles per loop.
  q += vec2(sin(p.y * 0.012 + ph * 2.0), cos(p.x * 0.011 - ph * 2.0)) * 9.0 * (1.0 + ${GRID_SOUND_GAIN.toFixed(1)} * uSound);
  if (uDetail > 1.5) {
    q += vec2(sin(p.y * 0.031 - ph * 3.0), cos(p.x * 0.027 + ph * 3.0)) * 3.0 * (1.0 + ${GRID_SOUND_GAIN.toFixed(1)} * uSound);
  }
  // The cursor bulges the grid.
  vec2 dm = q - m;
  float wm = uPresence * exp(-dot(dm, dm) / (2.0 * 150.0 * 150.0));
  q = m + dm * (1.0 - 0.5 * wm);
  // One ripple per running key, from where the key sits on the keyboard.
  for (int i = 0; i < 8; i++) {
    vec4 K = uKey[i];
    if (K.z < 0.0) continue;
    vec2 dd = q - K.xy * R;
    float dist = length(dd);
    float k = (dist - K.z * 240.0) / 70.0;
    float amp = exp(-k * k) * (1.0 - K.z / uLife) * ${GRID_RIPPLE_AMP.toFixed(1)};
    q += dd / max(dist, 1.0) * amp * cos(k * 3.0);
  }
  vec2 f = abs(fract(q / cell + 0.5) - 0.5) * cell;
  // A smooth diagonal coordinate in cell units: the hue flows through lines and fills alike.
  fxSetup((q.x + q.y) / cell);
  float d = min(f.x, f.y);
  float aa = aaw();
  float line = 1.0 - smoothstep(1.1 - aa * 0.5, 1.1 + aa, d);
  float glow = exp(-d * 0.22) * 0.25;
  vec3 col = uBgDark;
  col = mix(col, uBgMid, glow);
  col = mix(col, uBgLine, line);
  float cellFill = smoothstep(0.0, 0.5, min(f.x, f.y) / (cell * 0.5));
  col += uBgMid * 0.12 * cellFill;
  return col;
}
`;

export const MOIRE = /* glsl */ `
vec3 bgColour(vec2 fragCoord, float tm) {
  vec2 R = uRes / uDpr;
  vec2 p = bendPos(fragCoord);
  float ph = tm / uPeriod * TAU;
  vec2 c1 = R * 0.5;
  // The second set drifts round a small circle, once per loop, and follows the cursor.
  vec2 c2 = c1 + vec2(cos(ph), sin(ph)) * R.y * 0.04 + (uPointer - 0.5) * R * 0.25 * uPresence;
  float lam = ${MOIRE_SPACING.toFixed(1)};
  float d1 = abs(fract(length(p - c1) / lam + 0.5) - 0.5) * lam;
  float r2 = length(p - c2);
  float n2 = floor(r2 / lam + 0.5);
  fxSetup(length(p - c1) / lam + r2 / lam);
  float d2 = abs(r2 - n2 * lam);
  float aa = aaw();
  float w = 1.15;
  float m1 = 1.0 - smoothstep(w - aa * 0.5, w + aa, d1);
  float m2 = 1.0 - smoothstep(w - aa * 0.5, w + aa, d2);
  // A soft halo of each ring, for the glow of the crossings under loud sound.
  float halo = lam * 0.4;
  float g1 = 1.0 - smoothstep(0.0, halo, d1);
  float g2 = 1.0 - smoothstep(0.0, halo, d2);
  // A key pulls one ring of the second set inward and lets it back. w holds the ring number.
  for (int i = 0; i < 8; i++) {
    vec4 K = uKey[i];
    if (K.z < 0.0) continue;
    float t = K.z / uLife;
    float s = sin(3.14159265 * t);
    float dr = abs(r2 - (K.w * lam - lam * ${MOIRE_PULL.toFixed(1)} * s * s));
    if (n2 == K.w) {
      m2 = 0.0;
      g2 = 0.0;
    }
    m2 = max(m2, 1.0 - smoothstep(w - aa * 0.5, w + aa, dr));
    g2 = max(g2, 1.0 - smoothstep(0.0, halo, dr));
  }
  vec3 col = uBgDark;
  float lit = 1.1 + ${MOIRE_SOUND_GAIN.toFixed(2)} * uSound;
  col += uBgMid * m1 * lit;
  col += uBgMid * m2 * lit;
  col = mix(col, uBgLine, m1 * m2 * 0.9);
  col += uBgLine * g1 * g2 * ${MOIRE_SOUND_GLOW.toFixed(2)} * uSound;
  return col;
}
`;

export const WAVES = /* glsl */ `
vec3 bgColour(vec2 fragCoord, float tm) {
  vec2 R = uRes / uDpr;
  vec2 p = bendPos(fragCoord);
  vec2 m = uPointer * R;
  float ph = tm / uPeriod * TAU;
  float y = p.y;
  // Loud sound makes the waves taller, by up to 90 percent.
  float tall = 1.0 + ${WAVES_SOUND_GAIN.toFixed(1)} * uSound;
  y += 26.0 * tall * sin(p.x * 0.0105 + ph * 2.0);
  y += 14.0 * tall * sin(p.x * 0.023 - ph * 3.0 + 1.3);
  if (uDetail > 1.5) y += 6.0 * tall * sin(p.y * 0.02 + p.x * 0.01 + ph * 4.0);
  // A key sends one stronger crest across the screen. w is +1 for left to right, -1 for the
  // other way.
  float crest = 0.0;
  for (int i = 0; i < 8; i++) {
    vec4 K = uKey[i];
    if (K.z < 0.0) continue;
    float travel = K.z * ${WAVES_CREST_SPEED.toFixed(1)};
    float cx = K.w > 0.0 ? -${WAVES_CREST_MARGIN.toFixed(1)} + travel : R.x + ${WAVES_CREST_MARGIN.toFixed(1)} - travel;
    float dx = (p.x - cx - K.w * (p.y - R.y * 0.5) * 0.2) / ${WAVES_CREST_WIDTH.toFixed(1)};
    crest += exp(-dx * dx);
  }
  y -= ${WAVES_CREST_HEIGHT.toFixed(1)} * crest;
  // The cursor bends the waves around it.
  vec2 dm = p - m;
  float wm = uPresence * exp(-dot(dm, dm) / (2.0 * 170.0 * 170.0));
  y -= dm.y * 0.55 * wm;
  float u = y / 22.0;
  fxSetup(u * 0.5 + 0.25);
  float t = abs(fract(u * 0.5) * 2.0 - 1.0);
  float e = fwidth(t) * 0.8 * aaw() + 0.002;
  float s = smoothstep(0.5 - e, 0.5 + e, t);
  vec3 col = mix(uBgDark, uBgMid, s);
  float edge = 1.0 - smoothstep(0.0, e * 2.0 + 0.03, abs(t - 0.5));
  col = mix(col, uBgLine, edge * 0.45);
  return col;
}
`;

export const CAFE = /* glsl */ `
vec3 bgColour(vec2 fragCoord, float tm) {
  vec2 R = uRes / uDpr;
  vec2 p = bendPos(fragCoord);
  vec2 m = uPointer * R;
  float T = ${CAFE_TILE.toFixed(1)};
  // The mortar is a tenth of a tile high and mid grey, between the dark and light tiles.
  // Loud sound makes it a little thicker.
  float mortarW = T * 0.1 * (1.0 + ${CAFE_SOUND_MORTAR.toFixed(2)} * uSound);
  float row = floor(p.y / T);
  // Continuous down the rows and along them, so tiles blend into their neighbours.
  fxSetup(p.y / T + p.x / (T * 2.0));
  float rowC = (row + 0.5) * T;
  float odd = mod(row, 2.0);
  float dir = odd < 0.5 ? 1.0 : -1.0;
  // Neighbouring rows slide opposite ways: 10 pattern repeats (two tiles each) per loop.
  float shift = dir * (tm / uPeriod) * 10.0 * 2.0 * T;
  // The cursor shifts the rows nearby.
  float k = (rowC - m.y) / (T * 2.2);
  shift += dir * uPresence * exp(-k * k) * T * 0.8;
  // A key slides one row half a tile and eases it back. w holds the row number.
  for (int i = 0; i < 8; i++) {
    vec4 K = uKey[i];
    if (K.z < 0.0 || K.w != row) continue;
    float s = sin(3.14159265 * K.z / uLife);
    shift += dir * T * ${CAFE_SLIDE.toFixed(2)} * s * s;
  }
  float base = odd * T * 0.5;
  float u = (p.x - shift - base) / T;
  float v = sin(3.14159265 * u);
  float e = fwidth(v) * 0.75 * aaw() + 1e-4;
  float tile = smoothstep(-e, e, v);
  // Loud sound brightens the light tiles. The mortar stays midway between the two tones.
  vec3 light = min(uBgLine * (1.0 + ${CAFE_SOUND_LIGHT.toFixed(2)} * uSound), vec3(1.0));
  vec3 col = mix(uBgDark, light, tile);
  float fy = fract(p.y / T);
  float dy = min(fy, 1.0 - fy) * T;
  float aa = aaw();
  float mortar = 1.0 - smoothstep(mortarW * 0.5 - aa * 0.5, mortarW * 0.5 + aa, dy);
  col = mix(col, mix(uBgDark, light, 0.5), mortar);
  return col;
}
`;

export const SCINTILLATING = /* glsl */ `
float hash21(vec2 v) {
  return fract(sin(dot(v, vec2(127.1, 311.7))) * 43758.5453);
}

vec3 bgColour(vec2 fragCoord, float tm) {
  vec2 R = uRes / uDpr;
  vec2 p = bendPos(fragCoord);
  vec2 m = uPointer * R;
  float cell = ${SCINT_CELL.toFixed(1)};
  vec2 drift = vec2(${SCINT_DRIFT[0].toFixed(1)}, ${SCINT_DRIFT[1].toFixed(1)}) * cell * (tm / uPeriod);
  vec2 g = (p + drift) / cell;
  vec2 f = abs(fract(g + 0.5) - 0.5) * cell;
  float aa = aaw();
  float barW = cell * 0.05;
  float bars = max(
    1.0 - smoothstep(barW - aa, barW + aa, f.x),
    1.0 - smoothstep(barW - aa, barW + aa, f.y)
  );
  vec2 node = floor(g + 0.5);
  fxSetup(g.x + g.y);
  float dotR = cell * 0.17;
  float dotM = 1.0 - smoothstep(dotR - aa, dotR + aa, length(f));
  vec2 nodeScreen = node * cell - drift;
  vec2 dn = nodeScreen - m;
  float near = uPresence * exp(-dot(dn, dn) / (2.0 * 140.0 * 140.0));
  // Light discs on grey bars on a dark field: the dark dots then seem to flicker.
  vec3 dotCol = uBgLine * (1.25 + near * 0.6 + ${SPARKLE_SOUND_GAIN.toFixed(3)} * uSound);
  // A key lights a small cluster of nearby intersections, one after another. x and y name the
  // middle intersection and w seeds which of its neighbours join and when.
  float glow = 0.0;
  for (int i = 0; i < 8; i++) {
    vec4 K = uKey[i];
    if (K.z < 0.0) continue;
    vec2 d = node - K.xy;
    if (abs(d.x) > 2.0 || abs(d.y) > 2.0) continue;
    bool joins = d == vec2(0.0) || hash21(d + K.w) < 0.17;
    if (!joins) continue;
    float a = K.z - hash21(d.yx + K.w * 1.7 + 3.1) * 1.0;
    glow += exp(-max(a, 0.0) * 1.5) * smoothstep(0.0, 0.25, a);
  }
  dotCol = min(dotCol + uBgAccent * glow * ${SPARKLE_GLOW.toFixed(2)}, vec3(1.0));
  vec3 col = uBgDark;
  col = mix(col, uBgMid * 0.85, bars);
  col = mix(col, dotCol, dotM);
  return col;
}
`;

export const ZOLLNER = /* glsl */ `
vec3 bgColour(vec2 fragCoord, float tm) {
  vec2 R = uRes / uDpr;
  vec2 p = bendPos(fragCoord);
  vec2 m = uPointer * R;
  // Direction eases the slant of the lines from +angle (Rising, uSlant 0) to -angle (Falling,
  // uSlant 1) through horizontal. The hatching is measured along the lines, so it follows.
  float ang = ${ZOLLNER_ANGLE.toFixed(4)} * (1.0 - 2.0 * uSlant);
  vec2 c = p - R * 0.5;
  float ca = cos(ang);
  float sa = sin(ang);
  vec2 q = vec2(ca * c.x + sa * c.y, -sa * c.x + ca * c.y);
  float S = ${ZOLLNER_SPACING.toFixed(1)};
  float H = 22.0;
  float i = floor(q.y / S + 0.5);
  fxSetup(q.y / S);
  float vl = q.y - i * S;
  float aa = aaw();
  float line = 1.0 - smoothstep(3.0 - aa, 3.0 + aa, abs(vl));
  float par = mod(i, 2.0) < 0.5 ? 1.0 : -1.0;
  // The hatching travels along the lines: 6 hatch spacings per loop.
  float u2 = q.x + par * H * 6.0 * (tm / uPeriod);
  float j = floor(u2 / H + 0.5);
  float lu0 = u2 - j * H;
  // The cursor changes the hatch angle nearby.
  vec2 dm = p - m;
  float w = uPresence * exp(-dot(dm, dm) / (2.0 * 220.0 * 220.0));
  float th = par * (0.78 + w * 0.7);
  // A key flips the hatching of one band, easing the angle through, holds it, and eases it back.
  // w holds the band number.
  for (int n = 0; n < 8; n++) {
    vec4 K = uKey[n];
    if (K.z < 0.0 || K.w != i) continue;
    float t = K.z / uLife;
    float flip = smoothstep(0.0, 0.3, t) * (1.0 - smoothstep(0.7, 1.0, t));
    th *= 1.0 - 2.0 * flip;
  }
  float ct = cos(th);
  float st = sin(th);
  // Loud sound makes the hatches thicker and longer. At full length (27.3 px) the three
  // neighbours below still cover every hatch, as the fourth starts 33 px away.
  float hatchW = 1.4 * (1.0 + ${ZOLLNER_SOUND_WIDTH.toFixed(2)} * uSound);
  float hatchL = 21.0 * (1.0 + ${ZOLLNER_SOUND_LENGTH.toFixed(2)} * uSound);
  float tick = 0.0;
  for (int k = -1; k <= 1; k++) {
    float lu = lu0 + float(k) * H;
    float al = lu * ct + vl * st;
    float ac = -lu * st + vl * ct;
    float mk = (1.0 - smoothstep(hatchW - aa, hatchW + aa, abs(ac))) *
      (1.0 - smoothstep(hatchL - aa, hatchL + aa, abs(al)));
    tick = max(tick, mk);
  }
  vec3 col = uBgDark;
  // Thick long lines and thin hatches in one tone. Neighbouring lines (par) mirror the hatch angle, +45 and -45 degrees to the line, so the lines seem to converge and diverge.
  col = mix(col, uBgLine, max(line, tick));
  return col;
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

vec3 bgColour(vec2 fragCoord, float tm) {
  vec2 R = uRes / uDpr;
  vec2 p = bendPos(fragCoord);
  vec2 c = R * 0.5 + (uPointer - 0.5) * R * 0.4 * uPresence;
  vec2 d = p - c;
  float dist = length(d);
  float r0 = REFERENCE * min(R.x, R.y);
  float L = log(GROWTH);
  float k = floor(log(max(dist, 0.001) / r0) / L + 0.5);
  // Only the middle tone follows the rainbow, ring by ring. The dashes stay black and white.
  fxSetup(log(max(dist, 0.001) / r0) / L);
  float rk = r0 * exp(k * L);

  vec3 mid = uFraserMid;
  vec3 col = mid;

  if (rk >= MIN_RADIUS && dist > 0.5) {
    float S = TAU / DASHES;
    // Neighbouring rings turn opposite ways, two full turns per loop. Each ring is 9 degrees on.
    // uPhase is the spin kick: an angle the CPU adds, wrapped at one black and white pair of
    // dashes.
    float rot = (mod(k, 2.0) < 0.5 ? 1.0 : -1.0) * ((tm / uPeriod) * 2.0 * TAU + uPhase);
    float a = (atan(d.y, d.x) - rot - k * (TAU / 40.0)) / S;
    float j = floor(a);
    float ar = (a - j - 0.5) * S;
    float dash = S - GAP;
    float aa = aaw() / max(dist, 1.0);
    float angIn = 1.0 - smoothstep(dash * 0.5 - aa, dash * 0.5 + aa, abs(ar));
    // Loud sound tilts the dashes more and thickens them, so the spiral looks stronger.
    float rise = RISE * (1.0 + ${FRASER_SOUND_RISE.toFixed(2)} * uSound);
    float thickness = THICKNESS * (1.0 + ${FRASER_SOUND_THICKNESS.toFixed(2)} * uSound);
    float centre = log(rk) + rise * ar / dash;
    float dr = log(dist) - centre;
    float radIn = 1.0 - smoothstep(thickness * 0.5 - aa, thickness * 0.5 + aa, abs(dr));
    vec3 dashCol = mod(j, 2.0) < 0.5 ? vec3(0.0) : vec3(1.0);
    col = mix(mid, dashCol, angIn * radIn);
  }
  return col;
}
`;
