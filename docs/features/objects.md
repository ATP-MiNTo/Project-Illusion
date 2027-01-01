# Objects

Status: Built. PRD: [5.2](../PRD.md#52-objects). Spec: [7](../TECH_SPEC.md#7-objects-and-rendering). Related: [rich-effects.md](rich-effects.md), [colour.md](colour.md), [star-look.md](star-look.md), [pickers.md](pickers.md).

## Purpose

The six illusion objects in the centre of the view, and your own imported model as a seventh
([your-object.md](your-object.md)).

## Data model

Registry ids in order: `triangle`, `cube`, `mobius`, `square`, `pentagon`, `rhombus`, `custom`
("Your object": a swivel like the cube, `finishes: false`; every other entry takes the finishes). The cube's
label is "Cube". A saved `trident` (removed in 0.5.0) falls back to `triangle`.
Settings `objectSpeed`, `spin`, `cubeSpin`, `wheelSpin`, `floating`, `whiteDwarf`, `gravity`, `finish`, `dustDetail`, `size`, `hidden`. `triangle`, `square` and
`pentagon` have `turn: 'wheel'` (they turn in the picture plane while `wheelSpin` is on); the cube has `turn: 'swivel'` (it turns about its vertical axis while `cubeSpin` is on); the rhombus and the Mobius strip have `turn: null` (they never turn). Every shape object is marked
`floats` and the Mobius strip is not. Each entry has `spinName`, the name of the object direction button ("Swivel" for the cube, "Wheel" for every other object, 1.1.0), and `spinLabels`, its value text for the
saved `cw` and `ccw`: "Clockwise" and "Counter-clockwise", except the cube: "Left to right" and
"Right to left". `canSpin(entry, { cubeSpin, wheelSpin })` (`cubeSpin` for a swivel, `wheelSpin` for a wheel, false for none) in
[types.ts](../../apps/web/src/objects/types.ts) is the one answer to "does it turn now". `packages/geometry` returns `Shape` data: faces as flat convex polygons with a shade role
(`top`, `left`, `right`, `dark`), listed in paint order, and an optional path value per vertex for
the travelling light. The cube is the exception: `buildFrameBox()` returns real 3D mesh data
(positions, normals, indices per vertex), and `frameBoxRoutePoint()` gives the
travelling light's position in 3D.

## Code map

- [packages/geometry](../../packages/geometry/src/index.ts): [triangle.ts](../../packages/geometry/src/triangle.ts),
  [cube.ts](../../packages/geometry/src/cube.ts) (3D box mesh and light route),
  [ring.ts](../../packages/geometry/src/ring.ts) (square, pentagon, rhombus: the triangle chain for n sides),
  [mobius.ts](../../packages/geometry/src/mobius.ts), [view.ts](../../packages/geometry/src/view.ts).
- [registry.ts](../../apps/web/src/objects/registry.ts): the object list.
- [shape-mesh.ts](../../apps/web/src/objects/shape-mesh.ts): one merged mesh per shape, per-face
  flat shading, painted in array order with depth test off.
- [shape-object.ts](../../apps/web/src/objects/shape-object.ts): spin, bob, travelling light, white dwarf halo, Gravity silhouette.
- [shadow.ts](../../apps/web/src/objects/shadow.ts): soft drop shadow baked from a blurred silhouette,
  drawn first into one antialiased target (twice the field size, up to 4 samples) so the edge moves
  smoothly. The field size is 256 px, or 512 px at Very high and Ultra (a new baker when the level crosses
  between 256 and 512; Very high and Ultra share one); the blur steps are in UV, so the spread in object units is the same.
- [cube-object.ts](../../apps/web/src/objects/cube-object.ts): the cube as a depth-tested 3D mesh
  at the rest pose of the owner's reference (tilt 24.2 degrees, turned 36 degrees, vertical squash 0.835), turntable spin about
  the vertical axis, bob, travelling light, shadow, halo and Gravity fields.
- [mobius-object.ts](../../apps/web/src/objects/mobius-object.ts): real 3D strip (144 by 10 segments, 216 by 14 at Very high, 288 by 20 at Ultra, from `ObjectEnv.mobiusSegments`) shaded from the
  theme tones.
- [star-fx.ts](../../apps/web/src/objects/star-fx.ts) and [star-pieces.ts](../../apps/web/src/objects/star-pieces.ts):
  White dwarf and Gravity, see [star-look.md](star-look.md). Every object also gives Gravity its
  silhouette texture (`gravityTexture`) and its angle and bob (`pose`): a baked blurred silhouette
  for the shapes, a baked disc for the Mobius strip, which tumbles in 3D.
- [finish](../../apps/web/src/objects/finish): the Liquid and Stardust finishes. Each object can take
  the Liquid material (`setLiquid`) or hand over its shape to the dust (`setDust`, `dustPose`); see
  [rich-effects.md](rich-effects.md).
- [stage.ts](../../apps/web/src/viewport/stage.ts), [viewport.ts](../../apps/web/src/viewport/viewport.ts),
  [loop.ts](../../apps/web/src/viewport/loop.ts).

## Key flows

1. `packages/geometry` returns plain data only. `apps/web/src/objects` turns it into Three.js
   meshes.
2. Selecting an object disposes the old one (geometry, materials, render targets), creates the new
   one and saves the choice.
3. Each frame the object updates from elapsed time and `objectSpeed`; at 0 it is frozen, and so is
   a hidden object. Reduced motion holds the speed at 0. The stage passes the direction, `canSpin`
   and `floating` in one reused `ObjectFrame`.
4. Spinning shapes accumulate their angle from `dt x speed x direction`, so a change of direction
   or speed continues from the current angle. The cube turns about the vertical axis (a turntable,
   not a wheel in the picture plane) while `cubeSpin` is on: `cw` is left to right (the near side
   moves towards the right), `ccw` right to left, at the object's motion speed. Its angle is
   integrated, so it never jumps, and it keeps its angle when it is switched off.
   The bob (9 s, 0.035 of the radius, vertical only) is scaled by an amount that eases to 0 when
   `floating` goes off (a time constant of 1/8 s, so 98 percent of the way in half a second) and back
   to 1 when it goes on; its phase carries on.
5. Opening the panel moves the object to the centre of the uncovered area; closing moves it back.

How the impossible joins are built:

- Triangle: three square beams along the isometric x, y and z axes. Beam z passes in front of beam
  y, beam y in front of beam x, and beam x in front of beam z. That loop has no depth order, so beam
  x is painted twice (far part, then its start last). Three shade tones, one per axis.
- Cube: an open box in real 3D, after the owner's reference drawing (not an impossible object).
  Twelve solid square bars, one on each edge of the cube, each b by b (b is one seventh of the
  edge) and flush with the outer surface, so a bar's inner depth equals its width. The bars meet at
  eight solid corner blocks. Only the faces on the outside of that union are emitted (per bar its
  four long faces, per corner block its three outer faces: 72 convex quads), with shared
  coordinates at the joins and no overlapping or coplanar internal faces. Each face is flat shaded
  by its true normal, so a bar seen through an opening shows exactly two stripes: a light top and a
  darker side. The depth equal to the beam width is a measured result: every line seen through the
  three openings lands within a few pixels of the reference at its scale. The model is
  squashed along its vertical axis by 0.835 (`FRAME_BOX_SQUASH`), because the reference's vertical
  edges are shorter than a true orthographic cube's at its slopes, and scaled so its corners stay
  on the unit sphere. It is drawn depth tested, from the same orthographic camera as the other
  objects. The model's rest pose matches the reference: tilted 24.2 degrees down and turned 36
  degrees, so the front-left edges fall at about 30 degrees and the front-right edges rise at
  about 16 degrees, the left face is narrower than the right and the top is a flatter rhombus.
  Spin turns about the vertical axis from this pose.
  The shader picks the theme tones from where each face points on screen (its true normal in view
  space, the same for outside and inside faces): up is `top`, the sides `left` and `right`,
  downward faces `dark`, so a turn re-lights the faces by itself. The Rainbow runs along the position in the box (it turns with
  the box). The travelling light is a point on the six outline edges (`frameBoxRoutePoint`) that
  glows on any surface within 0.28 of it, in the box's own space.
- Cube shadow, halo and Gravity: they use a silhouette baked from the 3D mesh (`silTilt`, the same
  box drawn white) at its current angle, so the shadow is always the real bar outline, at rest, mid-turn
  or stopped. While the cube turns (`cubeSpin` on and speed above 0) `update()` bakes again whenever the
  angle has moved at least 1.5 degrees since the last shadow bake (`BAKE_STEP`), at most once per update,
  using the shortest angular difference so the wrap at a full turn is no jump: about 5 small bakes a
  second at 1x, at most one per frame at the fastest speed. The Gravity field (the bar-outline wide
  target) is baked at every change of angle, once per update, so the bend turns as smoothly as the
  cube; that is one antialiased silhouette render at twice the field size (512 px at High, 1024 px at
  Very high and Ultra) and five blur passes at the field size per frame, but only while Gravity
  is on (`star.bend` above 0) and the cube turns. While the bend is 0 the field is not baked; its
  baked angle then differs from the cube's, and `gravityTexture()` bakes it once before it is read
  again. While the Black hole shows (`star.mirror` above 0) the field is baked the same way, for the
  reflection ([rich-effects.md](rich-effects.md)). Each field keeps its own last-baked angle. When the turn stops, one last bake at the stopped
  angle; `restPose()` bakes the rest pose. The fields are also rebaked after a lost graphics
  context. Pose angle is always 0, since the baked field already holds the turn.
  The White dwarf halo mask is its own wide target, baked from a solid box of the frame's outer size
  (`FRAME_BOX_HALF`, squashed like the frame; `haloBox`, shown only during that bake) with the same
  tilt and turn, so the glow fills the openings. It is made the first time White dwarf needs it and
  rebaked on the 1.5 degree rule only while the halo shows (`star.halo` above 0), otherwise left stale and baked when it returns, on `restPose()` and after a lost context. Gravity keeps the
  bar-outline wide target, made only when Gravity needs it. Every object's drop shadow (`uFade`,
  shared with `star.halo`) fades out as the halo fades in, since a star casts no dark shadow.
- Square, pentagon, rhombus: the triangle's construction for any number of sides. Each side is a
  beam with an outer and an inner face split by a ridge; the next beam starts at the far corner of
  the outer face of the one before, so the ring closes exactly with no bar end past a corner. The
  outer face of a beam carries on as the inner face of the next (the twist), with the same three
  tones and thickness ratio (0.11 of the side) as the triangle. Each beam lies over the one before
  it, and the first beam is painted again at its start, over the last one.
- Mobius: ordinary indexed geometry that turns freely, shaded in a shader from the theme tones
  (top, left, right, dark by how much a surface faces the light).

## Outside calls

None.

## Rules and invariants

Never flat. Orthographic view. Wheel spin about the view axis only; the float is vertical only, so
it never fights the spin.
No real-time shadow maps on impossible shapes. Spinning shapes fit at all angles: every shape is
scaled so its farthest vertex is at radius 1, and the app scales that to the window or to the area
beside the open panel. `spin` (`cw` default, or `ccw`) affects only shapes that turn now, is kept
while another object is shown, and never makes a shape jump. The direction button is enabled exactly
while `canSpin` is true, and the motion reads the same value, so they cannot disagree. The Swivel
tile (Customise > Effects, Object half, after Floating; `#cube-spin`, 1.0.4, named "Spin" before 1.1.0) shows only while the cube is selected, and the Wheel tile (`#wheel-spin`, 1.1.0, right after Swivel) only while the triangle, square or pentagon is. Wheel is on by default, so nothing changes until it is turned off; the shape then holds its angle. The direction button stays in Motion, Object half. The Aura tile (`#aura`, after Floating) is described in [rich-effects.md](rich-effects.md). The pose each object reports also holds `lift`, how fast the bob rises or sinks (-1 to 1), for the aura. The Floating tile (Customise > Effects, Object half; `#floating`) is disabled, with the title "The
Mobius strip moves on its own", while the Mobius strip is selected. Faces grow by a hair so no seam shows between
neighbours; a sharp corner is bevelled (two vertices, each pushed along one edge normal) so no grown
vertex sits more than 1.5 times the grow from its corner, because a long miter spike showed as a
stray pixel outside the silhouette. The shadow offset stays fixed on screen while a shape spins. The direction button text comes from the object's `spinLabels`. Nothing is allocated per
frame.

## Tests

Present: Vitest in `packages/geometry/src/*.test.ts` (`pnpm test`) for the shape data and meshes.
Planned: unit tests for angle continuity on speed and direction changes, for
`canSpin` and for the float ease; Playwright switches every object, turns the cube's Swivel and the wheel shapes' Wheel on and off
and checks the direction button and which tile shows for each object, and checks Floating on and off; owner approves each by eye, spinning shapes in both directions.
Tests are not written yet (deferred by the owner).

## Known gaps and decisions

- PLACEHOLDER(owner): the owner's drawing for the square, pentagon and rhombus was not available.
  They use the Penrose impossible square (diamond orientation), the Penrose impossible pentagon,
  and an impossible rhombus in a shallow isometric frame (60 and 120 degree corners), built by
  generalising the triangle's beam chain in 2D (`ring.ts`). Replace them when the drawing is
  attached.
- The cube is a 3D construction from the owner's reference and needs the owner's approval by eye.
  Differences: it is shaded in theme tones rather than line art. Its bars are one seventh of the edge
  square in section, with depth equal to width, as the owner's reference shows. The drawing's
  vertical edges are shorter than a true orthographic cube's at those slopes, so the model is
  squashed vertically to 0.835 (`FRAME_BOX_SQUASH`), and its outline is fitted to the drawing's
  corners (about 4 px rms at its scale).
- The Impossible trident was removed in 0.5.0 and the cube was renamed "Cube". The cube may now
  spin (owner decision, 0.5.0), which overrides the earlier rule that it never turns. A cube that
  stops turning keeps its angle.
- Spin periods at 1x: triangle 48 s, cube 45 s, square 40 s, pentagon 52 s. Float period 9 s.
- Every shape object bobs, not only the cube and rhombus as before; the in-plane tilt float was
  dropped with the trident.
- Assumption: beside the open panel the object shrinks to fit, see [app-shell.md](app-shell.md).
