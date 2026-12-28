# Screensaver

Status: Built. PRD: [6.2](../PRD.md#62-security-and-privacy). Spec: [8](../TECH_SPEC.md#8-security). Related: [background-mode.md](background-mode.md), [screens.md](screens.md), [settings.md](settings.md), [desktop-app.md](desktop-app.md), [system-helper.md](system-helper.md), [presets.md](presets.md).

## Purpose

After the computer has been idle for a chosen time, the app covers the primary screen with the
illusion, full screen, and closes it at the first key or mouse move. It works in both app modes
(window and background) in the desktop app on Windows and macOS. It is a setting inside the app,
not a system screensaver: the person's own sleep and lock settings still apply, because the app
never holds the display awake for it.

## Data model

- `<app data>/app.json` gains `"saver":{"on":bool,"after":n,"look":"same"|"look:<id>"}`, each field
  read with its own default (`on` false, `after` 10, `look` `same`). `after` is one of 1, 5, 10, 15
  or 30 (minutes). `look` is `same` (the current settings) or a preset id (`^[a-z0-9-]{1,40}$`);
  `nothing` is not a saver look. The largest file (eight screens, span and the saver) stays well
  under 4 KiB.
- `GET /api/app` adds `saverAvailable` (Windows and macOS desktop app), `saverOn`, `saverAfter` and
  `saverLook`, and its body and `state` lines add `saver` (true while the saver window shows). The
  Node helper answers `saverAvailable` false, `saverOn` false, `saverAfter` 10, `saverLook` `same`
  and `saver` false.
- Routes (all `POST`, no body, no query): `/api/app/saver/on`, `/off`, `/after/<1|5|10|15|30>`,
  `/look/same`, `/look/<id>` and `/preview`. Since 1.3.0 also
  `/api/app/apply/<on|off>/<minutes>/<same|id>/<see-through>`, which writes the switch, After, Look
  and the settings window's see-through in one write (a preset that holds every setting); its own
  rate limit, one in a second.
- The window's address is `/?view=saver`, plus `&look=<id>` when a preset is chosen.
- Runtime only: the idle watcher, and the saver window's state (opened at, preview or not, built).

## Code map

- [saver.rs](../../src-tauri/src/saver.rs): pure and tested everywhere: `SaverPrefs`, the parsing of
  `after` and `look`, `decide` (open, close or stay), `poll_every`, `idle_from_ticks`.
- [appmode.rs](../../src-tauri/src/appmode.rs): `Prefs.saver`, `Pref::Saver` and `Pref::SaverPreview`
  (two rate-limit groups), `Snapshot.saver`, the body, `AppActions::saver_changed` and
  `saver_preview`, `hides_secondary`.
- [guard.rs](../../src-tauri/src/guard.rs): the exact saver paths. [server.rs](../../src-tauri/src/server.rs)
  answers them like the other choices.
- [desktop/mod.rs](../../src-tauri/src/desktop/mod.rs): `IdleWatcher` (the thread), `watch_tick`,
  `open_saver`, `build_saver`, `close_saver`, `start_preview`; [desktop/win32.rs](../../src-tauri/src/desktop/win32.rs)
  `idle_ms` and `saver_blocked`; [desktop/macos.rs](../../src-tauri/src/desktop/macos.rs) `idle_ms`,
  `saver_blocked` and `apply_saver`.
- [media/guard.ts](../../services/system-helper/src/media/guard.ts) and
  [app/handler.ts](../../services/system-helper/src/app/handler.ts): the Node helper's matching
  paths (404 after the checks) and state.
- Page: [main.ts](../../apps/web/src/main.ts) (`?view=saver`), [app.ts](../../apps/web/src/app/app.ts)
  (the draw-only saver view, and the window view that stops while it shows),
  [wallpaper.ts](../../apps/web/src/app/wallpaper.ts) (the main wallpaper pauses),
  [app-client.ts](../../apps/web/src/app/app-client.ts), [saver-view.ts](../../apps/web/src/app/saver-view.ts)
  (the Screensaver page of the settings window).

## Key flows

1. Watching: one thread runs only while the saver is on (either app mode) or a preview runs. Every 5
   s (250 ms while the saver shows) it reads the idle time once: Windows `GetLastInputInfo` against
   `GetTickCount64` (the 32-bit tick wraps, so the difference is taken on its low 32 bits), macOS
   `CGEventSourceSecondsSinceLastEventType`. The full-screen and locked readings are taken only when
   it is about to open. Turning the saver off, a mode switch, delete-data and exit stop it.
2. Open: idle at least `after`, no full-screen app and no locked session. The window is built on a
   spawned thread (never the event loop's), without decorations, always on top, off the taskbar,
   hidden until it is placed over the primary screen (physical pixels), then shown and focused. On
   macOS it is lifted to the shielding level on every Space. `Snapshot.saver` becomes true (a
   `state` line goes out) and the other wallpaper windows hide.
3. Close: after a one-second grace (1.5 s for a preview), when the last input is more recent than
   the window's age (with 250 ms of tolerance). A full-screen or locked reading never closes it. The
   window is destroyed (no close request, so the app does not quit); Alt+F4 only ends the saver.
4. Page: `?view=saver` draws only, like another screen's wallpaper window: no panel, bubble,
   notices, sound, system poller, update check, welcome or app stream, cursor and keyboard
   reactions off, nothing saved, the cursor hidden, Auto quality capped at High. A preset replaces
   the look fields in memory only, as on the other screens. The main wallpaper pauses while
   `saver` is true, and the window view stops its loop and starts it again.
5. Settings: the Screensaver page (hidden when `saverAvailable` is false) has the switch, After 1,
   5, 10, 15 or 30 minutes, the Look choice, Preview and a note. A refused change is put back.
6. Preview: `POST /api/app/saver/preview` opens it now, once in 2 s. It does not change the saved
   choices and closes by the same rule as a saver opened by idling.

## Outside calls

None. The idle time and the full-screen state are read in-process with system calls: no shell, no
child, nothing logged.

## Rules and invariants

- Every saver route passes the ordered page-request checks, is an exact path (digits without a
  sign or leading zero, the id against the look id pattern, no extra segment, trailing slash or
  query), a `POST` with no body. The saver choices share one rate limit (one in a second) and the
  preview has its own (one in 2 s).
- At most one idle thread, one idle reading for each tick, never overlapping; none when the saver
  is off and no preview runs.
- The saver never holds the display or the system awake. Only the primary screen is covered. In
  background mode the wallpaper's own "Screen awake" hold (when that setting is on) stays while the
  saver shows.
- The saver window's label is `saver`, which is not a wallpaper label, so a rebuild never touches it.

## Tests

Rust: `saver.rs` (`decide`: open, grace, tolerance, preview, a block never closes it; `poll_every`;
the tick wrap; exact parsing of `after` and `look`; reading and writing the choices with their
defaults), `appmode.rs` (the file round trip, the largest file, the body, saving, the rate limits,
the unavailable case, the state line) and the guard (every route and a long list of rejected paths).
The window, the idle readings and the macOS level are not unit-tested; the Windows code compiles with
`cargo clippy --target x86_64-pc-windows-msvc`. The TypeScript side has no tests yet (deferred).

## Known gaps and decisions

- Not verified on a real Windows or macOS machine.
- Only the primary screen is covered; other screens keep their wallpaper or window.
- Not a registered system screensaver: no Windows `.scr`, no macOS `.saver` bundle. The system's
  own screensaver settings are separate.
- A person who uses a game pad or a pen only may be seen as idle (the idle time counts keyboard and
  mouse input).
- A preset id `same` cannot be chosen (`same` means the current look).
