# Objects

Status: Not built. PRD: [5.2](../PRD.md#52-objects). Spec: [7](../TECH_SPEC.md#7-objects-and-rendering). Related: [colour.md](colour.md), [pickers.md](pickers.md).

## Purpose

The seven illusion objects in the centre of the view.

## Data model

Registry ids in order: `triangle`, `cube`, `trident`, `mobius`, `square`, `pentagon`, `rhombus`.
Settings `objectSpeed`, `spin`, `size`, `hidden`. `triangle`, `square` and `pentagon` are marked as
spinning.

## Code map

Planned: `packages/geometry/`, `apps/web/src/objects/`, `apps/web/src/viewport/`.

## Key flows

1. `packages/geometry` returns plain data only: vertex and face arrays, plus render-order or split
   hints for the join. It has no Three.js. `apps/web/src/objects` turns that data into Three.js
   meshes.
2. Selecting an object disposes the old one, creates the new one and saves the choice.
3. Each frame the object updates from elapsed time and `objectSpeed`; at 0 it is frozen.
4. A change of `spin` reverses a spinning shape from its current angle.
5. Opening the panel moves the object to the centre of the uncovered area; closing moves it back.

## Outside calls

None.

## Rules and invariants

Never flat. Orthographic view. Wheel spin about the view axis only; float is vertical or in-plane.
No real-time shadow maps on impossible shapes. Spinning shapes fit at all angles, in the window and
in the area beside the open panel. `spin` (`cw` default, or `ccw`) affects only spinning shapes, is
kept while another object is shown, and never makes a shape jump.

## Tests

Geometry unit tests; unit tests for angle continuity on speed and direction changes; Playwright
switches every object; owner approves each by eye, spinning shapes in both directions.

## Known gaps and decisions

Highest technical risk. Build the triangle first. Ask the owner for the shape drawing before the
square, pentagon and rhombus. Assumption: beside the open panel the object shrinks to fit, see
[app-shell.md](app-shell.md).
