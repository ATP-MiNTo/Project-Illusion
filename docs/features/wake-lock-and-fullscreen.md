# Wake lock and fullscreen

Status: Not built. PRD: [5.7](../PRD.md#57-behaviour). Spec: [10](../TECH_SPEC.md#10-front-end). Related: [app-shell.md](app-shell.md).

## Purpose

Keep the screen awake while the page is visible, and fill the screen on request.

## Data model

Runtime status only.

## Code map

Planned: `apps/web/src/app/`.

## Key flows

1. Request the lock when visible; request again after returning.
2. Show on or off in the footer.
3. The fullscreen icon button (four rounded corner brackets) at the right of the panel header enters
   and leaves fullscreen.

## Outside calls

None.

## Rules and invariants

One lock at a time. The lock stays held while both motion speeds are 0. Refusal is shown, never thrown. A hidden or minimised page cannot hold it.

## Tests

Unit with a fake API, including both speeds at 0; manual check past the OS sleep timeout on both systems.

## Known gaps and decisions

The system may release the lock on low battery or power saving.
