# Backgrounds

Status: Built. PRD: [5.3](../PRD.md#53-backgrounds). Spec: [7](../TECH_SPEC.md#7-objects-and-rendering). Related: [input.md](input.md), [quality.md](quality.md).

## Purpose

Eight moving illusion backgrounds that react to the cursor and to the keyboard.

## Data model

Registry ids: `tunnel`, `grid`, `moire`, `waves`, `cafe`, `scintillating`, `zollner`, `fraser`.
Setting `backgroundSpeed`.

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

## Code map

- [registry.ts](../../apps/web/src/backgrounds/registry.ts): the list, periods and each background's
  key reaction: life, flash gap, where a new instance is placed and any phase offset.
- [base.ts](../../apps/web/src/backgrounds/base.ts): one class for all eight: preallocated
  uniforms, time wrap, pointer smoothing.
- [reactions.ts](../../apps/web/src/backgrounds/reactions.ts): the stack of up to 8 key effect
  instances: ageing, starting, the cap, the flash gap and the CPU phase offset. Pure logic, with no
  GL, so it can be unit tested.
- [shaders.ts](../../apps/web/src/backgrounds/shaders.ts): the eight fragment shaders.
- [types.ts](../../apps/web/src/backgrounds/types.ts).

## Key flows

Each frame: update from time (scaled by `backgroundSpeed`) and input, then draw behind the object.
At speed 0 the background is frozen and ignores cursor and keys; presses sent meanwhile are dropped,
not played when motion resumes.

Key effects use one fixed array `uKey[8]` of `vec4` per background: x and y from 0 to 1 from the
bottom-left (the key's place, where used), z the age in scaled seconds (-1 is free) and w a
per-instance value (a ring, row or band number, a direction or a seed). Two more uniforms: `uLife`
(the life of an instance) and `uPhase`. Ages advance in scaled time. Every pending press in a frame
starts an instance while a slot is free. A press never resets or restarts a running instance. With
all 8 busy the press is dropped. Shaders loop over the 8 slots and skip free ones at once.

The tunnel and the Fraser spiral add their effect on the CPU. Each frame the envelopes of the
running instances are summed (capped), multiplied by a rate and by the time step, and added to
`uPhase`, which wraps at the pattern's repeat: one ring for the tunnel, one black and white pair of
dashes (a tenth of a turn) for the Fraser spiral. The shader then adds `uPhase` and costs the same
as idle.

Times below are at 1x. Time wraps at the loop period, so a long run keeps full precision:

- Tunnel: 16 rings pass per 60 s loop, moving to the vanishing point. The cursor moves the point;
  a key is a speed burst: the rings rush inward for about 2.4 s, then ease back to idle speed.
  Stacked bursts add up to at most 1.2 extra rings per second.
- Warped grid: two wobble cycles per 60 s loop. The cursor bulges the grid; each key sends a ripple
  from where it sits on the keyboard, so typing paints across the grid. Life 3 s.
- Moire rings: the second ring set circles once per 60 s loop and follows the cursor. A key picks
  one ring of the second set at random; it shrinks inward by about one and a half ring spacings,
  then expands back to its place over 2.2 s.
- Op-art waves: waves roll 2 and 3 cycles per 60 s loop. The cursor bends them. A key sends one
  stronger crest, 38 px high and 280 px wide, rolling across the screen at 520 px per second, from a
  random side. It lives until it has left the window, so the life follows the window width.
- Cafe wall: rows of alternating dark and light tiles, each row offset a quarter pattern from the
  last, with a mid-grey mortar line (a tenth of a tile high) between every row. Neighbouring rows
  slide opposite ways, 10 pattern repeats per 120 s loop. The cursor still shifts the rows near it.
  A key picks one row at random; it slides half a tile and eases back over 2.4 s.
- Scintillating grid: grey bars on a dark field with lighter discs at every intersection. It drifts 6 cells across and 3 down per 60 s loop. The cursor brightens nearby
  intersections; a key makes a sparkle burst: about 3 to 7 nearby intersections (the middle one and
  neighbours within two cells that a seed picks) glow softly, staggered over a second, in a random
  spot. Life 3.5 s.
- Zollner lines: long parallel diagonal lines with short hatch marks, tilted opposite ways on
  neighbouring lines, in one tone. Hatching travels 6 spacings per 60 s loop, opposite ways on neighbouring lines. The
  cursor changes the hatch angle nearby. A key picks one band at random; its hatching eases through
  to the opposite direction, holds, and eases back over 2.6 s.
- Fraser spiral: neighbouring rings turn opposite ways, 2 full turns per 120 s loop. The cursor
  moves the shared centre; a key is a spin kick: the rings turn faster in their own directions for
  about 3 s, then ease back. The dashes stay pure black and white and the middle tone is not
  changed.

## Outside calls

None.

## Rules and invariants

Seamless loop. Moves with no input unless the speed is 0. Dimmed, except the Fraser spiral. Each
takes a detail setting from the quality level (edge softness, and extra wobble or glow terms at
higher detail). No flashing above three per second at 2x speed. Only the scintillating sparkle is a
flash, so only it has a gap: starts are at least 0.7 s apart in scaled time (3 per second at 2x),
and a press inside the gap is dropped. The other effects have no gap. Every effect is a soft ease,
with no hard on or off. The speed burst and the spin kick cap their extra speed (1.2 rings per
second and 0.84 rad per second) so a pattern never cycles faster than 3 times per second at 2x.

Key effects stack and are capped at 8 per background. A press adds an instance and never resets
running ones; a press with no free slot is dropped.

The Fraser spiral's circles are truly concentric, made of separate arc dashes, with no checker
underlay and no carrier ring. Dashes are pure black and white at every colour setting, including
during a spin kick; the flat middle tone follows the theme and is `#999` at strength 0, and key
presses do not brighten it.

Backgrounds read `InputSource` only, and an ESLint rule bans DOM event listeners in this folder.
Everything the update touches is allocated once.

## Tests

Planned: Playwright switches every background and presses keys on each with no console or shader
errors; loop period unit tests (including cafe wall and Fraser); unit tests that speed 0 freezes
time and input; key effect unit tests on `ReactionStack`: a press during a running effect does not
reset it, all pending presses in a frame start (not one per frame), the cap holds at 8 and the 9th
press is dropped with running ones untouched, the 0.7 s gap applies to the scintillating grid only,
speed 0 drops presses instead of replaying them, and the phase offset stays inside its wrap; manual
flash and frame cost checks (frame time with 8 running effects against idle, on every background);
owner approves the Fraser spiral and cafe wall by eye. Tests are not written yet (deferred by the
owner).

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
  kick are kept slow on purpose, to stay inside the flash rule at 2x.
