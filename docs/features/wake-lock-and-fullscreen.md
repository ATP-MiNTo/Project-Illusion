# Wake lock and fullscreen

Status: Built. PRD: [5.7](../PRD.md#57-behaviour). Spec: [10](../TECH_SPEC.md#10-front-end). Related: [app-shell.md](app-shell.md).

## Purpose

Keep the screen awake while the page is visible, and fill the screen on request.

## Data model

Runtime status only: `wake` (`pending`, `on`, `off`, `refused`, `unsupported`) with a note, and
`fullscreen` with a note.

## Code map

[wake-lock.ts](../../apps/web/src/app/wake-lock.ts) and
[fullscreen.ts](../../apps/web/src/app/fullscreen.ts); the footer and header button are in
[panel.ts](../../apps/web/src/app/panel.ts).

## Key flows

1. Request the lock when visible; request again after returning (`visibilitychange`) and after a
   release while visible.
2. Show on or off in the footer ("Screen awake: on"). When `navigator.wakeLock` is missing or the
   request is refused (the macOS desktop app's WKWebView refuses with "Permission was denied"), and
   the page is visible, the page asks `GET /api/wake` once (header `X-Illusion-Client: 1`,
   `cache: 'no-store'`, `credentials: 'omit'`, 2 s timeout, no body). Only a body that is exactly
   `{"held":true}` counts: the footer then reads "Screen awake: on (kept by the app)", because the
   desktop app holds a macOS power assertion while its window shows. Anything else keeps the
   refused or unavailable status. It asks again on each return to the page, never on a timer, and
   never overlaps (the same `requesting` flag).
3. The fullscreen icon button (four rounded corner brackets) at the right of the panel header enters
   and leaves fullscreen. Its name and icon change with the state.

## Outside calls

Only the local helper: `GET /api/wake`, and only after the page's own lock is missing or refused.
The Rust side is in [desktop-app.md](desktop-app.md); the Node helper always answers `{"held":false}`.

## Rules and invariants

One lock at a time (one sentinel, and a flag against overlapping requests). The lock stays held while
both motion speeds are 0, because nothing about it depends on the speeds. Refusal is shown (in the
footer, or as a note under it for fullscreen), never thrown. A hidden or minimised page cannot hold
it.

## Tests

Planned: unit with a fake API, including both speeds at 0; manual check past the OS sleep timeout on
both systems, and on a Mac (see [desktop-app.md](desktop-app.md)). Tests are not written yet (deferred by the owner).

## Known gaps and decisions

The system may release the lock on low battery or power saving.
- After restoring a minimised window, the page may ask `/api/wake` before the app has taken the
  assertion again, so the footer can show "refused" until the next return to the page; the display
  is still kept awake.
