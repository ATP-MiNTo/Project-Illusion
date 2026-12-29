# Backgrounds

Status: Built. PRD: [5.3](../PRD.md#53-backgrounds). Spec: [7](../TECH_SPEC.md#7-objects-and-rendering). Related: [rich-effects.md](rich-effects.md), [input.md](input.md), [quality.md](quality.md), [colour.md](colour.md), [star-look.md](star-look.md).

## Purpose

Eight moving backgrounds, classic illusions, that react to the cursor and to the keyboard. Four of
them (Hypnotic tunnel, Warped grid, Op-art waves, Fraser spiral) also have an Enchant effect, drawn
in depth (Deep tunnel, Gravity sheet, Stardust sea, Black hole), described in [rich-effects.md](rich-effects.md).

## Data model

Registry ids: `tunnel`, `grid`, `moire`, `waves`, `cafe`, `scintillating`, `zollner`, `fraser`.
The entries of `tunnel`, `grid`, `waves` and `fraser` also have an `enchanted` version, drawn while the
`enchant` setting is on at High and above.
Settings `backgroundSpeed` (0, 0.25 to 2 in steps of 0.25, 4, 8) and `backgroundDirection`
(`forward` or `reverse`). A registry entry may carry `direction: { forward, reverse }`, the words the
Direction button (Customise > Motion, Background half, 1.0.4) shows; an entry without it (the warped grid and the Fraser spiral) has no direction: its button is
disabled and the loop always runs it forward (sign 1), whatever direction is saved. An entry may also set
`directionMode: 'slant'` (0.10.0, Zollner lines only). Its reverse does not run the pattern clock backwards; the
clock keeps running forward (sign 1) and the slant of the lines eases between its two directions through the
`uSlant` uniform (0 Rising to 1 Falling, declared in the shared header). `ShaderBackground.stepSlant(dt, falling)`
moves a linear progress by `dt / 0.8` s towards the target and writes the uniform, smoothstep-shaped, only while it
changes; a new background snaps to its target on its first step, with no animation. Every other background keeps the default `directionMode: 'time'`:

| Background | Forward | Reverse |
| --- | --- | --- |
| Hypnotic tunnel | Inward | Outward |
| Warped grid | none | none |
| Moire rings | Drift forward | Drift back |
| Op-art waves | Roll forward | Roll back |
| Cafe wall | Slide | Slide swapped |
| Scintillating grid | Drift forward | Drift back |
| Zollner lines | Rising | Falling |
| Fraser spiral | none | none |

Fraser spiral shape (lengths are fractions of the ring's radius unless said otherwise):

| Parameter | Value |
| --- | --- |
| Dashes per ring | 20, one per 18 degrees, alternately black and white |
| Ring radius growth | 4/3 from each ring to the next one out |
| Tilt | ln(radius) rises 0.083 along a dash, about 15 degrees |
| Dash thickness | 0.077 |
| Gap between dashes | 0.011 |
| Ring offset | Each outer ring is offset 9 degrees from the one inside |
| Reference ring radius | 45.7/632 of the window's shorter side |
| Smallest ring | None inside 4 px radius |

Sound (0.7.0, see [sound.md](sound.md)): loudness changes the strength of a look, never its speed.
Every shader reads the eased loudness as `uSound` (0 at silence, where the picture is unchanged).
The gains are in `shaders.ts`:

| Background | At full loudness |
| --- | --- |
| Hypnotic tunnel | ring edges 3.5x as wide, edge strength 0.5 to 1 |
| Warped grid | wobble x(1 + 1.2) |
| Moire rings | lines brighter (1.1 to 1.45), a soft glow at the crossings |
| Op-art waves | heights x(1 + 0.9) |
| Cafe wall | light tiles 45% brighter, mortar 50% thicker and still midway between the tiles |
| Scintillating grid | discs `+ 0.525` brightness |
| Zollner lines | hatches 60% thicker and 30% longer |
| Fraser spiral | dashes tilt 35% more and are 25% thicker, still clear of the next ring |

Each entry also has a `beat`:
`bass` for all but the scintillating grid (`treble`). `BackgroundFrame.sound` is the smoothed
loudness, 0 while Sound level is off; the background eases it again (about 0.5 s) so nothing jumps.

## Code map

- [registry.ts](../../apps/web/src/backgrounds/registry.ts): the list, periods and each background's
  key reaction: life, flash gap, where a new instance is placed and any phase offset.
- [base.ts](../../apps/web/src/backgrounds/base.ts): one class for the eight plain ones: preallocated
  uniforms, time wrap, pointer smoothing.
- [reactions.ts](../../apps/web/src/backgrounds/reactions.ts): the stack of up to 8 key effect
  instances: ageing, starting, the cap, the flash gap and the CPU phase offset. Pure logic, with no
  GL, so it can be unit tested.
- [fx-colour.ts](../../apps/web/src/backgrounds/fx-colour.ts): `BackgroundFxColour`, the colour
  animation of the five role colours: HSL and final colours worked out on the CPU when the theme or
  the colour animation changes, so the shader only reads them while no rainbow runs.
- [shaders.ts](../../apps/web/src/backgrounds/shaders.ts): the eight fragment shaders.
- [types.ts](../../apps/web/src/backgrounds/types.ts): a plain background is one mesh; an enchanted
  one has a `draw` hook and draws itself.
- [rich](../../apps/web/src/backgrounds/rich): the enchanted versions. [gravity-glsl.ts](../../apps/web/src/backgrounds/gravity-glsl.ts):
  the Gravity bend both kinds use.

## Key flows

Each frame: update from time and input (see the clocks below), then draw behind the object.
At speed 0 the background is frozen and ignores cursor and keys; presses sent meanwhile are dropped,
not played when motion resumes.

Key effects use one fixed array `uKey[8]` of `vec4` per background: x and y from 0 to 1 from the
bottom-left (the key's place, where used), z the age in reaction seconds (-1 is free) and w a
per-instance value (a ring, row or band number, a direction or a seed). Two more uniforms: `uLife`
(the life of an instance) and `uPhase`. Ages advance in reaction time. Every pending press in a frame
starts an instance while a slot is free. A press never resets or restarts a running instance. With
all 8 busy the press is dropped. Shaders loop over the 8 slots and skip free ones at once.

The tunnel and the Fraser spiral add their effect on the CPU. Each frame the envelopes of the
running instances are summed (capped), multiplied by a rate and by the time step, and added to
`uPhase`, which wraps at the pattern's repeat: one ring for the tunnel, one black and white pair of
dashes (a tenth of a turn) for the Fraser spiral. The shader then adds `uPhase` and costs the same
as idle.

Three clocks, passed in one reused `BackgroundFrame` (`dt`, `dtReact`, `dtReal`, `sign`, with `sound`
and `blur` alongside). The pattern clock
`dt` is the real delta times `backgroundSpeed`, negative when the direction is `reverse` on a
background that runs its clock backwards (not the slant ones, see Data model), and the
background's time wraps into the loop period for negative values too
(`((t % p) + p) % p`), so a direction change continues from the current time and never jumps. The
reaction clock `dtReact` is the real delta times the lesser of the speed and 2, never negative: it
ages key effects, drives the phase offset and the surge, and smooths the pointer, so key effects
never run faster than 2x. `dtReal` is the real delta, and the flash gap is measured with it. `sign` is
-1 only for a reversed background that runs its clock backwards, and 1 otherwise. The phase offset
steps by `sign` times its step (wrapped for negative values) and is added to the signed pattern time
in the shaders, so the tunnel's speed burst follows the direction, and the Fraser spin kick, which
has no direction, always runs forward. Ages and the flash gap stay unsigned.

Times below are at 1x. Time wraps at the loop period, so a long run keeps full precision:

- Tunnel: 16 rings pass per 60 s loop, moving to the vanishing point. The cursor moves the point;
  a key is a speed burst: the rings rush inward for about 2.4 s, then ease back to idle speed.
  Stacked bursts add up to at most 1.2 extra rings per second (2.4 at the 2x reaction cap). This is
  unchanged in 0.10.1. With the idle motion at 2x (16 / 60 x 2 = 0.53 rings per second)
  the total is at most 2.93 rings per second. Sound does not change the speed.
- Warped grid: two wobble cycles per 60 s loop, and at High and above a finer wobble of three
  cycles. The cursor bulges the grid; each key sends a ripple
  from where it sits on the keyboard, so typing paints across the grid. Life 3 s.
- Moire rings: the second ring set circles once per 60 s loop and follows the cursor. A key picks
  one ring of the second set at random; it shrinks inward by about two ring spacings (2.1, 1.5x the 0.10.0 pull),
  then expands back to its place over 2.2 s.
- Op-art waves: waves roll 2 and 3 cycles per 60 s loop, and at High and above a finer ripple of
  4 cycles. The cursor bends them. A key sends one
  stronger crest, 57 px high and 280 px wide, rolling across the screen at 520 px per second, from a
  random side. It lives until it has left the window, so the life follows the window width.
- Cafe wall: rows of alternating dark and light tiles, each row offset a quarter pattern from the
  last, with a mid-grey mortar line (a tenth of a tile high) between every row. Neighbouring rows
  slide opposite ways, 10 pattern repeats per 120 s loop. The cursor still shifts the rows near it.
  A key picks one row at random; it slides three quarters of a tile and eases back over 2.4 s.
- Scintillating grid: grey bars on a dark field with lighter discs at every intersection. It drifts 6 cells across and 3 down per 60 s loop. The cursor brightens nearby
  intersections; a key makes a sparkle burst: the middle intersection, and each of the 24 neighbours
  within two cells that a seed picks at a 17 percent chance (about 5 in all on average), glow
  softly, staggered over a second, in a random spot. Life 3.5 s.
- Zollner lines: long parallel diagonal lines with short hatch marks, tilted opposite ways on
  neighbouring lines, in one tone. Hatching travels 6 spacings per 60 s loop, opposite ways on neighbouring lines. The
  cursor changes the hatch angle nearby. Direction (0.10.0) tilts the lines: Rising runs them
  from bottom left to top right, Falling from top left to bottom right. Changing it turns the lines
  smoothly through horizontal over about 0.8 s: the shader's line angle is `ZOLLNER_ANGLE * (1 - 2 *
  uSlant)`, and the hatching is measured along the lines, so it turns with them and keeps travelling
  forward. The loop steps the slant every drawn frame (`Stage.stepBackgroundDirection`), before the
  speed check, so it also turns while the pattern is stopped, and counts `Stage.backgroundSettling`
  as animation, so a Direction click draws the frames of the turn even when nothing else moves. Picker thumbnails always show Rising. A key picks one band at random; its hatching eases through
  to the opposite direction, holds, and eases back over 2.6 s.
- Fraser spiral: neighbouring rings turn opposite ways, 2 full turns per 120 s loop. The cursor
  moves the shared centre; a key is a spin kick: the rings turn faster in their own directions for
  about 3 s, then ease back. The dashes stay pure black and white and the middle tone is not
  changed.

Colour animation (0.5.0, reworked 0.9.0). The header in `base.ts` defines `uBgDark`, `uBgMid`, `uBgLine`, `uBgAccent` and `uFraserMid` as globals that each
shader fills with `fxSetup(index)`. The five base colours reach the shader as HSL (`uBgHsl`),
worked out on the CPU only when the theme changes. While the background's rainbow is below 0.001 (so
with Breathe, Sound pulse and Sound hue, which only move strength and the sound hue) the five final
colours (`uBgFinal`) are worked out on the CPU too, only when strength, sound hue or the theme
changed, with the maths of `packages/colour` (`fx.ts`, the same formulas as `fxApply`), and
`uFxCpu` is 1, so `fxSetup` just copies them: no per-pixel colour work. While Rainbow is on
(`uFxCpu` 0) `fxSetup` shifts the hue of the HSL, scales the saturation and converts back for each
pixel, with the background's Breathe strength multiplier and a hue offset of the clock plus 0.08 of a turn per element index.
`ShaderBackground` does this in the mesh's `onBeforeRender`, so it also runs when only the colour
moves and the pattern does not. Toggling an effect changes uniforms only; no shader is rebuilt. The index is
continuous, never floored, so the hue flows smoothly through lines, fills, rows or rings with no
visible step: tunnel `w - 0.25`; grid `(q.x + q.y) / cell` on the bent position; moire the radius of
each set over the spacing, summed; waves `u / 2 + 0.25`; cafe `p.y / T + p.x / 2T`; scintillating
`g.x + g.y`; Zollner `q.y / S`; Fraser `log(dist / r0) / log(4/3)`, for the middle tone only (the
dashes stay pure black and white). Nothing is rebuilt: the shared uniforms (`uFxStrength`,
`uFxHue`, `uFxRainbow`, `uFxSoundHue`, the background's own) and the CPU colours are the only
per-frame colour change. Thumbnails pass a `ColourFx` that
never moves.

Gravity (0.5.0). The shared `GravityField` ([star-look.md](star-look.md)) is passed in the
background environment and read by reference: `uGravTex` (the object's blurred silhouette),
`uGravA` (the object's centre and radius in drawing pixels, bob included, and the strength) and
`uGravRot` (cosine and sine of the object's angle). `bendPos()` returns the pixel position in CSS
pixels. With strength 0, or outside the texture's box, it is plain `gl_FragCoord`. Inside, it
rotates the pixel into object space, takes the slope of the silhouette with 4 taps, and moves the
position toward the shape along it, falling to 0 at the field's edge; so the bend follows the
object's outline. Every shader takes its position from `bendPos()`. The stage places the field
every drawn frame, with strength above 0 only while Gravity runs (High, Very high and Ultra). Thumbnails pass a
field that stays off.

Very high and Ultra (0.11.0, Very high from 0.18.0): each shader defines `vec3 bgColour(vec2 fragCoord, float tm)` and the shared
`main` (in base.ts) calls it once, or four times at rotated-grid offsets (plus or minus 0.125 and
0.375 px) and averages them when `uSamples` is 4. Derivatives stay per pixel, so `fwidth` edges
still work. Motion blur: while Ultra (not Very high) runs the background above 2x with reduced motion off,
`uBlurSpan` is the time the pattern advanced this frame (signed, wrapped by the period) and the four
samples take the times `t - span * k / 4`, so the cost stays four samples; other moving values
(phase, keys) are not resampled. The span is 0 otherwise. Dither: a fixed per-pixel pattern of plus
or minus half a step of 8 bit is added to the output at Very high and Ultra. Thumbnails keep one sample, no
blur and no dither.

## Outside calls

None.

## Rules and invariants

Seamless loop. Moves with no input unless the speed is 0. Dimmed, except the Fraser spiral. Each
takes a detail setting from the quality level (edge softness, and extra wobble or glow terms at
higher detail). No flashing above three per second at 2x speed. Only the scintillating sparkle is a
flash, so only it has a gap: starts are at least 0.7 s apart in real time at any speed (under
3 per second), and a press inside the gap is dropped. The other effects have no gap. Every effect is a soft ease,
with no hard on or off. The speed burst and the spin kick cap their extra speed (1.2 rings per
second and 0.84 rad per second) so a pattern never cycles faster than 3 times per second at 2x. Key effects are capped at 2x speed
whatever the motion setting.

Key effects stack and are capped at 8 per background. A press adds an instance and never resets
running ones; a press with no free slot is dropped.

The Fraser spiral's circles are truly concentric, made of separate arc dashes, with no checker
underlay and no carrier ring. Dashes are pure black and white at every colour setting, including
during a spin kick; the flat middle tone follows the theme and is `#999` at strength 0, and key
presses do not brighten it.

Backgrounds read `InputSource` only, and an ESLint rule bans DOM event listeners in this folder.
Everything the update touches is allocated once.

Sound: a background at speed 0 is not updated, so it ignores sound level and beats. Beats come in
through `InputSource.pushBeat` and use the same reaction stack as key presses: the cap of 8 running
instances and the scintillating grid's 0.7 s real-time gap still apply, and the beat detector allows
at most 2 beats a second. Loudness never touches the clock, so the loop stays seamless. The sound
adds no allocation per frame.

## Tests

Planned: unit tests that `fxSetup` indices are whole numbers that change only at pattern edges (by
sampling), that Gravity strength 0 leaves the position unchanged, and that the Fraser dashes stay
black and white under Rainbow; Playwright switches every background and presses keys on each with no console or shader
errors; loop period unit tests (including cafe wall and Fraser); unit tests that speed 0 freezes
time and input; signed time wrap for negative values and no jump when the direction changes;
direction labels per entry (none for the warped grid and the Fraser spiral), and that a background without labels runs forward under a saved reverse; key effect unit tests on `ReactionStack`: a press during a running effect does not
reset it, all pending presses in a frame start (not one per frame), the cap holds at 8 and the 9th
press is dropped with running ones untouched, the 0.7 s gap applies to the scintillating grid only and counts real time at 4x and 8x, reaction
ageing is capped at 2x,
speed 0 drops presses instead of replaying them, and the phase offset stays inside its wrap; manual
flash and frame cost checks (frame time with 8 running effects against idle, on every background);
owner approves the Fraser spiral and cafe wall by eye. Tests are not written yet (deferred by the
owner).

Written: [sound-level.spec.ts](../../e2e/sound-level.spec.ts) checks that full loudness reaches
every background and does not speed up its clock.

Planned (sound): no reaction at speed 0, a beat starts the reaction and the
scintillating grid reacts to treble only. Not written yet.

## Known gaps and decisions

- PLACEHOLDER(owner): loop periods other than the cafe wall (120 s) and the Fraser spiral (120 s)
  were not given. They are 60 s, with a whole number of pattern repeats per loop.
- PLACEHOLDER(owner): the dim amount is one constant, see [colour.md](colour.md).
- Moire rings is likely the heaviest.
- The cafe wall's sloped-mortar illusion varies as neighbouring rows move apart. To be approved by
  eye.
- The Fraser spiral is not dimmed, so check by eye that the object still stands out over it.
- The scintillating grid, Zollner lines and warped grid are drafts for the owner's eye.
- Key effect sizes, speeds and lives are first drafts for the owner's eye. The speed burst and spin
  kick are kept slow on purpose, to stay inside the flash rule at 2x. The 0.10.1 key effects are 1.5x stronger, except the Zollner flip (already a full flip), the Fraser spin kick (0.84 rad per second is at the flash limit) and the tunnel speed burst (1.2 rings per second is at the flash budget), which are unchanged.
- Speeds of 4x and 8x move the idle pattern 4 to 8 times faster. The high-contrast backgrounds (the
  scintillating grid, Zollner lines, the Fraser spiral, the moire rings and the cafe wall) need the
  manual flash check at 4x and 8x, because the idle motion is not capped. Quality Low holds speeds
  at 2x.
