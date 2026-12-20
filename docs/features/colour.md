# Colour

Status: Built. PRD: [5.5](../PRD.md#55-colour). Spec: [5](../TECH_SPEC.md#5-settings). Related: [pickers.md](pickers.md), [star-look.md](star-look.md), [backgrounds.md](backgrounds.md), [app-shell.md](app-shell.md).

## Purpose

Four presets plus hue and strength sliders for each of two layers, the object and the background
(the base colour), and, from 0.5.0, per-layer Breathe and Rainbow switches and a colour speed per layer that
move the colour away from the base. The panel itself never takes these colours.

## Data model

Per layer: `objectPreset`, `objectHue`, `objectStrength` and `backgroundPreset`, `backgroundHue`,
`backgroundStrength`. Animation: `breatheObject`, `breatheBackground`, `rainbowObject`,
`rainbowBackground`, `soundPulseObject`, `soundHueObject`, `soundPulseBackground`, `soundHueBackground` (the per-layer sound switches, from 0.7.0), `soundSensitivityObject` and `soundSensitivityBackground` (0.10.0, 0.25 to 2, default 1, see below), `objectColourSpeed` and `backgroundColourSpeed` (each one of `SPEEDS`; a legacy `colourSpeed` is the fallback of both). Runtime: `objectColourHeld`, `backgroundColourHeld` and `colourLayer`
(`object`, `background` or `both`, which layer the Colour section's controls edit; not saved, starts on `both`).
Saves from before 0.5.0 hold one `preset`, `hue` and `strength`: they become the starting value of
both layers and are not written again.

## Code map

- [theme.ts](../../packages/colour/src/theme.ts): `deriveTheme(object, background)`, pure. The
  object roles come from the object colour, the background roles from the background colour.
- [presets.ts](../../packages/colour/src/presets.ts).
- [theme.ts](../../apps/web/src/viewport/theme.ts): the theme as Three.js colours, changed in place.
- [colour-fx.ts](../../apps/web/src/viewport/colour-fx.ts): `ColourFx`, the colour clock and the
  eight shared uniforms (strength, hue, rainbow and sound hue per layer).
  [fx-glsl.ts](../../apps/web/src/viewport/fx-glsl.ts): the `fxApply` GLSL helper.
  [loop.ts](../../apps/web/src/viewport/loop.ts) steps it.
- [panel.ts](../../apps/web/src/app/panel.ts): the colour selector, presets, sliders (the Colour section of the studio; Home has a second "Colour" slider, one hue for both layers, and a "Strength" slider, one strength for both layers, both through `layerPatch('both', ...)`) and the
  Breathe and Rainbow tiles (Effects section) and a Colour speed per layer (Motion section). While a layer's Rainbow is on
  (0.10.0) the Colour for control, the swatches and the Hue slider follow the rules in
  [app-shell.md](app-shell.md): the selector moves a layer with Rainbow on to the other single layer (Both is never chosen for
  it). Nothing greys out for a Rainbow (0.27.1): moving Hue or Home's Colour, or picking a swatch,
  turns that layer's Rainbow off and sets the colour (both layers for Home and Both).
  [styles.css](../../apps/web/src/app/styles.css): the fixed neutral panel colours.

## Key flows

1. The Colour section (Customise, 0.27.0) has an Object | Background | Both selector, in the Colour group, above the
   picker. The presets, Hue and Strength edit the selected layer and show its values; a preset
   shows as pressed while that layer's hue and strength equal its values. With Both, the controls
   show the object's values, any change writes the same values to both layers, and a preset is
   pressed only when both layers equal it. Switching layer saves nothing. While the object is
   hidden the selector shows Background and its Object and Both options are disabled; the earlier
   choice returns when the object is shown (runtime only, nothing is saved). A Rainbow never
   disables the swatches or Hue (0.27.1): moving Hue, or picking a swatch, turns off the Rainbow of the
   layers it edits (the selected layer; both under Both), in the same preview while dragging and the
   same single commit on release. Home's Colour slider does the same for both layers.
   Home's Colour slider is hidden while both rainbows are on (nothing to set) and shows again when either is off (0.27.1).
2. Dragging a slider updates the theme live, also while motion is stopped, with no storage write.
   Releasing it (the `change` event) saves once and marks the thumbnails due again (object thumbnails for the object colour; the
   background colour marks the background thumbnails and the object thumbnails, which stand on its
   darkest tone; Both marks each once). They are redrawn one per frame, see [pickers.md](pickers.md).
3. Picking a preset moves both sliders of the layer, saves, and marks the thumbnails of the edited layer or layers due again.
4. Each frame the loop calls `ColourFx.step(dt, settings)`. Each layer has its own breathe and hue
   clocks, advanced by real `dt` times that layer's effective colour speed
   (`effectiveObjectColourSpeed` or `effectiveBackgroundColourSpeed`: 0 while its hold is set,
   capped at 2x while quality is Low). `animating` is true when either layer moves. Breathe: the layer's strength multiplier is
   `0.45 + 0.55 x (0.5 + 0.5 cos(2 pi t / 8))` while its `breathe` switch is on, otherwise 1, with
   the clock capped at 4x. Rainbow: the hue turn is `t / 60 s`, with the rate capped at 60 degrees a
   second, per layer (`hueObject`, `hueBackground`), used by the layer whose `rainbow` switch is on. Switch changes ease with a time constant of
   1/8 s, so nothing jumps. The loop does not idle while the colour moves or eases.
5. The shaders get the shared uniforms and shift each role colour in HSL, keeping its lightness.
   Object shaders read `strengthObject`, `hueObject`, `rainbowObject` and `soundHueObject`, background
   shaders `strengthBackground`, `hueBackground`, `rainbowBackground` and `soundHueBackground`. `theme.set` is not called. The Mobius ball repaints when its hue has
   moved by 0.002 of a turn. Thumbnails use a `ColourFx` that never steps, so they keep the base
   colour.
6. Reduced motion sets both colour holds and resets the colour to the base colour. Moving a
   layer's Colour speed slider releases only that layer's hold.

7. Sound switches (0.7.0), per layer. The loop fills the colour settings with `listeningObject` and
   `listeningBackground` (fresh audio numbers and that layer's colour not held; a hidden object does not listen), `level`, `bass` and
   `treble`. Sound pulse: while listening, the layer's strength target is multiplied by
   `0.175 + 0.825 x regain(level, g)` (`SOUND_PULSE_DEPTH`, 1.5x the old depth 0.55), where `g` is the layer's own Sound sensitivity
   (`soundSensitivityObject` or `soundSensitivityBackground`, 0.10.0, on top of the global one that
   already scaled `level`); with Breathe also on, the two factors multiply. Sound hue: the target of
   the layer's `soundHueObject` or `soundHueBackground` uniform (in turns) is
   `clamp(regain(treble, g) - regain(bass, g), -1, 1) x 60 degrees`, so bass pulls warmer and treble cooler; it never
   moves faster than 60 degrees a second. Otherwise each eases back to the base. Sound colour
   ignores the Colour speed. `fxApply` adds `soundHue x (1 - rainbow)` to the hue, so a Rainbow
   layer keeps its own hue and Sound pulse still drives its strength. The Mobius ball follows the
   object's sound hue too. `animating` counts a layer whose sound switch is on only while its
   `listening` flag is true, plus the easing back; when the sound stops the values ease to the base,
   `animating` falls to false and the loop sleeps. The `fxApply` early-out also checks the sound hue.

## Outside calls

None.

## Rules and invariants

Brightness is fixed per colour role, only hue and saturation follow the sliders, so contrast holds
at every setting (object tones are lightness 0.84, 0.68, 0.50 and 0.34 against a background of at
most 0.62 before dimming). Graphite starts at strength 0. The Fraser spiral middle tone is its own
background role (lightness 0.6), `#999` at strength 0; its black and white dashes do not follow the
theme. Rainbow lifts a grey theme to a saturation of 0.5, so the rainbow shows at strength 0.
Background rainbow offsets are continuous coordinates, so the hue flows smoothly through the lines, rows
or rings of each background and never steps from block to block ([backgrounds.md](backgrounds.md)).
Object rainbow offsets: along `vPath` (0.8 of a turn) where the shape has a route,
around the centre (one turn) otherwise, along the position in the box for the cube (0.35 of a turn per unit), and along the strip (one turn) for the Mobius strip.
Background offsets are 0.08 of a turn per element index plus the clock. Each Colour speed slider
(Motion section, in its layer's half) shows only while that layer's Breathe or Rainbow switch is on.

The panel never follows the colours. Its accent, text, panel background and face tones are fixed CSS
values in `styles.css` (the Graphite preset at strength 0), and nothing at run time writes a CSS
variable for colour: not Breathe, not Rainbow, not the Hue or Strength settings. The Hue slider
keeps its rainbow track and the Strength slider a fixed grey track. Only the scenes and the
thumbnails show the real colours. Nothing is allocated per frame and nothing is written to storage
in the frame loop.

Each layer's Sound sensitivity slider (Effects section, under its tiles) shows only while
that layer's Sound pulse or Sound hue is on and affects only those two, not the beats, Sound level
or Sound frequency; the layer's colour reads the shared `ColourSettings` copy the loop refills each
frame (`sensitivityObject`, `sensitivityBackground`), so nothing is allocated. `softCurve` lives in
[sound-levels.ts](../../apps/web/src/sound/sound-levels.ts), see [sound.md](sound.md).

Sound pulse and Sound hue only change hue (at most 60 degrees either way) and saturation, slowly,
and keep each role's lightness, so nothing flashes and contrast holds. The Colour speed slider
still shows only while that layer's Breathe or Rainbow is on, not for the sound switches. See
[sound.md](sound.md).

## Tests

Present: Vitest in `packages/colour/src/*.test.ts` (`pnpm test`): derivation across the full hue
and strength range, including the Fraser middle tone at strength 0, the object roles following the
object colour and the background roles the background colour, contrast, the presets, and the colour
animation maths in `fx.ts`. The migration from one saved colour to two is tested in
`packages/schema/src/settings.test.ts`.

Planned: the colour clock (per-layer
Breathe range and period, hue rate cap, frozen at 0, easing ends); Playwright switches the colour
layer, toggles Breathe, both Rainbows and both Colour speed sliders without console errors, and reads
the panel accent twice while Rainbow runs. Tests are not written yet (deferred by the owner).

Planned (sound): Sound pulse strength range and its product with Breathe, Sound hue shift range and
sign, the 60 degrees a second limit, the rest at the base colour without audio, a held layer not
moving, the Rainbow layer ignoring the sound hue, animating only while listening. Not written yet.

## Known gaps and decisions

- PLACEHOLDER(owner): preset values: midnight hue 225 strength 55, ember 18 and 75, lagoon 185 and
  65, graphite 220 and 0 (graphite strength is 0 as specified). To be approved by the owner.
- Decision: Breathe is capped at 4x (one cycle in 2 s) to stay well inside the flash rule, while the
  hue follows the speed up to 8x (48 degrees a second).
- Decision: the panel is one fixed neutral grey and never follows the colours (owner feedback on
  0.5.0). Thumbnails keep the base colour of their layer.
- Decision: the `colourMode` setting is gone, replaced by `breatheObject` and `breatheBackground`.
  Release 0.7.0 adds sound colour as four per-layer switches (`soundPulseObject`, `soundHueObject`,
  `soundPulseBackground`, `soundHueBackground`) next to Breathe and Rainbow, not as modes.
- PLACEHOLDER(owner): background dim amount, one constant `BACKGROUND_DIM` (0.55) in `theme.ts`,
  mixing pattern colours towards the darkest background tone.
