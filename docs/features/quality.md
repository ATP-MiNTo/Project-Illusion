# Quality

Status: Not built. PRD: [5.6](../PRD.md#56-quality). Spec: [6](../TECH_SPEC.md#6-quality-logic). Related: [system-helper.md](system-helper.md).

## Purpose

Manual levels or Auto, which lowers resource use when the computer is busy.

## Data model

`quality`, `interval`. The level in use is runtime state. The panel shows the current quality beside
the "Quality" label and the current interval beside the "Update interval" label.

## Code map

Planned: `packages/quality/`, `apps/web/src/quality/`.

## Key flows

1. Frame samples and readings feed the governor.
2. A level change adjusts frame cap, render scale and detail.
3. Power state greys or restores Max. Manual Max is allowed only on mains. On battery or unknown
   power it runs High and shows why, and returns to Max when mains is confirmed.

## Outside calls

`GET /api/system` once per interval.

## Rules and invariants

See TECH_SPEC section 6. Frame samples are ignored while both motion speeds are 0. The interval
slider shows only in Auto, but the page polls at the saved `interval` in every mode, manual
included. The quality slider skips a greyed Max by pointer and keyboard.

## Tests

Unit: every threshold, hysteresis, back-off, power rules, no oscillation, samples ignored
when both speeds are 0. Playwright with a fake helper.

## Known gaps and decisions

CPU and memory limits are proposed values. The frame-timing recovery times are also proposed.
