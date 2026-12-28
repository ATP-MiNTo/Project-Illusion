# Wake lock and fullscreen

Status: Built. PRD: [5.7](../PRD.md#57-behaviour). Spec: [10](../TECH_SPEC.md#10-front-end). Related: [app-shell.md](app-shell.md).

## Purpose

Keep the screen awake while the page is visible and the "Screen awake" setting is on, and fill the
screen on request.

## Data model

Setting (saved, see [settings.md](settings.md)): `screenAwake` (boolean, default true).

Runtime status: `wake` (`pending`, `on`, `off`, `refused`, `unsupported`) with a note, and
`fullscreen` with a note.

## Code map

[wake-lock.ts](../../apps/web/src/app/wake-lock.ts) and
[fullscreen.ts](../../apps/web/src/app/fullscreen.ts); the footer and header button are in
[panel.ts](../../apps/web/src/app/panel.ts).

## Key flows

1. With `screenAwake` on, request the lock when visible; request again after returning
   (`visibilitychange`) and after a release by the system while visible. With it off, release the
   sentinel (the release is not taken for the system's), request nothing (also on `visibilitychange`)
   and set `wake` to `off` with the note "turned off". Turning it on again first sends
   `POST /api/wake/on` (item 3) and only then requests the page's lock.
2. The footer's left side is the pill `button.wake-pill` (`role="switch"`, `aria-checked` is the
   setting): a 7 px dot and a label. Setting on and `wake` `on` or `pending`: a filled green dot
   (`--notice-ok`), "Screen awake", a soft background. Setting off: a hollow grey dot, "Screen can
   sleep", transparent, muted text. Setting on but `wake` `refused`, `unsupported` or `off` (hidden
   page, released by the system): a hollow dot and "Screen awake unavailable". The `title` is the
   note (for example "kept by the app" or the refusal message), or a hint when there is none. A click
   toggles the setting (saved). When `navigator.wakeLock` is missing or the
   request is refused (the macOS desktop app's WKWebView refuses with "Permission was denied"), and
   the page is visible, the page asks `GET /api/wake` once (header `X-Illusion-Client: 1`,
   `cache: 'no-store'`, `credentials: 'omit'`, 2 s timeout, no body). Only a body that is exactly
   `{"held":true}` counts: the pill reads "Screen awake" with the title "kept by the app", because the
   desktop app holds a macOS power assertion while its window shows (or, in background mode, a
   hold on either system). Anything else keeps the
   refused or unavailable status. It asks again on each return to the page, never on a timer, and
   never overlaps (the same `requesting` flag).
3. Telling the desktop app: on a change of `screenAwake`, and once at start when it is off, the page
   sends `POST /api/wake/on` or `POST /api/wake/off` (no body, header `X-Illusion-Client: 1`,
   `cache: 'no-store'`, `credentials: 'omit'`, 2 s timeout; the answer is ignored, errors too). One
   request is in flight at a time; a toggle during one is sent as the latest wish right after it, and
   a wish equal to what the app was last told is not sent. When the setting turns on, the page waits
   for that POST to finish before it requests the page's lock; `GET /api/wake` is asked only when
   that request is missing or refused (item 2).
4. The fullscreen icon button (four rounded corner brackets) at the right of the panel header enters
   and leaves fullscreen. Its name and icon change with the state.

## Outside calls

Only the local helper: `GET /api/wake`, and only after the page's own lock is missing or refused,
and `POST /api/wake/on` and `/off` when the setting changes. The Rust side is in
[desktop-app.md](desktop-app.md); the Node helper answers `{"held":false}` to all three.

## Rules and invariants

One lock at a time (one sentinel, and a flag against overlapping requests). One wake POST at a time. The lock stays held while
both motion speeds are 0, because nothing about it depends on the speeds. Refusal is shown (in the
footer, or as a note under it for fullscreen), never thrown. A hidden or minimised page cannot hold
it.

## Tests

`cargo test` in `src-tauri`, in [wake.rs](../../src-tauri/src/wake.rs): `one_assertion_follows_the_window`
(the assertion follows the window), `the_page_can_turn_the_assertion_off_and_on` (`WakeHold` with
`set_wanted`: off releases at once and nothing is taken while off; on takes it again with the last
window state), `the_wallpaper_holds_on_its_own_while_wanted`, and `a_refused_assertion_is_reported_as_not_held`. The two routes are in
[server.rs](../../src-tauri/src/server.rs): `wake_reports_the_flag_and_is_guarded_like_media` and
`wake_on_and_off_pass_the_setting_on_and_answer_with_the_flag`. Planned for the page: unit with a
fake API, including both speeds at 0; manual check past the OS sleep timeout on both systems, and on
a Mac (see [desktop-app.md](desktop-app.md)). Tests are not written yet (deferred by the owner).

## Known gaps and decisions

The system may release the lock on low battery or power saving.

In the desktop app's background mode (Windows and macOS) the wallpaper window is behind the icons,
so the app holds the display itself while the setting is on and the session is not locked: a macOS
power assertion or a Windows display power request (`sync_wallpaper` in
[wake.rs](../../src-tauri/src/wake.rs)). `GET /api/wake` answers `{"held":true}` then, on both.
- After restoring a minimised window, the page may ask `/api/wake` before the app has taken the
  assertion again, so the footer can show "refused" until the next return to the page; the display
  is still kept awake.
