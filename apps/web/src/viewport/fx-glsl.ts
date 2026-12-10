/**
 * The one colour helper every shader shares. It turns a role colour into HSL, moves the hue,
 * scales the saturation and, for the white dwarf, sets the lightness, then converts back. Each
 * role keeps its own lightness, so contrast holds whatever the hue does.
 */
export const FX_GLSL = /* glsl */ `
vec3 fxHsl2Rgb(vec3 hsl) {
  vec3 k = clamp(abs(mod(hsl.x * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
  return hsl.z + hsl.y * (k - 0.5) * (1.0 - abs(2.0 * hsl.z - 1.0));
}

vec3 fxRgb2Hsl(vec3 c) {
  float mx = max(c.r, max(c.g, c.b));
  float mn = min(c.r, min(c.g, c.b));
  float l = (mx + mn) * 0.5;
  float d = mx - mn;
  if (d < 0.00001) return vec3(0.0, 0.0, l);
  float s = d / max(1.0 - abs(2.0 * l - 1.0), 0.00001);
  float h;
  if (mx == c.r) h = mod((c.g - c.b) / d, 6.0);
  else if (mx == c.g) h = (c.b - c.r) / d + 2.0;
  else h = (c.r - c.g) / d + 4.0;
  return vec3(h / 6.0, s, l);
}

// A grey theme still shows a rainbow: the saturation is lifted to this floor.
const float FX_RAINBOW_FLOOR = 0.5;

// hueTurns moves the hue (in turns of the wheel), rainbow (0 to 1) says how much of it applies,
// soundHue is the extra turn the layer's Sound hue switch adds (it yields to the rainbow on a
// layer that has one), strengthScale multiplies the saturation. starMix (0 to 1) moves the
// lightness to starL and scales the saturation by starSat (the white dwarf).
vec3 fxApply(vec3 c, float hueTurns, float rainbow, float soundHue, float strengthScale, float starMix, float starL, float starSat) {
  if (rainbow < 0.001 && abs(soundHue) < 0.0005 && strengthScale > 0.999 && starMix < 0.001) return c;
  vec3 h = fxRgb2Hsl(c);
  float s = mix(h.y, max(h.y, FX_RAINBOW_FLOOR), rainbow) * strengthScale;
  s *= mix(1.0, starSat, starMix);
  float l = mix(h.z, starL, starMix);
  float hue = fract(h.x + hueTurns * rainbow + soundHue * (1.0 - rainbow));
  return fxHsl2Rgb(vec3(hue, clamp(s, 0.0, 1.0), l));
}
`;
