# Pickers

Status: Not built. PRD: [5.4](../PRD.md#54-pickers). Spec: [7](../TECH_SPEC.md#7-objects-and-rendering). Related: [objects.md](objects.md), [backgrounds.md](backgrounds.md).

## Purpose

Choose an object from a one-line scrolling row and a background from a two-line grid, with 3D
thumbnails.

## Data model

Reads both registries. Cached thumbnail images in memory.

## Code map

Planned: `apps/web/src/app/` (picker and scroll row).

## Key flows

1. Thumbnails render once, then again after a colour change ends.
2. Hover or focus: live preview, slight grow, neighbours shrink.
3. Object row: arrows, drag, trackpad or wheel.

## Outside calls

None.

## Rules and invariants

No extra WebGL context. One live preview at most. A drag past a few pixels does not select. Arrows
show only where objects are hidden. The hover effect is subtle and not clipped.

## Tests

Unit: drag versus click. Playwright: arrows at both ends, drag, selection.

## Known gaps and decisions

Only the object row scrolls for now.
