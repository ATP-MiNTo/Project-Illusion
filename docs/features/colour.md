# Colour

Status: Built. PRD: [5.5](../PRD.md#55-colour). Spec: [5](../TECH_SPEC.md#5-settings). Related: [pickers.md](pickers.md).

## Purpose

Four presets plus hue and strength sliders.

## Data model

`preset`, `hue`, `strength`.

## Code map

- [theme.ts](../../packages/colour/src/theme.ts): `deriveTheme(hue, strength)`, pure.
- [presets.ts](../../packages/colour/src/presets.ts).
- [theme.ts](../../apps/web/src/viewport/theme.ts): the theme as Three.js colours, changed in place.
- [app.ts](../../apps/web/src/app/app.ts) sets the CSS variables, and
  [panel.ts](../../apps/web/src/app/panel.ts) has the controls.

## Key flows

1. Dragging a slider updates the theme live, also while motion is stopped, with no storage write.
2. Releasing it (the `change` event) saves and rebuilds thumbnails.
3. Picking a preset moves both sliders, saves, and rebuilds thumbnails. A preset button shows as
   pressed while hue and strength equal its values.

## Outside calls

None.

## Rules and invariants

Brightness is fixed per colour role, only hue and saturation follow the sliders, so contrast holds
at every setting (object tones are lightness 0.84, 0.68, 0.50 and 0.34 against a background of at
most 0.62 before dimming). Graphite starts at strength 0. The controls sit in the panel's Object
section but apply to the whole app. The Fraser spiral middle tone is its own role (lightness 0.6),
`#999` at strength 0; its black and white dashes do not follow the theme.

## Tests

Planned: unit for derivation across the full hue and strength range, including the Fraser middle tone
at strength 0. Tests are not written yet (deferred by the owner).

## Known gaps and decisions

- PLACEHOLDER(owner): preset values: midnight hue 225 strength 55, ember 18 and 75, lagoon 185 and
  65, graphite 220 and 0 (graphite strength is 0 as specified). To be approved by the owner.
- PLACEHOLDER(owner): background dim amount, one constant `BACKGROUND_DIM` (0.55) in `theme.ts`,
  mixing pattern colours towards the darkest background tone.
