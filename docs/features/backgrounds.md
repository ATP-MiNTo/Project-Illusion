# Backgrounds

Status: Not built. PRD: [5.3](../PRD.md#53-backgrounds). Spec: [7](../TECH_SPEC.md#7-objects-and-rendering). Related: [input.md](input.md), [quality.md](quality.md).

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

Planned: `apps/web/src/backgrounds/`.

## Key flows

Each frame: update from time (scaled by `backgroundSpeed`) and input, then draw behind the object.
At speed 0 the background is frozen and ignores cursor and keys.

Times below are at 1x:

- Cafe wall: neighbouring rows slide opposite ways, 10 pattern repeats per 120 s loop. The cursor
  still shifts the rows near it.
- Fraser spiral: neighbouring rings turn opposite ways, 2 full turns per 120 s loop. The cursor
  moves the shared centre; a key sends a ring pulse out from it.

## Outside calls

None.

## Rules and invariants

Seamless loop. Moves with no input unless the speed is 0. Dimmed, except the Fraser spiral. Each
takes a detail setting from the quality level. No flashing above three per second at 2x speed.

The Fraser spiral's circles are truly concentric, made of separate arc dashes, with no checker
underlay and no carrier ring. Dashes are pure black and white at every colour setting; the flat
middle tone follows the theme and is `#999` at strength 0.

## Tests

Playwright switches every background; loop period unit tests (including cafe wall and Fraser);
unit tests that speed 0 freezes time and input; manual flash and frame cost checks; owner approves
the Fraser spiral and cafe wall by eye.

## Known gaps and decisions

- Moire rings is likely the heaviest.
- The cafe wall's sloped-mortar illusion varies as neighbouring rows move apart. To be approved by
  eye.
- The Fraser spiral is not dimmed, so check by eye that the object still stands out over it.
