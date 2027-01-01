# Screens

Status: Built. PRD: [6.2](../PRD.md#62-security-and-privacy). Spec: [3](../TECH_SPEC.md#3-repository-layout), [8](../TECH_SPEC.md#8-security). Related: [background-mode.md](background-mode.md), [presets.md](presets.md), [quality.md](quality.md), [desktop-app.md](desktop-app.md), [system-helper.md](system-helper.md), [settings.md](settings.md).

## Purpose

Background mode draws the wallpaper on every connected screen, and each screen but the main one can
show something of its own: the same look as the main screen (the default), the look of a saved
preset, or nothing. On Windows one scene can also span all the screens. It is for a person with a
second or third monitor who wants a different look on each. With only one screen connected the
"Screens" section is hidden. Window mode is unchanged (one window,
on whichever screen the person puts it). Linux has no background mode, so none of this applies
there.

## Data model

- A screen's key: the lowercase hex of FNV-1a 64 over `<monitor name>|<width>x<height>` (the name
  is empty when the system gives none), 16 digits. A second screen with the same name and size gets
  `#2` (then `#3`...) after the size, in list order, so two identical monitors have their own key.
  A key is never put in a URL path; routes use the screen's place in the list.
- The list: at most 8 screens, the primary screen first, then the others by x and then y (then by
  their edges and name, so the order does not depend on how the system listed them). Screens past
  the eighth are ignored. The list is read by the desktop code and held in `AppService` (never
  saved); `GET /api/app` lists it only in background mode.
- `<app data>/app.json` gains two fields, each read with its own default (see
  [background-mode.md](background-mode.md)):
  `"screens":{"<key>":"same"|"nothing"|"look:<id>"}` (default `{}`; at most 8 entries; a key is 16
  lowercase hex digits; an id matches `^[a-z0-9-]{1,40}$`; an invalid entry is dropped on its own;
  `same` is the default and is never stored) and `"span":bool` (default false). The whole file stays
  under 4 KiB (eight entries are about 0.6 KiB); a file that would pass it is refused on write. When
  a ninth entry would not fit, the oldest entry of a screen that is not connected goes. The main
  screen always shows the same look and has no entry.
- `GET /api/app` adds `screens: [{index, primary, x, y, width, height, shows}]` (physical pixels,
  `shows` is `same`, `nothing` or `look:<id>`), `span` and `canSpan` (true on Windows with more than
  one screen, background mode only). The routes count screens from 0 (the main one); the page names
  them from 1. In window mode, and in the Node helper, `screens` is `[]` and
  `canSpan` false.
- The wallpaper window's address: the main one is `/?mode=background&screens=<n>`, another
  screen's is `/?mode=background&screen=<index>&screens=<n>` plus `&look=<id>` for a preset. `<n>`
  is how many wallpaper windows are drawn (when spanning, how many screens). The page checks each
  value (`screen` 1 to 7, `screens` 1 to 8, `look` against the id pattern); a wrong value means the
  main screen showing the same look.
- Runtime only: the list of screens, the hash of what the windows were last built for, whether the
  other windows are hidden by the pause, and the wallpaper windows (a `Wall` for each: label, address
  query, rectangle, window).

## Code map

- [screens.rs](../../src-tauri/src/screens.rs): pure and tested everywhere: `LookId`, `Choice`,
  `arrange` (the stable list and the keys), `signature`, `union`, `Choices` (the saved choices),
  `shows` and `plan` (the windows to have).
- [appmode.rs](../../src-tauri/src/appmode.rs): `Prefs.screens` and `Prefs.span`,
  `AppService::set_screens`, `set_pref` for `Pref::Screen` and `Pref::Span`, the body, and the
  `AppActions::screens_changed` and `set_secondary_hidden` calls.
- [guard.rs](../../src-tauri/src/guard.rs): `app_screen` parses `screen/<n>/same|nothing|look/<id>`
  (the way `MediaAction::parse` does), `screen/<0 to 7>/number` and the two span paths;
  [server.rs](../../src-tauri/src/server.rs) answers them like the other choices.
- [desktop/mod.rs](../../src-tauri/src/desktop/mod.rs): `Desktop::reconcile` and `apply_plan` (the
  windows), `read_screens`, `check_screens` (the poller's part), `place`, `apply_hidden`,
  `keep_attached`; [desktop/win32.rs](../../src-tauri/src/desktop/win32.rs) `attach_all`;
  [desktop/macos.rs](../../src-tauri/src/desktop/macos.rs) `apply`.
- [media/guard.ts](../../services/system-helper/src/media/guard.ts) and
  [app/handler.ts](../../services/system-helper/src/app/handler.ts): the Node helper's matching
  paths (404 after the checks) and state.
- Page: [screen-params.ts](../../apps/web/src/app/screen-params.ts) (the address values and the
  quality cap), [app.ts](../../apps/web/src/app/app.ts) (the view-only window and the preset
  override), [app-client.ts](../../apps/web/src/app/app-client.ts) (`parseScreens`,
  `setScreenShows`, `setSpan`), [screens-view.ts](../../apps/web/src/app/screens-view.ts) (the
  group on the Background page of the settings window), [quality governor](../../packages/quality/src/governor.ts)
  (`setCap`).

## Key flows

1. Build: entering background mode (at start or by a switch) runs one rebuild (`reconcile`). It
   reads the monitors, arranges them, hands the list to `AppService`, reads the saved choices and
   asks `plan` for the windows to have: `main` on the primary screen and `screen-<index>` on each
   other screen that does not show "Nothing". The label keeps the screen's index, so a choice of
   another screen never renames a window. With span on (Windows, more than one screen) there is
   only `main`, over the union of the screen rectangles (the virtual screen), and the per-screen
   choices are ignored (kept in the file).
2. The rebuild compares the plan with the windows that exist: a window no longer wanted, or whose
   address query changed (a preset chosen or removed, a different count of windows), is destroyed;
   a missing one is built hidden; one whose rectangle changed is moved. The new and moved ones are
   placed in one step (Windows: one `attach_all` on the main thread, which looks at the desktop
   layer once; macOS: each window is moved to its monitor, then the desktop window level is set).
   A window's list is taken out of its lock while windows are destroyed and built, so the event loop
   is never waited for under a lock. One rebuild runs at a time, and the app does not quit while one
   runs (`is_switching`).
3. Change: `POST /api/app/screen/<n>/...` or `/api/app/span/...` (background mode, `n` 1 to 7 is
   the place in the list `GET /api/app` gave) saves the choice and queues a rebuild on its own
   thread. `n` outside the list, the main screen, window mode, no place to save, or span on without
   `canSpan` answer 409 and do not use up the one-second gap. The look id is not checked against
   the saved presets here (the app does not know them); the page falls back, see 5.
4. Monitors change: the one polling thread (background mode only) reads the monitor list
   every 2 s and compares a fingerprint of the keys and rectangles with the one the windows were
   built for. Only when it differs does it queue a rebuild. Windows attach again after an Explorer
   restart for every window in one call; while paused the windows other than `main` are attached
   but kept hidden (`attach_all` takes a show flag per window).
5. The page of another screen (`screen` 1 to 7) is view-only: it draws, with the render, quality
   and cursor-free behaviour of the wallpaper, but starts no app stream (only `main` opens
   `/api/app/stream`), no update check, notice stream, sound capture, system poller or welcome,
   and never saves. "Same" follows the saved settings live (the `storage` event). A preset window
   builds its store from the saved settings with the preset's look fields on top, in memory
   only, and applies the same on every settings and presets change; if the preset no longer exists
   it shows the same look as the main screen. Its frame loop stops while the document is hidden.
6. Pause: the pause state is computed in `AppService` (the tray's Pause, the locked session and a
   full-screen app). When it flips, `AppService` tells the desktop code once, and the windows other
   than `main` are hidden (or shown again). No extra thread.
7. Quality: Auto is capped at High with one or two wallpaper windows and at Medium with three or
   more (`QualityGovernor.setCap`, runtime only).
8. The settings window, Background page, "Screens" group (only when the app lists two or more
   screens, so in background mode on the desktop app): a card for each screen ("Screen N", with
   "Main, current look" on the primary one and what it shows on the others). A click selects a
   screen; a selected screen other than the main one has a "Screen N shows" choice ("Same as main",
   each preset, "Nothing"). When `canSpan` there is also "Span one scene across all screens". A
   selected screen that is unplugged gives way to Screen 2. Every change calls its route and then
   reads `GET /api/app` again; a refused change is
   put back with a short note. The presets are read when the page is shown.

9. Number (1.3.0): `POST /api/app/screen/<0 to 7>/number` shows that screen's number (its index
   plus 1) in the middle of that monitor for 2 s, in a small click-through window that takes no
   focus (see [desktop-app.md](desktop-app.md)). Background mode and a connected screen only (409
   otherwise), one in 300 ms, one label at a time.

## Outside calls

None new. The monitor list comes from the windowing library in-process. The page calls the app's
own routes only.

## Rules and invariants

- The new routes pass every ordered check of the page requests (path, Host, method, query,
  `X-Illusion-Client`, `Origin`, `Sec-Fetch-Site`, no body), are exact paths (`n` one digit 1 to 7,
  also 0 for `number`, no sign or leading zero; the id matches the look id pattern; no extra segment, trailing slash or
  query), are POSTs and are limited to one change in a second for each of the two kinds.
- No request data reaches a command line: nothing here runs a command. Keys are never in a URL.
  Nothing about screens is logged.
- The main screen is always "same" and cannot be changed.
- At most one polling thread, one monitor read every 2 s, and none outside background mode.
- Only `main` opens the app stream. A secondary window commits nothing and writes no storage.
- The page validates every address value; the app builds the addresses itself.

## Tests

Rust: `screens.rs` (the hash vectors, the key, the order and the primary fallback, eight at most,
identical monitors, the signature, parsing of choices and ids, reading and writing the saved choices,
making room, the plan and span), `appmode.rs` (the file round trip with both fields and without,
lenient reading, the body in both modes, saving a choice and the rebuild call, the rate limit and
refusals, span rules, the pause hook) and the guard (every route, methods, order, and a long list of
rejected paths: `0`, `8`, `01`, a sign, an uppercase letter, a bad id, an extra segment, a trailing
slash, a query) and the router. Vitest: `setCap` in `packages/quality`. The window building, the
attach and the monitor reads are not unit-tested; the Windows code compiles with
`cargo clippy --target x86_64-pc-windows-msvc`. The TypeScript side has no tests yet (deferred).

## Known gaps and decisions

- The screensaver (0.26.0, [screensaver.md](screensaver.md)) covers the primary screen only; while it shows, `hides_secondary` is also true, so the other wallpaper windows are hidden.
- Not verified on a real machine with more than one monitor, on Windows or macOS (the attach of
  several windows, a monitor unplugged while running, mixed scaling).
- The pause rule hides the other windows for a full-screen app even when the "Pause for a
  full-screen app" setting is off (the app does not know the setting). The `covered` and
  full-screen readings are still taken on the primary screen only, and only the main wallpaper
  slows down when it is covered.
- A screen is told apart by its name and size, so a monitor swapped for an identical one keeps the
  choice, and two identical monitors are told apart by their order only.
- Span is Windows only. On macOS each screen has its own window.
- The list is empty in window mode, so the group is hidden there; switch to background mode to set
  it up. It is also hidden with only one screen.
- A rebuild recreates the main window when the number of drawn windows changes (its address
  carries the count), so the main wallpaper restarts then.
- A preset window that loses its preset keeps showing the same look as the main screen until the
  window is built again, even if a preset with that id comes back.
- The span rectangle is the union of the listed screens (at most eight), which is the virtual
  screen on Windows.
