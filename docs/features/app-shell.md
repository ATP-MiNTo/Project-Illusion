# App shell and menu

Status: Not built. PRD: [5.1](../PRD.md#51-layout-and-menu). Spec: [10](../TECH_SPEC.md#10-front-end). Related: [pickers.md](pickers.md), [settings.md](settings.md).

## Purpose

The full-screen view, the burger button, the panel it expands into, the object's position beside the
open panel, plus launch scripts.

## Data model

`autoHide`, `objectSpeed`, `backgroundSpeed`, `spin`, `size`, `hidden` from settings. Whether the
panel is open is runtime state.

## Code map

Planned: `apps/web/src/app/`, `scripts/start.sh`, `start.command`, `start.cmd`.

## Key flows

1. M2 lays out the whole panel in its fixed order. Rows whose features are not built yet are
   disabled placeholders until their milestone: object picker (M3), background picker (M4), size,
   colour, motion, rotation, hide and auto-hide (M5), Performance and CPU and memory figures (M6).
   Placeholders are real disabled controls or plain text, with accessible names. They do nothing and
   save nothing.
2. Click the burger button: the panel expands from it with a transition, and the object moves to the
   centre of the uncovered part of the window with a matching transition.
3. Esc, outside click or the close button "X" closes it, returns focus to the burger button, and the
   object moves back to the window centre.
4. Show or hide: the eye-with-slash button on the "Object" row hides the object; while hidden the
   button shows a plain eye that reveals it.
5. Moving a motion slider sets that layer's speed; 0 freezes it.
6. The Rotation button switches `spin` between clockwise and counter-clockwise and shows the current
   direction.
7. The fullscreen icon button in the header enters or leaves fullscreen.
8. With auto-hide on, 3 s without movement fades the burger button; movement or focus restores it.

## Outside calls

None.

## Rules and invariants

The panel order is exactly that of [PRD 5.1](../PRD.md#51-layout-and-menu). Closed panel controls
are not focusable. The panel scrolls when the window is short. The Rotation button is disabled for
objects that do not spin. The interval label and slider show only when quality is Auto; the saved
interval still applies in manual modes. The background stays full window when the object moves. Icon
buttons have accessible names. With reduce motion on, skip the panel transition, move the object
without one, keep the logo still, and start both layers stopped as in [TECH_SPEC section
10](../TECH_SPEC.md#10-front-end).

## Tests

Playwright: open, close by each route, control order, keyboard use, show and hide, motion sliders,
rotation button enabled and disabled, object position open and closed, reduced motion, auto-hide.

## Known gaps and decisions

- Assumption: where the object at the chosen size does not fit the uncovered area, it is shrunk to
  fit while the panel is open. The saved size does not change.
- A window so narrow that the panel leaves almost no uncovered area is not designed for.
- Assumption: the header logo is not controlled by the motion sliders.
