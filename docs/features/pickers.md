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

1. Thumbnails render when the panel first opens, then again after a colour change ends (a slider
   release or a preset click). A colour change only marks tiles due: each joins a queue once, keeps
   its old image, and is drawn one per animation frame while the panel is open (the frame loop's
   preview hook runs the queue; nothing else runs a timer or a frame). Each finished tile updates its
   own image only, and only when the image changed. An object colour change marks the object tiles;
   a background colour change marks the background tiles and the object tiles too, because object
   tiles stand on the darkest background colour; Both marks each tile once. If the panel is closed
   the queue waits for the next open. No tile is drawn while a live preview runs or the graphics
   context is lost.
2. Hover or keyboard focus: a live preview of that tile only, a slight grow, neighbours shrink.
3. Object row: arrows, cursor drag, trackpad or wheel. Selection and focus scroll into view.
4. A thumbnail is drawn into one 144 by 108 render target on the main renderer, read into one
   reused buffer, and either cached as a PNG data URL or put into the tile's canvas.
5. Each tile has one object or background instance, made on first use and kept for the session, so
   its shader program is built once. Drawing and the live preview both use it. Before each draw and
   each preview it is put back to the state of a new instance (a background at 0.17 of its loop,
   an object at rest: `ObjectInstance.restPose`, then the current theme), so a tile looks the same
   whether or not a preview ran.

## Outside calls

None.

## Rules and invariants

No extra WebGL context. One live preview at most, redrawn at 30 per second at most from
accumulated real time (the pixel readback stalls the GPU), and it reuses one buffer, so a preview
frame allocates nothing. A drag past 4 px does not select. Arrows show only where objects are hidden. The
hover effect is subtle and not clipped (the row has padding for it). The preview time is real time,
not the layer's speed. Tile instances are disposed with the app, and when the graphics context is
restored (images already drawn stay; the instances are made again when next needed). The trade is
a little memory held for the 14 instances against a shader rebuild on every draw and hover.

## Tests

Planned: unit for drag versus click. Playwright: arrows at both ends, drag, selection. Tests are not
written yet (deferred by the owner).

## Known gaps and decisions

Only the object row scrolls for now. Thumbnails are redrawn only after a colour change ends, not
during a drag, and one per frame, so tiles lag behind the colour for a moment (up to 14 frames).
