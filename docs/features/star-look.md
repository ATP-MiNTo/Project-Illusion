# White dwarf and Gravity

Status: Built. PRD: [5.2](../PRD.md#52-objects). Spec: [7](../TECH_SPEC.md#7-objects-and-rendering). Related: [objects.md](objects.md), [colour.md](colour.md), [backgrounds.md](backgrounds.md), [quality.md](quality.md).

The file keeps its name `star-look.md` from 0.5.0, when the effects were first built as one star
look.

## Purpose

Two independent object effects. White dwarf makes any object look like a white dwarf star: light
faces and a soft bluish-white halo. Gravity bends the background round the object's own shape, as
if the object pulled on the light.

## Data model

Settings `whiteDwarf` and `gravity`, both boolean, default false. Runtime, in `StarFx`
([star-fx.ts](../../apps/web/src/objects/star-fx.ts)): the two switches, the detail level, and three
eased uniforms from 0 to 1: `face` (light faces), `halo` and `bend` (Gravity). The detail level
comes from the quality level (3 Max, 2 High, 1 Medium, 0 Low). `GravityField`
([gravity.ts](../../apps/web/src/viewport/gravity.ts)) holds the uniforms the backgrounds read: the
silhouette texture, the object's centre, radius and strength in drawing pixels, and the cosine and
sine of its angle.

## Code map

- [star-fx.ts](../../apps/web/src/objects/star-fx.ts): `StarFx`, the eased values and targets.
- [star-pieces.ts](../../apps/web/src/objects/star-pieces.ts): `StarPieces`, the halo quad behind
  one object.
- [shape-object.ts](../../apps/web/src/objects/shape-object.ts) and
  [mobius-object.ts](../../apps/web/src/objects/mobius-object.ts) and
  [cube-object.ts](../../apps/web/src/objects/cube-object.ts): bake the wide silhouette the first
  time it is needed (halo or Gravity), rebake it on a restored context, report their angle and bob
  (`pose`), dispose everything.
- [shape-mesh.ts](../../apps/web/src/objects/shape-mesh.ts) and the Mobius strip shader: the light
  faces, through the `fxApply` helper in [fx-glsl.ts](../../apps/web/src/viewport/fx-glsl.ts).
- [shadow.ts](../../apps/web/src/objects/shadow.ts): `bakeWide` and `makeWideTarget`, the wide blur.
  Both bakes draw the silhouette into one antialiased 512 px target (up to 4 samples, made once)
  and the first blur pass reads it, so an outline moves by sub-texels and the Gravity slope has no
  steps as the cube turns.
- [stage.ts](../../apps/web/src/viewport/stage.ts): owns `StarFx` and the live `GravityField`, steps
  the effects, hands the silhouette texture to the backgrounds and places the field every drawn
  frame. [base.ts](../../apps/web/src/backgrounds/base.ts): the Gravity uniforms and `bendPos()`.
- [panel.ts](../../apps/web/src/app/panel.ts): the "White dwarf" and "Gravity" switches in the
  Object group on page 2.

## Key flows

1. Each switch saves its setting; the stage tells `StarFx`, which eases its values to the new
   targets in about a second and a half. The loop does not idle while it eases.
2. White dwarf: `face` moves the four face tones to lightness 0.97, 0.9, 0.8 and 0.66, with the
   saturation scaled to 0.75 so the object's hue and strength still tint them. `halo` adds a soft
   bluish-white glow behind the body, drawn additively from the mask.
3. A star casts no dark shadow: every object's drop shadow shader reads the `halo` uniform (shared
   by reference, so nothing is written per frame) and its opacity is the base opacity times
   `1 - halo`. It fades out as the halo fades in and back when White dwarf goes off.
4. The mask is the object's silhouette blurred wide, baked once into its own 256 px render target
   (half floats where the card can draw to them) the first time the halo or Gravity needs it, and
   baked again after a lost graphics context. The blur spread is about 0.2 object units, so the
   field reaches about half an object radius past the outline. The Mobius strip has no fixed
   outline, so its halo mask is a soft disc computed in the shader (`1 - smoothstep(0.3, 0.95, r)`, r in object
   units) with a lower peak (0.3, the `HALO_PEAK` define, set once at construction) than the baked mask's 0.6, so it
   is as dim as the cube's glow. The cube's halo mask is baked from a
   solid box of the frame's outer size (not the bar outline), so the glow fills the openings; its
   Gravity field stays the bar outline, so Gravity still bends round the bars. Each is made and
   baked only when its effect first needs it. The cube rebakes the Gravity field every frame while it
   turns and the bend shows, and the halo field every 1.5 degrees while the halo shows; at 0 they are
   left alone and baked once when they return.
5. Gravity: while the switch is on at detail 2 or more (High, Max) and the object shows, `bend`
   eases to 1. The stage gives every background the object's silhouette texture, and each frame
   places the field: centre (placement plus the bob times the radius), radius, strength and the
   object's angle (read from the object, never allocated). In `bendPos()` a pixel outside the
   texture's box, or with strength 0, is left alone. Otherwise it is turned into object space,
   the field's slope is taken with 4 taps, and the position moves toward the shape along that
   slope, fading to 0 at the field's edge. The pull is largest at the outline, so a triangle and a
   square bend a pattern differently, and a spinning shape drags the bend round with it.
6. The Mobius strip tumbles in 3D, so its outline is never the same twice. Its Gravity field is a
   baked disc of radius 0.9 (documented circle fallback).
7. At Medium and Low `bend` fades out; it also fades out while the object is hidden. Reduced motion
   freezes the object, so the angle and bob it reports freeze too.
8. Choosing another object, or switching an effect off, disposes nothing that is still in use; a
   changed object disposes every geometry, material and render target its pieces made.

## Outside calls

None.

## Rules and invariants

Nothing flashes: every change is an ease over seconds and every animation is slow, under 1 Hz. The
halo is not drawn while faded out. Nothing is allocated per frame, there are no storage or CSS
writes, and shared uniforms are changed in place. The halo sits behind the object and is tested
against depth but never writes it, so the Mobius strip stands in front of it. Thumbnails use a
`StarFx` and a `GravityField` that never move, so they show neither effect. Gravity pulls the
background only inside the field's box and has no effect beyond it.

## Tests

Planned: unit tests for the `StarFx` easing and its targets (Gravity only at detail 2 or more and
off while hidden); Playwright turns each switch on for every object at High and Low with no console
or shader errors, and checks that the triangle and the square bend the same background differently
at High and that Gravity does nothing at Low; manual look check by eye. Tests are not written yet
(deferred by the owner).

## Known gaps and decisions

- Owner decision: the Sun look (corona, prominences, lens flare, light rays) was dropped in favour of
  two independent switches (feedback on 0.5.0). The old circular bend was replaced by one that
  follows the object's shape.
- The Mobius strip uses a soft disc for its halo and its Gravity field, so they are round, not
  shaped like the strip. The cube uses its baked box outline, rebaked as it turns, so it is the real
  bar outline at every angle (see [objects.md](objects.md)).
- With White dwarf on, the travelling light on the cube is hard to see, because its tone is nearly
  the same as the lightest face.
- The halo colour is fixed and does not follow the Rainbow.
- Placeholder strength: the pull constant (0.16 of a radius per unit of slope) is a first draft for
  the owner's eye.
- The 8-bit fallback (a card with no float render targets) shows faint steps in the bend.
