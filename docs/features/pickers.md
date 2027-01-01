# Pickers

Status: Built. PRD: [5.4](../PRD.md#54-pickers). Spec: [7](../TECH_SPEC.md#7-objects-and-rendering). Related: [objects.md](objects.md), [backgrounds.md](backgrounds.md), [rich-effects.md](rich-effects.md).

## Purpose

Choose an object from a grid of six columns (three in a narrow window; your own objects wrap below
the built-in ones) and a background from a grid of four, with 3D
thumbnails.

## Data model

Reads both registries. One small canvas per tile, owned by `Thumbnails`, holds the latest image (pixels bottom row first, shown with a CSS flip). No data URLs and no image encoding.

## Code map

- [pickers.ts](../../apps/web/src/app/pickers.ts): the object and background grids.
- Both are on the Look page ([settings-overlay.md](settings-overlay.md)); the object grid keeps its radiogroup name "Object" and the tile `data-id`. The Home cards use the `look` tile kind of the same `Thumbnails`, asked for only while Home shows.
- [thumbnails.ts](../../apps/web/src/viewport/thumbnails.ts): thumbnail render, cache and the one
  live preview.

## Key flows

1. Thumbnails render when the panel first opens and the Look page first shows, then again after a colour change ends (a slider
   release or a preset click). A colour change only marks tiles due: each joins a queue once, keeps
   its old image, and is drawn one per animation frame while the panel is open (the frame loop's
   preview hook runs the queue; nothing else runs a timer or a frame). Each finished tile updates its
   own canvas only. The queue is not drained while the panel's opening transition runs: it starts at
   the panel's `transitionend` (the clip-path, 320 ms) or after a 400 ms timer where that never fires
   (reduced motion, a hidden tab), so a draw that compiles a shader cannot stall the slide. An object colour change marks the object tiles;
   a background colour change marks the background tiles and the object tiles too, because object
   tiles stand on the darkest background colour; Both marks each tile once. If the panel is closed
   the queue waits for the next open. No tile is drawn while a live preview runs or the graphics
   context is lost.
2. Hover or keyboard focus: a live preview of that tile only, a slight grow, neighbours shrink.
   Since 0.28.0 the Home preset cards use the same machinery: `Thumbnails.startLookPreview(look, canvas)` plays a whole look (its background and object in its own colours, speeds, spin and direction; no effects) in a canvas over the card's picture; see [app-shell.md](app-shell.md).
3. Both grids: click, or the arrow keys.
4. A thumbnail is drawn into one 288 by 216 (twice the size a tile shows at, so a 2x screen is sharp) render target on the main renderer, read into one
   Backgrounds are drawn as a scaled-down piece of the screen (0.28.0): `setSize(720, 540, 288/720)`, so the pattern keeps readable proportions instead of looking zoomed or tiny. A look tile or preview of a look with `rainbowObject` or `rainbowBackground` draws that layer in rainbow: the shared thumbnail `ColourFx` uniforms (rainbow 1, a hue clock) are set for the draw only and put back at once; the live preview advances the hue clocks at the look's colour speeds (`advanceHue`). Picker tiles keep the base colour.
   reused buffer and put straight into the tile's canvas with `putImageData` (no PNG, no `<img>`,
   no flatten canvas). The canvas keeps the pixels bottom row first and `.tile-image` flips it with
   CSS, like the live preview. The canvas is `aria-hidden`; the button's `aria-label` names the tile.
5. Each tile has one object or background instance, made on first use and kept for the session, so
   its shader program is built once. Drawing and the live preview both use it. Before each draw and
   each preview it is put back to the state of a new instance (a background at 0.17 of its loop,
   an object at rest: `ObjectInstance.restPose`, then its effects re-synced with `syncEffects`), so a tile looks the same
   whether or not a preview ran.
6. Warm-up (0.18.0): `Thumbnails.warmUp()` runs once after the loop starts. In idle time
   (`requestIdleCallback` with a 2 s timeout, or a 150 ms timer where it is missing) it makes one
   tile's instance, puts it in the thumbnail scene and calls `renderer.compileAsync`, which starts
   the shader programs (in parallel with `KHR_parallel_shader_compile` where it exists), then
   takes it out. The next step is scheduled only when that compile is ready, so there is one step at
   a time. It waits while the tab is hidden, skips tiles that already have an instance, does no
   drawing and no readback, stops when every instance exists or the context is lost, and starts
   again from the first tile after a context restore. The first panel open then only draws.

7. Your own objects ([your-object.md](your-object.md)) have a tile each after the built-in ones, in
   the order added, added, removed and renamed live without rebuilding the others. Their tiles have
   the right-click menu. A changed model disposes its one instance and draws again only its tile and
   the looks that use it (`Thumbnails.modelsChanged`). The warm-up includes every ready model.

## Outside calls

None.

## Rules and invariants

No extra WebGL context. One live preview at most, redrawn at 30 per second at most from
accumulated real time (the pixel readback stalls the GPU), and it reuses one buffer, so a preview
frame allocates nothing. The
hover effect is subtle and not clipped (the row has padding for it). The preview time is real time,
not the layer's speed. Tile instances are disposed with the app, and when the graphics context is
restored (the instances are made again when next needed, and every requested tile is queued to be drawn again). The trade is
a little memory held for the 14 instances (6 objects, 8 backgrounds) against a shader rebuild on every draw and hover.

Picker tiles show the plain background and never a finish. A preset card whose look has Enchant, on a
background that supports it, has one more instance per such background (made only when needed, never
in the warm-up): it draws through the `draw` hook at tile size, with the light version, far fewer
particles and small targets, which are freed after each still.

**Redraw rules (1.0.3).** Tile canvases use a CPU-backed 2D context (`willReadFrequently`), because an accelerated 2D canvas can lose its pixels (a hidden or occluded window, a device reset) and a tile is written once and read rarely. A tile is drawn again, one per frame, when: a colour change ends (`invalidate`); the canvas fires `contextrestored` (a lost 2D context; the entry is marked undrawn and queued if requested, and a look tile keeps its look); the WebGL context is restored (`Thumbnails.contextRestored` calls `redrawAll`, which marks every requested tile undrawn and queues it once, look tiles included); or, in the settings window, the Look or Presets page is shown or the window regains focus or visibility while on one (`LazyThumbs.redrawAll`). The old image stays until the new one is ready. `LazyThumbs` clears its `failed` flag when the renderer is released and on `redrawAll`, so a renderer that failed to start is tried again on the next request. Playwright (`e2e/settings-window.spec.ts`): the Look tiles are drawn again after their pixels are cleared and the window gets focus.

## Tests

Playwright (`e2e/pickers.spec.ts`, own describe with `reducedMotion: 'no-preference'`): hovering a Scene tile in Customise changes its live canvas over time.
Planned: Playwright for the arrow keys. Not written yet.

## Known gaps and decisions

Thumbnails are redrawn only after a colour change ends, not
during a drag, and one per frame, so tiles lag behind the colour for a moment (up to 17 frames).
