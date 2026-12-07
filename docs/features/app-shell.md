# App shell and menu

Status: Built. PRD: [5.1](../PRD.md#51-layout-and-menu). Spec: [10](../TECH_SPEC.md#10-front-end). Related: [pickers.md](pickers.md), [settings.md](settings.md), [wake-lock-and-fullscreen.md](wake-lock-and-fullscreen.md).

## Purpose

The full-screen view, the burger button, the panel it expands into, the object's position beside the
open panel, plus launch scripts and the [homebase.json](../../homebase.json) that lets
[HomeBase](https://github.com/ATP-MiNTo/Homebase) list, update and start the app.

## Data model

`autoHide`, `objectSpeed`, `backgroundSpeed`, `spin`, `size`, `hidden` from settings. Whether the
panel is open, and the reduced-motion holds on each layer, are runtime state in
[state.ts](../../apps/web/src/store/state.ts).

[homebase.json](../../homebase.json): HomeBase app protocol 1, id `illusion` (opens at
`http://illusion.localhost:4300` through HomeBase), branch `main`, the start command for macOS and
Linux (`sh scripts/start.sh`) and for Windows (`cmd /c scripts\start.cmd`), health path `/`, Node 22
and pnpm 10. Never change the id: the address, and with it the saved settings, change with it.

## Code map

- [app.ts](../../apps/web/src/app/app.ts): wires store, renderer, loop, panel and services; Esc and
  outside click; theme variables; reduced-motion query.
- [panel.ts](../../apps/web/src/app/panel.ts): the burger button and the panel, in PRD order.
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
5. A motion slider sets that layer's speed; 0 freezes it.
6. The Rotation button switches `spin` and shows the direction.
7. The fullscreen button in the header enters or leaves fullscreen.
8. With auto-hide on, 3 s without movement fades the burger button; movement or focus restores it.
   One timer, re-armed from the last activity time, not one per event.
9. `scripts/start.*` check Node 22 and pnpm, install and build only when a hash of the sources
   changed (kept in `.start-cache`), serve the build on `127.0.0.1` with a strict port, and open the
   browser. Options `--port N` and `--no-browser`. pnpm runs without a shell
   (Node runs `npm_execpath`); only without it on Windows is `pnpm.cmd` used, with fixed arguments.
10. HomeBase runs the start command from `homebase.json` with `--port N --no-browser`, after its own
    `git fetch` (the scripts never run git), and opens the app itself. Its proxy sends
    `Host: 127.0.0.1:N`, which Vite and the system helper's Host check both accept.

## Outside calls

None.

## Rules and invariants

The panel order is exactly that of [PRD 5.1](../PRD.md#51-layout-and-menu). Closed panel controls
are not focusable. The panel scrolls when the window is short. The Rotation button is disabled for
objects that do not spin. The interval label and slider show only when quality is Auto; the saved
interval still applies in manual modes. The background stays full window when the object moves. Icon
buttons have accessible names. With reduce motion on, skip the panel transition, move the object
without one, keep the logo still, and start both layers stopped as in [TECH_SPEC section
10](../TECH_SPEC.md#10-front-end). The object is placed from CSS pixels; `size` changes move it
without a transition.

## Tests

Planned: Playwright for open, close by each route, control order, keyboard use, show and hide,
motion sliders, rotation button enabled and disabled, object position open and closed, reduced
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
