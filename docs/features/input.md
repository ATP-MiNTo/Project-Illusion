# Input

Status: Built. PRD: [5.7](../PRD.md#57-behaviour). Spec: [10](../TECH_SPEC.md#10-front-end). Related: [backgrounds.md](backgrounds.md).

## Purpose

One normalised view of cursor and keyboard that can take more sources later.

## Data model

`{ x, y, present, pulses }`, with positions from 0 to 1 from the top-left.

## Code map

[input-source.ts](../../apps/web/src/input/input-source.ts): the `InputSource` interface, the DOM
source and a null source for thumbnails.

## Key flows

Page events update the source; backgrounds read it each frame. The frame loop clears the pulse count
after each frame. A background at speed 0 is not updated, so it does not react, and pulses sent
meanwhile are dropped rather than played later.

## Outside calls

None.

## Rules and invariants

Key content is never stored or sent, only a pulse count (capped at 8 pending). Ignore menu keys
(Tab, Escape, Enter, Space, modifiers), modified shortcuts, key repeat, and keys pressed inside the
menu. Cursor presence ends when the pointer leaves the page or the window loses focus.

## Tests

Planned: unit for normalisation, ignored keys, no reaction or replay while stopped. Tests are not
written yet (deferred by the owner).

## Known gaps and decisions

No input from other applications. A later helper may add it.
