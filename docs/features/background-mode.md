# Background mode

Status: Built. PRD: [6.2](../PRD.md#62-security-and-privacy). Spec: [3](../TECH_SPEC.md#3-repository-layout), [8](../TECH_SPEC.md#8-security). Related: [screens.md](screens.md), [desktop-app.md](desktop-app.md), [app-shell.md](app-shell.md), [settings.md](settings.md), [input.md](input.md), [quality.md](quality.md), [system-helper.md](system-helper.md), [updates.md](updates.md).

## Purpose

The desktop app runs in one of two modes. Window (the default) is the app as it always was.
Background draws the illusion as a live wallpaper behind the desktop icons (on every screen since 0.25.0, see [screens.md](screens.md)), with a tray icon (the
menu bar icon on macOS) that opens a separate settings window. The tray exists in both modes. The
mode is saved and comes back at the next start. Linux has no background mode: it is always window
mode there (the tray, the shortcut and the settings window still work).

## Data model

- `<app data>/app.json`: `{"mode":"window"|"background","shortcut":"<combo>"|"off","screens":{"<key>":"same"|"nothing"|"look:<id>"},"span":bool,"saver":{"on":bool,"after":n,"look":"same"|"look:<id>"},"seeThrough":0..75}`.
  Read once at start before any window exists; a missing, unreadable, non-object or over-4 KiB file
  means the defaults, and each field is read on its own (`mode` window, `shortcut`
  `ctrl-alt-i`, `screens` empty, `span` false), so a file from 0.22 with only `mode` keeps
  working, and fields of older versions (`startIn`, `startHidden`) are ignored. `screens` and `span` are described in [screens.md](screens.md), and `saver` (0.26.0, per-field defaults) in [screensaver.md](screensaver.md). Written, as a whole file
  in one read-modify-write under a lock (a temp file, then a rename), when the mode, the shortcut or a choice
  changes. Never logged. It is the fifth file the app writes (see [desktop-app.md](desktop-app.md)).
- The start at sign-in (Windows and macOS) is the system's entry, not in this file. Since 1.3.0
  every start opens visibly in the mode last used.
- Runtime state, held in Rust and never saved: the mode, what the polling saw (`fullscreenApp`,
  `locked`, `covered`) and `paused` (the tray's Pause toggle). The page reads it with
  `GET /api/app` and the stream.
- Settings (saved, see [settings.md](settings.md)): `bgPauseFullscreen`, `bgPauseBattery` and
  `bgSlowCovered`, all on by default. They are only read in background mode.
- Page runtime fields (never saved): `appAvailable`, `appMode`, `appFullscreenApp`, `appLocked`,
  `appCovered`, `appPaused` and `wallPaused`.
- The page chooses its view from its address, read once in `main.ts` with exact values only: no
  query is the window page, `?mode=background` is the wallpaper and `?view=settings` is the settings
  window.

## Code map

- [appmode.rs](../../src-tauri/src/appmode.rs): `Mode`, `Prefs`, `read_prefs` and `write_prefs`, `AppService`
  (the state, the one stream, the mode switch with its 2 s gap, the settings opener), the
  `AppActions` trait the desktop code implements.
- [desktop/mod.rs](../../src-tauri/src/desktop/mod.rs): `Desktop`: builds the main window in window
  mode, the wallpaper windows (one for each screen that shows something) in background mode, the
  tray and its menu, the mode switch and the one polling thread.
- [desktop/panels.rs](../../src-tauri/src/desktop/panels.rs): the settings window, the settings
  overlay, the screen number label and the shortcut (see [desktop-app.md](desktop-app.md)).
- [screens.rs](../../src-tauri/src/screens.rs): the pure screen logic (keys, order, choices, the
  window plan), see [screens.md](screens.md).
- [desktop/layout.rs](../../src-tauri/src/desktop/layout.rs): the pure decisions, tested everywhere:
  the rectangle in the parent's coordinates, the desktop layout from the windows that exist, what
  the full-screen, locked and covered readings mean (on Windows, what is left of the work area and
  which window classes are the shell's).
- [desktop/win32.rs](../../src-tauri/src/desktop/win32.rs) (Windows): the wallpaper attach and the
  three readings.
- [desktop/macos.rs](../../src-tauri/src/desktop/macos.rs) (macOS): the window level and the three
  readings.
- [guard.rs](../../src-tauri/src/guard.rs), [server.rs](../../src-tauri/src/server.rs): the
  `/api/app` routes (the five of 0.21.0 and, from 0.23.0, `autostart/on|off`
  and `delete-data`; from 0.25.0 also `screen/<n>/...` and `span/on|off`; from 0.26.0 also `saver/...`; from 1.1.0 also `see-through/<0 to 75, step 5>`; from 1.3.0 also `overlay/...`, `shortcut/...`, `screen/<n>/number` and `apply/...`). The Node helper answers the state in
  [app/handler.ts](../../services/system-helper/src/app/handler.ts) and 404 for the rest.
- Page: [app-client.ts](../../apps/web/src/app/app-client.ts) (requests and the stream),
  [wallpaper.ts](../../apps/web/src/app/wallpaper.ts) (the plan, `WallpaperController`, `AppLink`),
  [settings-view.ts](../../apps/web/src/app/settings-view.ts) and
  [settings-thumbs.ts](../../apps/web/src/app/settings-thumbs.ts) (the settings window),
  [commit.ts](../../apps/web/src/app/commit.ts), [app.ts](../../apps/web/src/app/app.ts).

## Key flows

1. Start: `run()` reads `app.json` and starts in the saved mode (`decide_start`; background
   falls back to the window where it is not supported), always visibly, also when the system
   started the app at sign-in. Then it creates the `AppService` and builds the main window for that
   mode (window: today's window, the address `http://127.0.0.1:<port>/`, closing it quits the app;
   background: the address `/?mode=background`, no decorations, off the taskbar, not resizable,
   hidden until it is behind the icons). The tray and the shortcut come next; if either fails the app
   runs without it (`GET /api/app` then says `shortcutActive` false).
2. Windows wallpaper: send `0x052C` to `Progman` (`SendMessageTimeoutW`, 1 s) so it makes the
   `WorkerW` layers (the technique Lively Wallpaper and weebp use). Before Windows 11 24H2 the
   top-level window that holds `SHELLDLL_DefView` is found with `EnumWindows` and the `WorkerW`
   that follows it is the parent. From 24H2 `SHELLDLL_DefView` and a `WorkerW` are children of
   `Progman`: the parent is `Progman` and the window goes just below `SHELLDLL_DefView` and above
   that `WorkerW`. The layout is decided from which windows exist, not from a build number
   (`decide_attach`). The window loses `WS_POPUP` and `WS_CAPTION`, gains `WS_CHILD`, and is sized to
   its own monitor's rectangle (the primary one for the main window) moved into the parent's client coordinates (the parent spans the
   virtual screen, so its origin can be negative). Every wallpaper window attaches to the same parent. The icons stay above it, so clicks reach them
   and the window does not ignore the cursor itself. The wallpaper and saver windows are built with `shadow(false)`: the default
   undecorated shadow makes the OS inset the client area by the frame thickness (about 8 px), which left
   a gap at the edges and the bottom of the screen.
3. macOS wallpaper: the window level is `CGWindowLevelForKey(kCGDesktopWindowLevelKey)` (below the
   icons), the collection behaviour is can join all Spaces, stationary and ignores cycle, mouse
   events are ignored, the frame is the window's own display, and the activation policy is Accessory (no
   Dock icon). Window mode sets it back to Regular.
4. Polling (background mode only, one thread, every 0.5 s on Windows and 2 s on macOS, the next
   wait starts after a reading ends):
   `fullscreenApp` (Windows: `SHQueryUserNotificationState` is busy, a full-screen Direct3D app or
   presentation mode; macOS: a layer-0 window of another process whose bounds equal a display's),
   `locked` (Windows: the input desktop cannot be opened or is not `Default`; macOS:
   `CGSSessionScreenIsLocked`) and `covered` (Windows: no part of the primary work area is visible,
   see below; macOS: a layer-0 window of another process fills at least 85% of the main display).
   Window titles are never read. A change goes to the stream.
   Every 2 s (every fourth reading on Windows) each poll also, on Windows, checks the parent is
   still valid and attaches again if Explorer restarted, and reads the monitor list once and
   compares a fingerprint with the one the windows were built for; a change queues one rebuild of
   the wallpaper windows (see [screens.md](screens.md)).
   The thread stops when the mode leaves background and when the app exits.

   Windows `covered`, whichever window has the focus: one `EnumWindows` pass takes each window's
   rectangle away from the primary work area (`Uncovered` in `layout.rs`); covered when nothing is
   left, and the pass stops there. An empty work area is never covered. Each rectangle is the drawn
   frame (`DWMWA_EXTENDED_FRAME_BOUNDS`, else `GetWindowRect`, which includes the invisible resize
   borders), grown by 4 px on each edge so snapped windows and rounded borders leave no sliver.
   Skipped: not visible; minimised; this app's own; `WS_EX_TRANSPARENT`, `WS_EX_TOOLWINDOW` or
   `WS_EX_NOACTIVATE`; a `WS_EX_LAYERED` window unless `GetLayeredWindowAttributes` reads it and it
   has no colour key and no alpha below 255; cloaked (another virtual desktop, a suspended Store
   app); and the shell's classes (exact names): `Progman`, `WorkerW`, `Shell_TrayWnd`,
   `Shell_SecondaryTrayWnd`, `XamlExplorerHostIslandWindow` (Windows 11 Alt+Tab, Task View, snap),
   `MultitaskingViewFrame` (Windows 10), `TaskSwitcherWnd` (classic), `ForegroundStaging` and
   `Windows.UI.Core.CoreWindow` (Start, Search, notifications). A Store app's window is
   `ApplicationFrameWindow` and counts.
5. The main window opens `GET /api/app/stream` in both modes (since 0.24.0; before that only the
   wallpaper did, so the tray's Next object and Next background did nothing in window mode; the
   settings window never opens it). In window mode it carries only commands; the pause plan below is
   the wallpaper's alone. The wallpaper page applies it. `WallpaperController` stops the
   frame loop while locked, while the tray's Pause is on, while a full-screen app runs and
   `bgPauseFullscreen` is on, or on battery with `bgPauseBattery` on; it starts it again with a new
   clock and one redraw. While windows cover the desktop with `bgSlowCovered` on (and not paused)
   the frame rate eases down to 10 fps (`SlowEase` in `packages/quality`, stepped by the frame loop
   on every animation frame). The cover must first last 2 s without a break (so Alt+Tab or an app
   opened and closed again changes nothing), then the cap falls over 2 s; once the desktop shows,
   or the setting is turned off, it comes back over 1 s. The fall and the rise are smooth, between
   the quality cap (or the display's rate when there is none) and 10 fps, and a change of
   direction goes on from where it is; a cover that returns during the rise waits its 2 s again
   while the rate keeps rising. Motion runs at the same speed throughout. Pause and resume are
   immediate, and the time paused counts for neither the wait nor the easing. Only the main
   wallpaper slows; the other screens' windows have no app stream and are not slowed. Sound capture stops while paused.
   Cursor and keyboard reactions are off (the saved settings are not changed) and their tiles are hidden in the menu. Auto quality never
   goes above High, or Medium with three or more wallpaper windows (Very high and Ultra are for a window
   you watch). While the main wallpaper is paused, locked or has a full-screen app over it, the
   other screens' windows are hidden, and shown again after.
6. Tray: left click (Windows) opens settings, right click shows the menu: Show Project Illusion (window mode
   only; disabled in background mode), Open settings, Pause or
   Resume animation, Next object, Next background, Check for updates, Switch to background or window
   mode (not on Linux), Quit Project Illusion. Next object and Next background are lines on
   the stream; the page commits the next id in registry order, wrapping, so the change is saved.
   There is no Presets submenu: presets are picked in the settings window only (see
   [presets.md](presets.md)). Check for
   updates runs the update service's check (see [updates.md](updates.md)) and opens settings. The
   shortcut (Ctrl+Alt+I by default) toggles the settings overlay (see
   [desktop-app.md](desktop-app.md)). A second launch focuses the window in window mode and opens settings in
   background mode.
7. Switch: `POST /api/app/mode/<mode>` (at most one in 2 s) writes `app.json`, stops the polling,
   destroys every wallpaper or main window (`destroy` does not send a close request, so the app
   does not quit), waits for them to go (2 s at most), sets the mode and builds the other window(s),
   on a short-lived thread. An exit request without a code (the last window gone) is prevented only
   while a switch or a wallpaper window rebuild runs (`Desktop::is_switching`); at any other time it is a normal quit (Cmd+Q, Dock Quit). The
   hidden settings window keeps the app alive, and Quit and the window-mode window's close call
   `exit(0)`. A reading that outlasts a switch is dropped: the poller checks its stop flag again
   after reading and writes nothing.
8. Settings window (label `settings`, `/?view=settings`, 980 by 680, at least 760 by 520): a
   sidebar with General, Look, Motion, Background, Music, Notifications (only with HomeBase),
   Performance and About, and one page at a time, built from the panel's own controls
   (`createPanel` returns its parts in `sections`). It has no scene, frame loop, sound or notice
   stream, media or system poller, or wake lock. The picker tiles are drawn by a renderer made when a
   tile is first needed and given back when the document is hidden. Closing it hides it. Saves
   merge only the changed keys into the one stored value, and a `storage` listener applies another
   window's changes without saving them again.

## Outside calls

None new. The page calls the app's own `/api/app` routes. The wallpaper attach, the readings and the
tray are in-process system calls (Windows: `FindWindowW`, `SendMessageTimeoutW`, `EnumWindows`,
`SetParent`, `SetWindowPos`, `SHQueryUserNotificationState`, `OpenInputDesktop`,
`GetWindowThreadProcessId`, `GetLayeredWindowAttributes`, `DwmGetWindowAttribute`; macOS: `CGWindowListCopyWindowInfo`, `CGSessionCopyCurrentDictionary`,
`CGDisplayBounds`). No shell, no child process, no file besides `app.json`, nothing logged.

## Rules and invariants

- The page gets no Tauri IPC: no capability file. The shortcut, the overlay and the tray are
  handled in Rust.
- While the page's "Screen awake" setting is on, the display is kept awake in background mode as
  long as the session is not locked (see [wake-lock-and-fullscreen.md](wake-lock-and-fullscreen.md)).
- `/api/app` routes pass the same ordered checks as every page route, are exact paths, take no query
  and no body, and the POSTs need `Origin`. `GET /api/app/stream` is one at a time (a new one
  ends the old one), has a `{}` heartbeat every 25 s only while open and at most 20 lines waiting.
- One polling thread, never overlapping, only in background mode. No window title is read, kept or
  logged.
- The page never writes storage in the frame loop; only a tray command commits a setting.
- Window mode is exactly the app as before.

## Tests

Rust: `app.json` (round trip, old file with only `mode`, each field's default, oversized, the
read-modify-write), the start mode, the choices (rate limit per group, unavailable,
no data folder), delete-data's path rule, an old start-at-sign-in entry's `--autostart`, the state body, the switch rules (unavailable, same
mode, the 2 s gap), the stream (state first, changes only, commands, 20 lines, one at a time,
heartbeat, dispose), the router for the `/api/app` routes, the guard (every route, methods, order,
exact paths), and the pure layout decisions (the work area taken away window by window, and the shell classes). The slow ease is tested in
`packages/quality` (hold, brief cover, down and up times, reversal, top rate at or below 10, uneven
steps). The screens are in [screens.md](screens.md). The Windows code compiles with
`cargo clippy --target x86_64-pc-windows-msvc` from Linux; the macOS code is not checked there. The
page side of background mode has no tests yet (deferred).

## Known gaps and decisions

- See-through (1.1.0): `app.json` keeps `seeThrough` (0 to 75 in steps of 5, default 0; any other value reads as 0). `POST /api/app/see-through/<n>` saves it (202; the number is plain digits, so `05`, `76`, `-5` and an empty one are refused with 404 at the path allow-list; its own rate-limit group, one in 1 s; available where the app modes are, 409 elsewhere; the Node helper answers 404). `GET /api/app` adds `seeThrough`. The settings window is built `transparent` on Windows and macOS (no blur, no acrylic; the macOS build enables Tauri's `macos-private-api` feature and `macOSPrivateApi` in `tauri.conf.json` for it). Its page paints `.settings` as `rgba(16,16,16,var(--settings-alpha))`, with `--settings-alpha` set to `1 - seeThrough/100` on `<html>` only while the app mode is `background` (otherwise 1, exactly as before). The General page's Window group (the Opacity slider, [window-view.ts](../../apps/web/src/app/window-view.ts)) shows only in background mode. The slider reads as opacity, 25 to 100% in steps of 5 (default 100, the right end is solid), has a tick on the track at 85% (an optional `mark` of `createSlider`, placed under the thumb's centre at that value) and a yellow line "Below 85%, text may be harder to read." shown only while the value, drag included, is below 85, and is stored and sent as see-through (`seeThrough = 100 - opacity`); only the page converts, so the route and `app.json` are unchanged. The surface fades to a new alpha when the mode changes or the saved value is first applied (`transition: background-color 0.6s ease` on `.settings`, none under reduced motion); while the slider is dragged `<html>` has `settings-dragging` and the window follows at once with no fade. Dragging changes the look only; the value is sent when the drag ends, at most one send per 1.1 s (a quicker change waits and the latest value is sent then), and a refused send reads the saved value back. The main window and the saver window are unchanged.
- The screensaver (0.26.0, [screensaver.md](screensaver.md)) works in both modes. While it shows, the main wallpaper pauses (`saver` in the state) and the other wallpaper windows hide.
- The Windows attach, the detection and the macOS window level are not verified on a real machine.
  Windows 11 24H2 is the layout most likely to need a fix.
- The Windows `covered` reading of 1.5.1 (the shell class names, the frame and layered-window
  checks) is only compiled and unit tested, not verified on a real machine. A shell window of a
  class not in the list would count as covering; the 2 s wait hides a short one.
- The wallpaper covers every screen since 0.25.0; `covered` and the pause readings still look at the primary screen only (see [screens.md](screens.md)).
- On Windows the window does not ignore the cursor itself: it sits below the icons, which cover the
  desktop, so the icons receive the clicks.
- A second `GET /api/app/stream` ends the first (like the notice stream) instead of being refused.
- `Check for updates` in the tray also runs when `updateCheck` is off, like the footer pill.
- Linux: no background mode; `available` is false there, so the page shows no mode control.
