# Enchant, Liquid and Stardust

Status: Built. PRD: [5.3](../PRD.md#53-backgrounds). Spec: [7](../TECH_SPEC.md#7-objects-and-rendering). Related: [backgrounds.md](backgrounds.md), [objects.md](objects.md), [quality.md](quality.md), [star-look.md](star-look.md), [colour.md](colour.md), [pickers.md](pickers.md), [settings.md](settings.md).

## Purpose

Effects drawn in depth, for a capable graphics card. Enchant is an effect of the background: Hypnotic
tunnel, Warped grid, Op-art waves and Fraser spiral become Deep tunnel, Gravity sheet, Stardust sea and
the Black hole, each with its own glow. Liquid and Stardust are finishes for the shape that work on every object, your own model included
([your-object.md](your-object.md)). Below High the plain version shows, and the saved choice stays.

## Data model

- `enchant`: boolean, default false. A look field, so presets carry it. It stays on when a background
  without an enchanted version is chosen, and applies again on the next one that has it.
- A registry entry with an enchanted version has `enchanted(env)`: `tunnel`, `grid`, `waves` and
  `fraser`. The
  label, the Direction labels and the beat are the entry's own.
- `finish`: `none` (default), `liquid` or `stardust`. A look field. At most one finish is on.
- `dustDetail`: 0 to 100 in steps of 5, default 50. A look field. Only Ultra follows it.
- `reflection`: 0 to 100 in steps of 5, default 50. A look field. Only the Black hole follows it.
- `aura`: on by default. A look field. Only the Black hole follows it.
- `richFps`: 30 (default) or 60. A global setting, never part of a look.
- A save, look or export file without these keys loads with the defaults.

Quality rules (`richMode`, `frameCapFor` and `richActive` in `packages/quality`):

| Level in use | Version | Frame cap while Enchant or a finish is in use |
| --- | --- | --- |
| Ultra, Very high | full | 30, or 60 with "Enchant, Liquid and Stardust at 60 fps" |
| High | light | 30 |
| Medium, Low | plain background, plain shape | the level's own cap (30, 20) |

"In use" means Enchant is on and the background has an enchanted version, or a finish is chosen and
the object shows.

Light draws the scene into a target at 70% of the drawing size, without multisampling, with fewer
particles and a coarser sheet. Full draws at the drawing size with 4x MSAA and the full counts. The
object is always drawn at full resolution on top.

Dust particles (`dustAmount`): 42,000 at High, 126,000 at Very high, and at Ultra from about 40,000
(slider 0, larger) through 126,000 (50) to 500,000 (100, finer), geometric either side of the middle.
Size and light per particle change with the count, so the shape keeps its brightness.

| Enchanted version | Loop at 1x | Glow and exposure | Cursor | Key or beat | Sound level | Direction |
| --- | --- | --- | --- | --- | --- | --- |
| Deep tunnel | 192 s | 0.8, 0.95 | moves the view | bands of light run down the tunnel | brighter rims and sheen | Inward, Outward |
| Gravity sheet | 240 s | 0.7, 1 | dents the sheet | a ring runs out from the well | heaves more | none |
| Stardust sea | 240 s | 0.8, 1 | pushes the sea aside | a ripple runs out | taller waves, brighter crests | Roll forward, Roll back |
| Black hole | 240 s | 0.35 at High, 0.32 at Very high, 0.44 at Ultra; 1 | parallax, and ripples left on the water | a space ripple leaves the hole | the ring and water brighten | none |

Deep tunnel has one light, soft and light, in the far opening (the theme's main colour at 0.3 plus
its bright colour at 0.3, no hot colour and no white core). It goes by distance alone: the walls
fog into the theme's darkest colour at 0.22, and between 8 and 32 units that turns into the light,
which is also the clear colour. So it stays in the opening wherever the tunnel bends, with no disc
drawn and no spot on the walls. Behind the object the walls are dimmed, the light included.

Key effects use the same `ReactionStack` as the plain backgrounds: up to 8 at once, starts at least 0.34 s
apart in real time, their brightness clamped, so nothing flashes more than three times a second.

### Black hole

The Fraser spiral never gets closer to its centre. Enchanted, it is a ring of light round a black
centre over dark water. The centre follows the shape's place, so it moves over when the menu opens.
It is one full screen quad and a set of points, drawn without multisampling.

| Level in use | Picture |
| --- | --- |
| High ("Ring") | Thin rings of tilted streaks, strands that peel off, smoke, stars and rippled water |
| Very high ("Whirlpool") | Flowing gas round a soft edge, a lens on the stars and a whirlpool of light on the water |
| Ultra ("Storm") | As Very high, plus torn wisps, dust lanes, a coloured nebula, spray and embers |
| Medium, Low | The plain Fraser spiral |

The level names in brackets are for these docs and the code. The app does not show them.

Water: the horizon sits 0.3 of the shorter side below the hole's centre. The water breaks the ring's
light into a shaken mirror and holds the reflection of the shape.

Reflection: the shape's blurred silhouette (the one Gravity bends by) is laid on the water, flipped,
squashed and rippled, in the object's colour (pale with White dwarf). It follows the turn and the bob.
The "Reflection" slider sets its strength, and how much the Liquid finish mirrors the black hole. At 0
both are off. It fades with a hidden object and while the Stardust shape is dissolved.

Four things are always on, at High and above:

- Water falls upward: drops of light lift off the water into the foot of the ring (47 at High, 120 at
  Very high, 280 and 42 embers at Ultra).
- Space ripple: a silent wave leaves the hole every 20 s and bends the sky and the water it passes.
- The aura, "light pulled away": a soft veil of smoke in the shape's light, inside the ring. It is
  always on unless the "Aura" switch is off.
  - A turning wheel shape leaves it behind: tails lie back along the arc its arms came from,
    brightest at the arm and fading, with little ahead of a leading edge. The arc is exaggerated to
    be seen: about 32 degrees at 1x and 65 from 4x up (16 at 0.25x and 0.5x).
  - The cube has no tail. While it swivels, the light leaves the outline a full turn sweeps (an
    upright cylinder, seen from above), so it keeps one size, and bands of smoke circle the vertical
    axis against the near side. Standing, it leaves the cube's own outline.
  - While a shape floats, its light lags behind: below it while it rises, above it while it sinks,
    and all round at the ends. The lag is exaggerated: about half a radius for a shape that does not
    turn and a fifth while it turns. Smoke that falls and smoke that rises are two fields, so none
    ever turns round.
  - A shape that stands (speed 0, reduced motion, or Floating off with Wheel or Swivel off) lets the
    light evaporate off its outline straight outward, all round, breaking up into the dark. It goes
    on while the background runs.
  - Changes ease from real time (`stepAura` in the stage): a tail loosens into vapour or grows out of
    it in about a second and a half, a reversal passes through vapour, and the switch fades it in
    and out. The first frame does not ease.
  - It needs only the shape, so it stays with Reflection at 0. The Mobius strip has no fixed outline
    and sheds none.
- Cursor ripples: a moving cursor leaves small ripples behind it on the water, each alive for 1.6 s,
  at most 16 at once.

Reactions:

- Speed scales the clock. At 0, and with reduced motion, the picture is frozen.
- Sound level brightens the ring and the water. It does not change the speed. The colour settings work
  as on any scene.
- A key press or a beat sends a space ripple: each lasts 3 s, they start at least 1 s apart and at most
  4 run at once.
- The cursor moves the hole and the stars a little (parallax) and leaves its ripples. With the Cursor
  switch off, or away from the window, there are neither.
- The colours of the hole are the background's. The reflection and the aura take the object's.
- There is no Direction, as for the plain spiral.

A thumbnail shows the High picture without drops, ripples, aura or reflection.

## Code map

- [backgrounds/rich](../../apps/web/src/backgrounds/rich): `rich-background.ts` (a
  `BackgroundInstance` that draws itself), `post.ts` (the HDR target, the glow and the composite),
  `palette.ts`, `scene.ts`, `pulse.ts` and the scenes `tunnel.ts`, `sheet.ts` and `sea.ts`. The Black
  hole is `black-hole.ts` (the scene and the High shader), `black-hole-gas.ts` (Very high and Ultra),
  `black-hole-glsl.ts` (what they share) and `black-hole-drops.ts`.
- [reflection.ts](../../apps/web/src/viewport/reflection.ts): what the Black hole reads to mirror the
  shape, and how its aura trails and lags (`trailTarget`, eased by `stepAura` in the stage). The
  stage writes it each frame.
- [registry.ts](../../apps/web/src/backgrounds/registry.ts): the four enchanted versions, and
  `drawsEnchanted`.
- [gravity-glsl.ts](../../apps/web/src/backgrounds/gravity-glsl.ts): the bend, shared with the
  plain shaders.
- [objects/finish](../../apps/web/src/objects/finish): `liquid.ts` (the material), `dust-layer.ts`
  and `dust-shaders.ts` (the particles), `finish-fx.ts` (clock, dissolve and palette).
- [object-feed.ts](../../apps/web/src/viewport/object-feed.ts) and
  [stage.ts](../../apps/web/src/viewport/stage.ts): where the object is, which version and finish
  are built, and their disposal.
- [finish.ts](../../packages/geometry/src/finish.ts): creases, edge distances and the dust samplers;
  [model-dust.ts](../../packages/geometry/src/model-dust.ts): the one for your own model.
- [scene.ts](../../packages/colour/src/scene.ts): the five colours from one theme hue.
- [rich.ts](../../packages/quality/src/rich.ts) and [dust.ts](../../packages/quality/src/dust.ts).

## Key flows

1. The Enchant tile (Effects, Background half) saves `enchant`. The stage draws the enchanted
   version when it is on, the background has one and the level is High or above. The app passes the
   background and `enchant` in one call, so a preset that changes both builds once, and nothing is
   rebuilt when the version does not change. The enchanted version starts its own clock (its loop is
   longer than the plain one's); the Direction carries over. Its content is made on the first compile
   or draw. A version that leaves is disposed, with its targets.
2. Each frame the stage gives the scene the object's centre, radius and presence (eased, 0 while
   hidden). The scenes keep a calm area behind the object. The sheet also sinks a well under it,
   which follows the object across the screen and grows with its size.
3. Draw: the scene into its own HDR target (half float where the card can), a small chain of five
   halving steps for the glow, then one composite onto the canvas with filmic curve, gamma, vignette
   and dither. Gravity bends where the composite reads.
4. Colour: the five scene colours come from the background's hue and strength, the finish colours
   from the object's. They follow Breathe, Rainbow, Sound pulse and Sound hue, and are worked out on
   the CPU only when an input moves. Strength 0 gives greys.
5. Motion: the background's speed scales the scene's clock and 0 freezes it. Every movement has a
   whole number of cycles per loop, so the wrap has no seam. The finishes follow the object's speed
   and loop in 240 s.
6. Liquid replaces the object's material. It is shaded from the surface normal, the screen position
   and time only, so the impossible joins stay closed. Edge lines follow the true creases. Over Deep
   tunnel the reflections are its rings, otherwise soft studio lights. It draws through the object
   layer with at least 4 samples (8 at Ultra) and its glow, from High up.
7. Stardust hides the surface and its shadow and draws particles sampled from the shape (faces in
   paint order, the cube's frame with its hidden parts, the Mobius strip as a flow along it, your own
   model's triangles and feature edges) into its
   own HDR target over a square round the object, with its own glow. The cube's frame, your own model
   and the strip's own surface hide the particles behind them (drawn into the depth buffer only). Every 40 s it leaves
   for 10 s as a spiral and returns as the same shape. The Mobius strip does not take its spin here:
   it holds a pose that shows the half twist and sways slowly (5, 4 and 3 cycles of the 240 s loop
   about x, y and z), so the particles are seen streaming along it, mostly 2 double turns a loop on
   the surface and 3 in the bright lanes. Reduced motion rests the pose with the clock. The plain
   strip and Liquid keep the spin.
8. With White dwarf on, Liquid turns pale and the particles turn white. The halo stays.
9. The Dust slider (Effects, under the tiles, only while Stardust is on) changes only how many
   particles are drawn and two uniforms. The buffers for 500,000 are made once, while Ultra is the
   level in use. Away from Ultra it is greyed with "Ultra only".
10. "Enchant, Liquid and Stardust at 60 fps" (Performance, under Quality) is off and greyed below Very high,
    with "Needs Very high or Ultra, where it is on by default."; choosing Very high or Ultra turns it on. With
    Auto the effects run at 30 at every level, whatever is saved (`effectiveRichFps`; see
    [quality.md](quality.md)).
11. On a background without an enchanted version the Enchant tile is greyed and a note names those
    that have one, from the registry. Where it applies, below High, a note says the plain background
    shows. The finish tiles have the same kind of note. The settings window has no level in use, so
    there a saved Medium or Low counts.
12. A lost graphics context drops the targets; the next draw makes them again. The picker tiles show
    the plain backgrounds. A preset card and its hover preview draw the enchanted version when the
    look has `enchant` and its background supports it, with far fewer particles, and free the targets
    after each still.
13. The "Reflection" slider (Effects, Background half, under the Enchant tile) shows only while the
    background is the Fraser spiral and Enchant is on. Below High it is greyed, and the Enchant note
    above it says why. It previews while dragged and saves on release.
14. While the Black hole shows, a turning cube bakes its silhouette again at each change of angle, as
    it does for Gravity. Otherwise no silhouette is baked for it.

15. The "Aura" tile (Effects, Object half, after Floating) is greyed, with the reason as its title,
    for the Mobius strip, without the Fraser spiral and Enchant, and below High. The saved value
    stays. With the Fraser spiral and Enchant on, a note under the tiles says the reason too.

## Outside calls

None.

## Rules and invariants

- An enchanted version keeps its own glow settings.
- The saved choice never changes when the quality falls back.
- Nothing is allocated per frame. Everything an enchanted version or finish made is disposed when it leaves or
  when the level falls below High.
- Reduced motion rests each enchanted version and finish on a fixed frame.
- The frame cap goes through the quality controller, so the Auto budget follows the real cap.
  Frames held back by the slow cap (a covered wallpaper) are not samples.
- GLSL: no `pow` of a negative base and no `smoothstep` with its edges in the wrong order.

## Tests

- Vitest: [rich.test.ts](../../packages/quality/src/rich.test.ts),
  [dust.test.ts](../../packages/quality/src/dust.test.ts), the governor's budget for these effects
  ([governor.test.ts](../../packages/quality/src/governor.test.ts)),
  [finish.test.ts](../../packages/geometry/src/finish.test.ts),
  [model-dust.test.ts](../../packages/geometry/src/model-dust.test.ts),
  [scene.test.ts](../../packages/colour/src/scene.test.ts) and the new keys in the schema tests.
- Playwright: [rich-scenes.spec.ts](../../e2e/rich-scenes.spec.ts) turns Enchant on for
  each of the four, draws the Black hole at High, Very high and Ultra, checks the Reflection slider
  and the Aura tile,
  the greyed tile and the notes, a preset with Enchant, puts each finish on
  every object, checks the slider and the switch, loads an old save and loses the context, with no
  console or shader errors.
- Manual: the look of each enchanted version and finish by eye, and the flash check.

## Known gaps and decisions

- The cost has not been measured on a real graphics card. The checks run on software rendering.
- The Black hole's cost at Very high and Ultra is not measured on a real card either; in software
  rendering it is several times that of High.
- The Black hole keeps one program per level once that level has been shown, until it leaves.
- Memory is estimated, not measured. For a 1920 by 1080 drawing size an enchanted version's targets are
  about 18 MB at High and about 125 MB at Very high and Ultra (about four times that at 4K). The dust
  buffers are about 1 MB at High, 4 MB at Very high and at most 16 MB at Ultra (8 MB for the strip), each
  held once by the page and once by the graphics card. A dust target for an object 600 drawing
  pixels across is about 18 MB.
- Picker tiles, preset cards and looks show the plain shape for a finish.
- Stardust dissolves on a fixed 40 s cycle; there is no setting for it.
- A change between High, Very high and Ultra that rebuilds the object also rebuilds the dust.
- Decision (owner): 30 fps by default at every level that draws these effects, 60 only on Very high and Ultra.
- Target release: 1.2.0.
