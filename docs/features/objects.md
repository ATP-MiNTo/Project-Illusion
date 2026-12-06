# Objects

Status: Built. PRD: [5.2](../PRD.md#52-objects). Spec: [7](../TECH_SPEC.md#7-objects-and-rendering). Related: [colour.md](colour.md), [pickers.md](pickers.md).

## Purpose

The seven illusion objects in the centre of the view.

## Data model

Registry ids in order: `triangle`, `cube`, `trident`, `mobius`, `square`, `pentagon`, `rhombus`.
Settings `objectSpeed`, `spin`, `size`, `hidden`. `triangle`, `square` and `pentagon` are marked as
spinning. `packages/geometry` returns `Shape` data: faces as flat convex polygons with a shade role
(`top`, `left`, `right`, `dark`), listed in paint order, and an optional path value per vertex for
the travelling light.

## Code map

- [packages/geometry](../../packages/geometry/src/index.ts): [triangle.ts](../../packages/geometry/src/triangle.ts),
  [cube.ts](../../packages/geometry/src/cube.ts), [trident.ts](../../packages/geometry/src/trident.ts),
  [ring.ts](../../packages/geometry/src/ring.ts) (square, pentagon, rhombus: the triangle chain for n sides),
  [mobius.ts](../../packages/geometry/src/mobius.ts), [view.ts](../../packages/geometry/src/view.ts).
- [registry.ts](../../apps/web/src/objects/registry.ts): the object list.
- [shape-mesh.ts](../../apps/web/src/objects/shape-mesh.ts): one merged mesh per shape, per-face
  flat shading, painted in array order with depth test off.
- [shape-object.ts](../../apps/web/src/objects/shape-object.ts): spin, float, travelling light.
- [shadow.ts](../../apps/web/src/objects/shadow.ts): soft drop shadow baked from a blurred silhouette.
- [mobius-object.ts](../../apps/web/src/objects/mobius-object.ts): real 3D strip shaded from the
  theme tones, with a contrasting ball and its depth-free ghost.
- [stage.ts](../../apps/web/src/viewport/stage.ts), [viewport.ts](../../apps/web/src/viewport/viewport.ts),
  [loop.ts](../../apps/web/src/viewport/loop.ts).

## Key flows

1. `packages/geometry` returns plain data only. `apps/web/src/objects` turns it into Three.js
   meshes.
2. Selecting an object disposes the old one (geometry, materials, render targets), creates the new
   one and saves the choice.
3. Each frame the object updates from elapsed time and `objectSpeed`; at 0 it is frozen.
4. Spinning shapes accumulate their angle from `dt x speed x direction`, so a change of direction
   or speed continues from the current angle.
5. Opening the panel moves the object to the centre of the uncovered area; closing moves it back.

How the impossible joins are built:

- Triangle: three square beams along the isometric x, y and z axes. Beam z passes in front of beam
  y, beam y in front of beam x, and beam x in front of beam z. That loop has no depth order, so beam
  x is painted twice (far part, then its start last). Three shade tones, one per axis.
- Cube: twelve square beams in a three-quarter view. The rear bottom and rear right beams are
  painted last, so they pass in front of front-frame beams they belong behind.
- Trident: the six long edges run unbroken top to bottom. The middle prong is solid above the join
  and empty below it, while the gaps beside it are empty above and solid below.
- Trident (devil's fork): three round prongs at the top, drawn as strips of shade with a tip
  ellipse, above two square bars joined into a U by a base. The six long edges run unbroken. The
  middle prong is solid above the join and empty below it; the gaps beside it are empty above and
  solid bar below, each capped by a top face. Flat faces only, no paint order needed.
- Square, pentagon, rhombus: the triangle's construction for any number of sides. Each side is a
  beam with an outer and an inner face split by a ridge; the next beam starts at the far corner of
  the outer face of the one before, so the ring closes exactly with no bar end past a corner. The
  outer face of a beam carries on as the inner face of the next (the twist), with the same three
  tones and thickness ratio (0.11 of the side) as the triangle. Each beam lies over the one before
  it, and the first beam is painted again at its start, over the last one.
- Mobius: ordinary indexed geometry that turns freely, shaded in a shader from the theme tones
  (top, left, right, dark by how much a surface faces the light). A ball about 8 percent of the
  radius, in the opposite hue of the strip, sits on the centre line and travels twice round to
  return to its start, so it visits both sides; a faint copy that ignores depth keeps it visible
  when the strip is in front of it.

## Outside calls

None.

## Rules and invariants

Never flat. Orthographic view. Wheel spin about the view axis only; float is vertical or in-plane.
No real-time shadow maps on impossible shapes. Spinning shapes fit at all angles: every shape is
scaled so its farthest vertex is at radius 1, and the app scales that to the window or to the area
beside the open panel. `spin` (`cw` default, or `ccw`) affects only spinning shapes, is kept while
another object is shown, and never makes a shape jump. Faces grow by a hair so no seam shows between
neighbours. The shadow offset stays fixed on screen while a shape spins. Nothing is allocated per
frame.

## Tests

Planned: geometry unit tests; unit tests for angle continuity on speed and direction changes;
Playwright switches every object; owner approves each by eye, spinning shapes in both directions.
Tests are not written yet (deferred by the owner).

## Known gaps and decisions

- PLACEHOLDER(owner): the owner's drawing for the square, pentagon and rhombus was not available.
  They use the Penrose impossible square (diamond orientation), the Penrose impossible pentagon,
  and an impossible rhombus in a shallow isometric frame (60 and 120 degree corners), built by
  generalising the triangle's beam chain in 2D (`ring.ts`). Replace them when the drawing is
  attached.
- The trident and the cube are best-effort constructions and need the owner's approval by eye.
  The trident's round prongs end in a flat join with the bars, and the travelling light washes out
  the prong shading while it passes.
- Spin periods at 1x: triangle 48 s, square 40 s, pentagon 52 s. Float period 9 s.
- Assumption: beside the open panel the object shrinks to fit, see [app-shell.md](app-shell.md).
