# Settings

Status: Built. PRD: [5.7](../PRD.md#57-behaviour). Spec: [5](../TECH_SPEC.md#5-settings). Related: [app-shell.md](app-shell.md).

## Purpose

Remember the owner's choices.

## Data model

The table in TECH_SPEC section 5. Stored as one entry, `project-illusion:settings`, holding
`{ "version": 1, "settings": { ... } }`.

## Code map

- [settings.ts](../../packages/schema/src/settings.ts) and [storage.ts](../../packages/schema/src/storage.ts):
  types, zod validation, parse and serialise, pure.
- [store.ts](../../apps/web/src/store/store.ts) and [state.ts](../../apps/web/src/store/state.ts): the
  store with subscribe and selectors, and the runtime state.
- [storage.ts](../../apps/web/src/persistence/storage.ts): the only code that touches `localStorage`.

## Key flows

Load at start and validate on every read. Sliders save on release (the `change` event at drag end),
not on every `input` event. Buttons and other controls save on click. A drag still updates the
picture live without writing storage. With reduce motion on, the session starts with both layers
stopped without changing the saved `objectSpeed` and `backgroundSpeed`: the layer holds are runtime
state and the loop uses the effective speed.

## Outside calls

None.

## Rules and invariants

Storage errors never stop the app. A bad field falls back alone; an invalid `spin` becomes `cw`. A
saved speed of 0 is valid; a speed that is not a multiple of 0.25 falls back to 1. A missing hue or
strength falls back to the saved preset's values. Saving another setting never writes the
reduced-motion stop over a saved speed. No writes in the frame loop. Subscribers fire only when the
slice they select changed. An ESLint rule bans `localStorage` outside `persistence/`.

## Tests

Planned: unit for defaults, bad values (including speeds and `spin`), speed 0 kept, reduced motion
not overwriting speeds, throwing storage. Tests are not written yet (deferred by the owner).

## Known gaps and decisions

Settings belong to one address, so keep the port stable. The size slider accepts any value from 0.5
to 1.5 on read, not only steps of 0.05.
