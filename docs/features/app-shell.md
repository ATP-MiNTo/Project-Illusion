# App shell and menu

Status: Built. PRD: [5.1](../PRD.md#51-layout-and-menu). Spec: [10](../TECH_SPEC.md#10-front-end). Related: [pickers.md](pickers.md), [settings.md](settings.md), [wake-lock-and-fullscreen.md](wake-lock-and-fullscreen.md).

## Purpose

The full-screen view, the burger button, the panel it expands into, the object's position beside the
open panel, plus launch scripts.

## Data model

`autoHide`, `objectSpeed`, `backgroundSpeed`, `spin`, `backgroundDirection`, `cursorReactions`,
`keyboardReactions`, `size`, `hidden` from settings. Whether the panel is open, which page it shows
(`page`: `shapes` or `motion`, not saved, `shapes` on every load), and the reduced-motion holds on
each layer, are runtime state in
[state.ts](../../apps/web/src/store/state.ts).

## Code map

- [app.ts](../../apps/web/src/app/app.ts): wires store, renderer, loop, panel and services; Esc and
  outside click; theme variables; reduced-motion query.
- [panel.ts](../../apps/web/src/app/panel.ts): the burger button and the two-page panel, in PRD order.
- [sliders.ts](../../apps/web/src/app/sliders.ts), [dom.ts](../../apps/web/src/app/dom.ts): native
  range sliders with stops, DOM and icon helpers. No `innerHTML`.
- [layout.ts](../../apps/web/src/app/layout.ts): where the object goes, closed and open.
- [placement.ts](../../apps/web/src/viewport/placement.ts): the object's move, with the panel's easing.
- [auto-hide.ts](../../apps/web/src/app/auto-hide.ts), [styles.css](../../apps/web/src/app/styles.css).
- Launch: [start.mjs](../../scripts/start.mjs) with [start.sh](../../scripts/start.sh),
  [start.command](../../scripts/start.command) and [start.cmd](../../scripts/start.cmd).

## Key flows

1. The whole panel is live. Every row works; there are no disabled placeholder rows (owner decision:
   M1 to M6 were built together). The real disabled states remain: Rotation for objects that do not
   spin, Max when power is not mains, interval rows hidden unless quality is Auto.
2. Click the burger button: the panel expands from it (a `clip-path` transition) and the object
   moves to the centre of the uncovered part of the window with the same easing and duration
   (320 ms, `cubic-bezier(0.2, 0.8, 0.2, 1)`).
3. Esc, outside click or the close button "X" closes it, returns focus to the burger button, and the
   object moves back to the window centre. The closed panel is `inert`, so its controls cannot take
   focus.
4. The eye button on the "Object" row hides the object (eye with a slash) or reveals it (plain eye).
5. The chevron button in the page row swaps the page. The old page gets `hidden`, the other page is
   shown and plays a short CSS slide in (transform and opacity only), and the same button turns half
   a turn (CSS transition, `--dur` and `--ease`) with its name changing between "Show motion and
   effects" and "Show shapes and colour". Focus stays on the button. The page is kept when the
   panel closes and reopens, and the object picker is laid out again when page 1 becomes visible.
6. Page 2 motion sliders have 11 index-based steps (0 to 8x). A motion slider sets that layer's
   speed; 0 freezes it. While quality is Low, the 4x and 8x stops are greyed and cannot be chosen,
   the slider shows the held 2x and a note appears when the saved speed is above 2x.
7. The Rotation button switches `spin` and shows the direction. The Direction button switches
   `backgroundDirection`; its text comes from the active background (see
   [backgrounds.md](backgrounds.md)) and it is disabled for the warped grid. The Cursor and Keyboard
   switches save `cursorReactions` and `keyboardReactions`.
8. The fullscreen button in the header enters or leaves fullscreen.
9. With auto-hide on, 3 s without movement fades the burger button; movement or focus restores it.
   One timer, re-armed from the last activity time, not one per event.
10. `scripts/start.*` check Node 22 and pnpm, install and build only when a hash of the sources
   changed (kept in `.start-cache`), serve the build on `127.0.0.1` with a strict port, and open the
   browser. Options `--port N` and `--no-browser`. pnpm runs without a shell
   (Node runs `npm_execpath`); only without it on Windows is `pnpm.cmd` used, with fixed arguments.

## Outside calls

None.

## Rules and invariants

The panel order is exactly that of [PRD 5.1](../PRD.md#51-layout-and-menu). The header, page row and
bottom (auto-hide and footer) are shared by both pages. Closed panel controls are not focusable.
The page is runtime state and is not saved. The panel scrolls when the window is short. The Rotation button is disabled for
objects that do not spin. The interval label and slider show only when quality is Auto; the saved
interval still applies in manual modes. The background stays full window when the object moves. Icon
buttons have accessible names. With reduce motion on, skip the panel transition, swap pages instantly without
turning the chevron, move the object without a transition, keep the logo still, and start both layers stopped as in [TECH_SPEC section
10](../TECH_SPEC.md#10-front-end). The object is placed from CSS pixels; `size` changes move it
without a transition.

## Tests

Planned: Playwright for open, close by each route, control order on both pages, page swap (title,
chevron name, focus kept, page kept across close and reopen, reset on reload, instant with reduced
motion), keyboard use, show and hide, motion sliders including 4x and 8x and the Low hold (greyed
stops, note, saved speed kept), rotation button enabled and disabled, direction button labels per
background and disabled on the warped grid, reaction switches, object position open and closed, reduced
motion, auto-hide. Tests are not written yet (deferred by the owner).

## Known gaps and decisions

- Assumption: where the object at the chosen size does not fit the uncovered area, it is shrunk to
  fit while the panel is open. The saved size does not change.
- A window so narrow that the panel leaves almost no uncovered area is not designed for.
- Assumption: the header logo is not controlled by the motion sliders. It is the triangle from
  `packages/geometry`, drawn as inline SVG with a CSS spin, so it needs no second graphics context.
- Decision: the object's radius at size 1 is 30% of the window's shorter side, and it keeps a 24 px
  margin from the panel and the window edge.
- Decision: the size slider step is 0.05.
- Auto-hide does not fade the button while it has keyboard focus.
