# Pickers

Status: Built. PRD: [5.4](../PRD.md#54-pickers). Spec: [7](../TECH_SPEC.md#7-objects-and-rendering). Related: [objects.md](objects.md), [backgrounds.md](backgrounds.md).

## Purpose

Choose an object from a one-line scrolling row and a background from a two-line grid, with 3D
thumbnails.

## Data model

Reads both registries. Cached thumbnail images (data URLs) in memory.

## Code map

- [pickers.ts](../../apps/web/src/app/pickers.ts): the object row (arrows, drag, wheel) and the
  background grid.
- [thumbnails.ts](../../apps/web/src/viewport/thumbnails.ts): thumbnail render, cache and the one
  live preview.

## Key flows

1. Thumbnails render once, when the panel first opens, then again after a colour change ends (a
   slider release or a preset click), for the kind whose colour changed only: object thumbnails use
   the object colour and background thumbnails the background colour. If the panel is closed then, they rebuild on the next open.
2. Hover or keyboard focus: a live preview of that tile only, a slight grow, neighbours shrink.
3. Object row: arrows, cursor drag, trackpad or wheel. Selection and focus scroll into view.
4. A rebuilt thumbnail is drawn into one 144 by 108 render target on the main renderer, read into
   one reused buffer, and either cached as a PNG data URL or put into the tile's canvas.

## Outside calls

None.

## Rules and invariants

No extra WebGL context. One live preview at most, redrawn at 30 per second at most from
accumulated real time (the pixel readback stalls the GPU), and it reuses one buffer, so a preview
frame allocates nothing. A drag past 4 px does not select. Arrows show only where objects are hidden. The
hover effect is subtle and not clipped (the row has padding for it). The preview time is real time,
not the layer's speed. Objects and backgrounds created for a thumbnail are disposed after it.

## Tests

Planned: unit for drag versus click. Playwright: arrows at both ends, drag, selection. Tests are not
written yet (deferred by the owner).

## Known gaps and decisions

Only the object row scrolls for now. Thumbnails are rebuilt only after a colour change ends, not
during a drag, so tiles can lag behind the colour for a moment.
