# Backgrounds

Status: Built. PRD: [5.3](../PRD.md#53-backgrounds). Spec: [7](../TECH_SPEC.md#7-objects-and-rendering). Related: [input.md](input.md), [quality.md](quality.md).

## Purpose

Eight moving illusion backgrounds that react to the cursor, some to the keyboard.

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

- [registry.ts](../../apps/web/src/backgrounds/registry.ts): the list, periods and pulse kinds.
- [base.ts](../../apps/web/src/backgrounds/base.ts): one class for all eight: preallocated
  uniforms, time wrap, pointer smoothing, up to four key pulses.
- [shaders.ts](../../apps/web/src/backgrounds/shaders.ts): the eight fragment shaders.
- [types.ts](../../apps/web/src/backgrounds/types.ts).

## Key flows

Each frame: update from time (scaled by `backgroundSpeed`) and input, then draw behind the object.
At speed 0 the background is frozen and ignores cursor and keys.

Times below are at 1x. Time wraps at the loop period, so a long run keeps full precision:

- Tunnel: 16 rings pass per 60 s loop, moving to the vanishing point. The cursor moves the point;
  a key sends a bright ring inward.
- Warped grid: two wobble cycles per 60 s loop. The cursor bulges the grid; each key sends a ripple
  from a random point.
- Moire rings: the second ring set circles once per 60 s loop and follows the cursor.
- Op-art waves: waves roll 2 and 3 cycles per 60 s loop. The cursor bends them.
- Cafe wall: rows of alternating dark and light tiles, each row offset a quarter pattern from the
  last, with a mid-grey mortar line (a tenth of a tile high) between every row. Neighbouring rows
  slide opposite ways, 10 pattern repeats per 120 s loop. The cursor still shifts the rows near it.
- Scintillating grid: grey bars on a dark field with lighter discs at every intersection. It drifts 6 cells across and 3 down per 60 s loop. The cursor brightens nearby
  intersections; a key pulses one intersection.
- Zollner lines: long parallel diagonal lines with short hatch marks, tilted opposite ways on
  neighbouring lines, in one tone. Hatching travels 6 spacings per 60 s loop, opposite ways on neighbouring lines. The
  cursor changes the hatch angle nearby.
- Fraser spiral: neighbouring rings turn opposite ways, 2 full turns per 120 s loop. The cursor
  moves the shared centre; a key sends a ring pulse out from it, brightening the middle tone only.

## Outside calls

None.

## Rules and invariants

Seamless loop. Moves with no input unless the speed is 0. Dimmed, except the Fraser spiral. Each
takes a detail setting from the quality level (edge softness, and extra wobble or glow terms at
higher detail). No flashing above three per second at 2x speed: pulses are at least 0.7 s apart in
scaled time, so at most 3 per second at 2x, and they are soft brightenings, not flashes.

The Fraser spiral's circles are truly concentric, made of separate arc dashes, with no checker
underlay and no carrier ring. Dashes are pure black and white at every colour setting; the flat
middle tone follows the theme and is `#999` at strength 0.

Backgrounds read `InputSource` only, and an ESLint rule bans DOM event listeners in this folder.
Everything the update touches is allocated once.

## Tests

Planned: Playwright switches every background; loop period unit tests (including cafe wall and
Fraser); unit tests that speed 0 freezes time and input; manual flash and frame cost checks; owner
approves the Fraser spiral and cafe wall by eye. Tests are not written yet (deferred by the owner).

## Known gaps and decisions

- PLACEHOLDER(owner): loop periods other than the cafe wall (120 s) and the Fraser spiral (120 s)
  were not given. They are 60 s, with a whole number of pattern repeats per loop.
- PLACEHOLDER(owner): the dim amount is one constant, see [colour.md](colour.md).
- Moire rings is likely the heaviest.
- The cafe wall's sloped-mortar illusion varies as neighbouring rows move apart. To be approved by
  eye.
- The Fraser spiral is not dimmed, so check by eye that the object still stands out over it.
- The scintillating grid, Zollner lines and warped grid are drafts for the owner's eye.
