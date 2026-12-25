import { GRAVITY_EXTENT } from '../viewport/gravity.ts';

/**
 * How Gravity bends a picture, shared by the plain background shaders (which bend their sample
 * position) and the composite of the enchanted backgrounds (which bends where it reads the finished picture).
 */
export const GRAVITY_GLSL = /* glsl */ `
// Gravity: the object's blurred silhouette, its centre and radius in drawing pixels and the
// strength (uGravA), and the cosine and sine of its angle (uGravRot).
uniform sampler2D uGravTex;
uniform vec4 uGravA;
uniform vec2 uGravRot;
// How far the sample moves toward the shape, in object radii, where the field is steepest (the
// outline).
#define GRAV_EXTENT ${GRAVITY_EXTENT.toFixed(2)}
#define GRAV_PULL 0.16
#define GRAV_TAP 0.08
float gravField(vec2 q) {
  return texture2D(uGravTex, q * (0.5 / GRAV_EXTENT) + 0.5).r;
}
// The sample position, a window position in drawing pixels. With Gravity on, light bends round
// the outline of the object: the position moves toward the shape along the slope of its blurred
// silhouette, so a triangle bends the pattern differently from a square. Outside the field's box
// nothing moves.
vec2 bendFrag(vec2 fragCoord) {
  vec2 f = fragCoord;
  if (uGravA.w > 0.0001) {
    vec2 d = (f - uGravA.xy) / uGravA.z;
    if (dot(d, d) < 2.0 * GRAV_EXTENT * GRAV_EXTENT) {
      // Into object space: undo the object's turn.
      vec2 q = vec2(uGravRot.x * d.x + uGravRot.y * d.y, uGravRot.x * d.y - uGravRot.y * d.x);
      float edge = max(abs(q.x), abs(q.y));
      if (edge < GRAV_EXTENT) {
        vec2 g = vec2(
          gravField(q + vec2(GRAV_TAP, 0.0)) - gravField(q - vec2(GRAV_TAP, 0.0)),
          gravField(q + vec2(0.0, GRAV_TAP)) - gravField(q - vec2(0.0, GRAV_TAP))
        ) / (2.0 * GRAV_TAP);
        // Back to screen axes. The pull falls to 0 at the field's edge.
        vec2 pull = vec2(uGravRot.x * g.x - uGravRot.y * g.y, uGravRot.y * g.x + uGravRot.x * g.y);
        float fade = 1.0 - smoothstep(0.7 * GRAV_EXTENT, GRAV_EXTENT, edge);
        f += pull * (uGravA.z * GRAV_PULL * uGravA.w * fade);
      }
    }
  }
  return f;
}
`;
