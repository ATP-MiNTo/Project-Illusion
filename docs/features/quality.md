# Quality

Status: Built. PRD: [5.6](../PRD.md#56-quality). Spec: [6](../TECH_SPEC.md#6-quality-logic). Related: [system-helper.md](system-helper.md).

## Purpose

Manual levels or Auto, which lowers resource use when the computer is busy.

## Data model

`quality`, `interval`. The level in use, power, CPU and memory are runtime state. The panel shows the
current quality beside the "Quality" label and the current interval beside the "Update interval"
label.

## Code map

- [governor.ts](../../packages/quality/src/governor.ts) and [levels.ts](../../packages/quality/src/levels.ts):
  the pure logic and the limits.
- [controller.ts](../../apps/web/src/quality/controller.ts): applies a level to the viewport, loop
  and backgrounds, and feeds the Compute Pressure state in.
- [system-poller.ts](../../apps/web/src/quality/system-poller.ts): the reading chain.
- The quality and interval sliders are in [panel.ts](../../apps/web/src/app/panel.ts).

## Key flows

1. Frame samples and readings feed the governor.
2. A level change adjusts frame cap, pixel ratio and render scale, and background detail (in
   `controller.ts`, only when the level changes).
3. Power state greys or restores Max. Manual Max is allowed only on mains. On battery or unknown
   power it runs High and shows why, and returns to Max when mains is confirmed. A machine without
   a battery counts as mains.
4. The quality slider skips a greyed Max by remapping the input value in the direction of travel,
   for pointer and keyboard alike.
5. While the level in use is Low, the effective motion speed of each layer is the lesser of the
   saved speed and 2x (`effectiveObjectSpeed` and `effectiveBackgroundSpeed` in the store). The
   saved speed is untouched and applies again when the level leaves Low. The motion sliders grey
   the 4x and 8x stops and show a note; see [app-shell.md](app-shell.md).
6. The page polls `/api/system` once per saved interval in every mode. One reading is chained after
   the last one finishes (`setTimeout`, never overlapping), it pauses while the tab is hidden, and a
   return to the tab reads at once only when a full interval has passed since the last reading
   finished, otherwise it waits the rest. A Battery Status API event asks for a reading through the same chain.

6. Sound (0.7.0): while the level in use is Low (manual Low, or Auto dropping to Low) the sound stream
   is aborted and the helper stops capturing; the status line says "Paused at Low quality" and, from 0.10.0, every sound control is greyed out
   (display only, saved values untouched). It
   resumes when the level leaves Low. See [sound.md](sound.md).

## Outside calls

`GET /api/system` once per interval.

## Rules and invariants

See TECH_SPEC section 6. Frame samples are ignored while both motion speeds are 0 (reduced motion
counts as speed 0), while hidden, and for 2 s after a resize, tab return or level change. The
interval slider shows only in Auto, but the page polls at the saved `interval` in every mode, manual
included. A frame sample is the time between rendered frames; overload is a frame over 1.5 times the
level's budget (55 fps for Max). Frame-driven lowering never goes below Low (the offset is capped and re-clamped when readings lower
the level), so recovery takes one calm period per step actually taken. The governor is a plain mutable class with no allocation per frame
and takes time as an argument.

## Tests

Planned: unit for every threshold, hysteresis, back-off, power rules, no oscillation, samples
ignored when both speeds are 0. Playwright with a fake helper. Tests are not written yet (deferred
by the owner).

## Known gaps and decisions

- CPU and memory limits are proposed values. The frame-timing recovery times are also proposed.
- Level parameters: Max has no cap, native pixel ratio, detail 3. High 60 fps, ratio up to 2. Medium
  30 fps, ratio up to 1.5, scale 0.85. Low 20 fps, ratio 1, scale 0.7.
- A lift of the frame limit counts as failed when overload returns within 15 s; the wait then
  doubles, up to 16 minutes.
