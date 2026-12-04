# Input

Status: Not built. PRD: [5.7](../PRD.md#57-behaviour). Spec: [10](../TECH_SPEC.md#10-front-end). Related: [backgrounds.md](backgrounds.md).

## Purpose

One normalised view of cursor and keyboard that can take more sources later.

## Data model

`{ x, y, present, pulses }`, with positions from 0 to 1.

## Code map

Planned: `apps/web/src/input/`.

## Key flows

Page events update the source; backgrounds read it each frame. A background at speed 0 does not
react, and pulses sent meanwhile are dropped rather than played later.

## Outside calls

None.

## Rules and invariants

Key content is never stored or sent, only a pulse count. Ignore menu keys and modified shortcuts.

## Tests

Unit: normalisation, ignored keys, no reaction or replay while stopped.

## Known gaps and decisions

No input from other applications. A later helper may add it.
