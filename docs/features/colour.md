# Colour

Status: Not built. PRD: [5.5](../PRD.md#55-colour). Spec: [5](../TECH_SPEC.md#5-settings). Related: [pickers.md](pickers.md).

## Purpose

Four presets plus hue and strength sliders.

## Data model

`preset`, `hue`, `strength`.

## Code map

Planned: `packages/colour/`, `apps/web/src/app/`.

## Key flows

1. Dragging a slider updates the theme live, also while motion is stopped, with no storage write.
2. Releasing it (the `change` event) saves and rebuilds thumbnails.
3. Picking a preset moves both sliders.

## Outside calls

None.

## Rules and invariants

Brightness is fixed per colour role so contrast holds. Graphite starts at strength 0. The controls sit
in the panel's Object section but apply to the whole app. The Fraser spiral middle tone is its own
role, `#999` at strength 0; its black and white dashes do not follow the theme.

## Tests

Unit: derivation across the full hue and strength range, including the Fraser middle tone at
strength 0.

## Known gaps and decisions

Exact preset values are chosen at build time and approved by the owner.
