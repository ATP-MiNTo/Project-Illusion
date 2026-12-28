# Desktop app

Status: Partial. PRD: [6.2](../PRD.md#62-security-and-privacy). Spec: [3](../TECH_SPEC.md#3-repository-layout), [4](../TECH_SPEC.md#4-running-the-app), [8](../TECH_SPEC.md#8-security). Related: [updates.md](updates.md), [system-helper.md](system-helper.md), [sound.md](sound.md), [music-bubble.md](music-bubble.md), [notifications.md](notifications.md), [wake-lock-and-fullscreen.md](wake-lock-and-fullscreen.md).

## Purpose

An installable app (Tauri 2) for Windows and macOS, for people who have no Node, pnpm or terminal.
On Windows one unsigned `.exe` or `.msi` installs it with a Start menu entry; on macOS (Apple
Silicon, `aarch64-apple-darwin`) an ad-hoc signed `.dmg` holds `Project Illusion.app`. The Node
helper is rewritten in Rust and runs inside the app, so nothing else has to be installed or started. The Vite and Node path
(`pnpm dev`, `pnpm start`) is unchanged and is what HomeBase runs when the desktop app is not
installed. HomeBase 0.14.0 or later starts the installed app from the `desktop` block of
[homebase.json](../../homebase.json) (see "HomeBase" below). On Linux a `.deb` and an AppImage are
built too; the binary is `project-illusion`.

## Data model

Settings: `updateCheck` and `screenAwake` (see [updates.md](updates.md) and
[wake-lock-and-fullscreen.md](wake-lock-and-fullscreen.md)). The window loads `http://127.0.0.1:<port>/`, so saved settings live in the
WebView2 profile of the app (`localStorage` for that origin), separate from a browser's. The port is
5173 unless `--port N` is given; a different port is a different origin with its own settings.

The server answers exactly the routes and bodies of the Node helper (see
[system-helper.md](system-helper.md)), plus `GET /` and the files of the built bundle. The update
routes (`GET /api/update`, `POST /api/update/check`, `/download`, `/defer`, `/install` and `/seen`)
answer the state JSON of [updates.md](updates.md) here and `{"supported":false}` in the Node helper.
`POST /api/wake/on` and `/off` pass the page's "Screen awake" setting to the assertion (below).
The app keeps four small files in its data folder, `<app data>/update/`: `pending.bin` and
`pending.json` (an update saved for the next start, with its release signature), `whatsnew.json`
and, on Windows in install mode only, `install.exe` (see [updates.md](updates.md)). A fifth, `<app data>/app.json` (`{"mode":"window"|"background","shortcut":"<combo>"|"off","screens":{"<key>":"same"|"nothing"|"look:<id>"},"span":bool,"saver":{"on":bool,"after":n,"look":"same"|"look:<id>"},"seeThrough":0..75}`, at most 4 KiB, written by temp file and rename; a file with only `mode` still works, and the `startIn` and `startHidden` of versions before 1.3.0 are ignored), keeps the app mode, the shortcut and, from 0.25.0, what each screen shows and the span choice (see [background-mode.md](background-mode.md) and [screens.md](screens.md)).

From 0.23.0 the app also: (1) starts at sign-in on request (below), (2) saves the settings export, the one download it allows (below), (3) deletes its own data on request (below) and (4) shows the first-run welcome in its page (see [welcome.md](welcome.md)).

From 0.21.0 the app has a tray icon (menu bar icon on macOS), a settings window and two modes; the `/api/app` routes (`GET /api/app`, `GET /api/app/stream`, `POST /api/app/mode/window`, `/background` and `POST /api/app/settings`) are answered here and by a stub in the Node helper. 0.23.0 adds `POST /api/app/autostart/on` and `/off`, `POST /api/app/start-in/last`, `/window` and `/background`, `POST /api/app/start-hidden/on` and `/off` and `POST /api/app/delete-data` (the Node helper answers 404 after the checks), and three fields in `GET /api/app`: `autostart`, `startIn`, `startHidden` (plus `desktop`, true here and false in the Node helper). 0.25.0 adds `POST /api/app/screen/<1 to 7>/same`, `/nothing` and `/look/<id>` and `POST /api/app/span/on` and `/off`, and the fields `screens`, `span` and `canSpan` (see [screens.md](screens.md)). 0.26.0 adds `POST /api/app/saver/on`, `/off`, `/after/<1|5|10|15|30>`, `/look/same|<id>` and `/preview`, the idle thread and the saver window, and the fields `saverAvailable`, `saverOn`, `saverAfter`, `saverLook` and `saver` (see [screensaver.md](screensaver.md)). 1.1.0 adds `POST /api/app/see-through/<0 to 75, step 5>` and the field `seeThrough` (see [background-mode.md](background-mode.md)): the settings window is built transparent on Windows and macOS (the macOS build uses Tauri's `macos-private-api` feature) so the page can show the desktop through it in background mode (the page's Opacity slider, 25 to 100%, is sent as `seeThrough = 100 - opacity`).

1.3.0 removes `start-in/*` and `start-hidden/*` and the fields `startIn` and `startHidden`, and adds the settings overlay, the recordable shortcut and the screen number label: `POST /api/app/overlay/close` and `/drag`, `POST /api/app/shortcut/set/<combo>`, `/off`, `/default`, `/record/on` and `/record/off`, `POST /api/app/screen/<0 to 7>/number`, `POST /api/app/apply/<on|off>/<1|5|10|15|30>/<same|look id>/<0 to 75 step 5>`, and the fields `shortcut` (a combination, or `null` when off) and `shortcutActive` (false when off or when the system refused it). See "Overlay, shortcut and number label" below.

`Project Illusion --install-update` is install mode: no window, server or port; it installs the
saved update and exits (0, 1, 75 or 76, see [updates.md](updates.md)). HomeBase runs it after it
stopped the app, on a managed run (`HOMEBASE_DESKTOP_UPDATE=1`).

## Code map

- [src-tauri/Cargo.toml](../../src-tauri/Cargo.toml), [tauri.conf.json](../../src-tauri/tauri.conf.json):
  package `illusion-desktop`, product name "Project Illusion", identifier `com.atpminto.illusion`,
  NSIS (current user, no admin prompt) and MSI bundles, the WebView2 bootstrapper, and the macOS
  bundle: `bundle.macOS` sets `minimumSystemVersion` 11.0 (the audio meter gates itself at run time
  on macOS 14.2), `signingIdentity` `-` (ad hoc, no certificate), `hardenedRuntime` false (no
  Developer ID yet), `entitlements` and `infoPlist`. Linux is configured, not yet tested. No
  capability file exists, so no window has any Tauri permission.
- [tauri.linux.conf.json](../../src-tauri/tauri.linux.conf.json): merged on Linux only; sets
  `mainBinaryName` to `project-illusion` so the `.deb` installs `/usr/bin/project-illusion` (no space).
  [desktop.yml](../../.github/workflows/desktop.yml) builds all three systems (Linux is blocking) and
  checks the `.deb` lists that path, an AppImage exists, the macOS binary is arm64 only and the NSIS
  setup exists.
- [Info.plist](../../src-tauri/Info.plist) merged into the app's: `NSAppleEventsUsageDescription`
  (control Spotify, Music or YouTube Music in Google Chrome and read what plays) and `NSAudioCaptureUsageDescription` (loudness and
  tone as numbers only, never recorded); macOS shows them in its permission prompts.
  [Entitlements.plist](../../src-tauri/Entitlements.plist): `com.apple.security.automation.apple-events`,
  ready for when the hardened runtime is turned on with notarization.
- Identity (set in `tauri.conf.json`): the built binary is `Project Illusion.exe` (`mainBinaryName`;
  the Cargo package and bin stay `illusion-desktop`), publisher `ATP-MiNTo` (the installer
  manufacturer and the exe's CompanyName), copyright "© 2026 ATP-MiNTo" (LegalCopyright). The WiX
  upgrade code is pinned to `391a54dd-3493-55ea-85e0-cb1ff8d8744e`, the value Tauri derives from the
  product name, so a later product name change cannot stop the MSI upgrading older installs. The
  identifier `com.atpminto.illusion` and the upgrade code must never change: they tie installs,
  upgrades and app data together.
- [desktop/](../../src-tauri/src/desktop/mod.rs) and [appmode.rs](../../src-tauri/src/appmode.rs): the windows of both modes, the tray, the wallpaper attach and the polling (see [background-mode.md](background-mode.md)). The `tray-icon` Tauri feature and the `Win32_System_StationsAndDesktops`, `Win32_UI_Shell` and `Win32_UI_WindowsAndMessaging` features of the `windows` crate are enabled for them.
- [desktop/panels.rs](../../src-tauri/src/desktop/panels.rs): the one thread of the settings window,
  the settings overlay, the screen number label and the global shortcut
  (`tauri-plugin-global-shortcut`, Rust only, no capability). [shortcut.rs](../../src-tauri/src/shortcut.rs):
  the combination grammar, the saved choice and `Keeper`, what happens to the registration while the
  page records (pure; the registrar and the time are passed in).
- [lib.rs](../../src-tauri/src/lib.rs): `--port`, the single instance plugin, binding the port
  (a native error dialog and exit when busy), the runtime, the saved update applied before the
  window (`apply_pending`), the updater plugin (only with a complete config), the window with the
  external URL, the display hold (macOS, `keep_display_awake`) and the page fullscreen hook
  (Windows, `follow_page_fullscreen`). [main.rs](../../src-tauri/src/main.rs).
- [server.rs](../../src-tauri/src/server.rs): the hyper server and the router (order: `/api/system`,
  then media, audio, wake, update and notice routes, then HomeBase's webhook, then the bundle).
  [guard.rs](../../src-tauri/src/guard.rs):
  `check_request` and the action limiter. [http.rs](../../src-tauri/src/http.rs): responses and the
  streaming body. [assets.rs](../../src-tauri/src/assets.rs): `dist/` embedded at compile time.
- [notify/](../../src-tauri/src/notify/mod.rs): webhook, signature, envelope, hub, dedupe, the page
  stream and ISO time parsing. [text.rs](../../src-tauri/src/text.rs): `cleanText`.
- [system/](../../src-tauri/src/system/mod.rs): the shared reading and the parsers, with
  `windows.rs` (GetSystemTimes, GlobalMemoryStatusEx, GetSystemPowerStatus), `linux.rs` and
  `macos.rs`. [macos_exec.rs](../../src-tauri/src/macos_exec.rs) (macOS only): runs one fixed
  program without a shell (4 s timeout, 256 KiB output cap), used by `pmset` and the media control.
- [media/](../../src-tauri/src/media/mod.rs): the state, `friendly_app_name`, `windows.rs`
  (Windows.Media.Control on one worker thread) and [macos.rs](../../src-tauri/src/media/macos.rs)
  (`MacMedia`: Spotify, Music and YouTube Music in Chrome through `pgrep` and `osascript`; compiled on every system so its
  parser, player choice and cache are tested everywhere, only the process runner is macOS-only).
- [wake.rs](../../src-tauri/src/wake.rs): keeps the display awake on macOS, and on Windows in
  background mode. `WakeHold` holds at most one hold: on Windows a display power request
  (`PowerCreateRequest`, `PowerSetRequest(PowerRequestDisplayRequired)`, cleared and closed on
  drop), on macOS an IOKit power assertion (`PreventUserIdleDisplaySleep`, named "Project Illusion is showing the
  illusion", made through a hand-written `IOPMAssertionCreateWithName` and `IOPMAssertionRelease`
  binding with `CFString`s from `objc2-core-foundation`; no new crate) and flips the shared flag that
  `GET /api/wake` reads. It also keeps the page's wish (`wanted`, true by default) and the last
  `showing` it was given: `sync(showing)` (the window mode's window) and `sync_wallpaper(showing)`
  (background mode while not locked) take the hold only when something shows and the page
  wants it, and `set_wanted` (behind `POST /api/wake/on` and `/off`) applies a change at once with
  the last `showing`. The window hook is `keep_display_awake` in [lib.rs](../../src-tauri/src/lib.rs).
  Compiled everywhere and tested with a fake source; only the IOKit and power request calls are
  platform code.
- [audio/](../../src-tauri/src/audio/mod.rs): the capture lifecycle, [analyzer.rs](../../src-tauri/src/audio/analyzer.rs)
  (pure filters and maths, shared by both platforms), `windows.rs` (WASAPI loopback) and
  [macos.rs](../../src-tauri/src/audio/macos.rs) (`CoreAudioTap`: a Core Audio process tap through
  the `objc2-core-audio` bindings; the version gate and the sample mixing compile everywhere).
- [update/](../../src-tauri/src/update/mod.rs): the updater (see [updates.md](updates.md)): the
  cached state and single-flight check, download, defer and install, the file store for a saved
  update and the what's-new marker, the notes parser and the `tauri-plugin-updater` backend with
  its `minisign-verify` signature check (`base64` and `minisign-verify` are direct dependencies).
  `lib.rs` runs the next-start step (`apply_pending`) before it creates the window.
  [tauri.updater.conf.json](../../src-tauri/tauri.updater.conf.json) is a build overlay passed with
  `--config` by release builds: `bundle.createUpdaterArtifacts` and `plugins.updater` (public key,
  endpoint, Windows `passive` install). `tauri.conf.json` has neither, so a plain
  `pnpm desktop:build` needs no signing key. `lib.rs` registers the plugin only when the config is
  complete (the plugin would refuse to start without it).
- [.github/workflows/desktop.yml](../../.github/workflows/desktop.yml): the bundle build on a tag or by
  hand. The `rust` job in [ci.yml](../../.github/workflows/ci.yml): fmt, clippy and tests.

## Key flows

HomeBase: it runs the app with `--port N` and `HOMEBASE=1`. In window mode closing the main window quits the whole
app (`CloseRequested` calls `exit(0)`; Windows `WM_CLOSE` and the macOS close button too). The tray's
Quit does too; the settings window only hides, and an exit request without a code (the last window
gone) is prevented only during a mode switch; otherwise it quits normally (Cmd+Q, Dock Quit). On macOS and Linux one task on the server's runtime waits for SIGTERM or
SIGINT and calls `exit(0)`, so `RunEvent::Exit` disposes the server. Under HomeBase the app never
installs an update by itself (see [updates.md](updates.md)); on a managed run (`HOMEBASE_DESKTOP_UPDATE=1`)
it asks HomeBase through the loopback hub (never again once HomeBase has accepted) to stop it and
run `--install-update`.

1. Start: the single instance plugin hands a second launch to the first (it focuses its window).
   Before the builder or any thread exists, `run()` reads `HOMEBASE` (on only when exactly `1`) and
   `HOMEBASE_HUB_TOKEN` once, then removes the token from the process environment so no child
   inherits it. Bind `127.0.0.1:<port>`, retrying only on "address in use" every 100 ms for at most 3 s (the old
   copy may still be exiting after an update); if that fails, show a dialog and exit.
   Start the server, then open the window for the saved mode on the server's URL (`/` or `/?mode=background`). Only same-origin navigation is allowed (the query is allowed). One exception (0.28.0, `desktop/outside.rs`): a navigation to exactly `https://github.com/ATP-MiNTo/Project-Illusion` (the About page's link, which has no `target` in the desktop app) is refused like any other outside address and the app opens it in the system browser instead: Windows `ShellExecuteW` with the constant wide string and "open", macOS `/usr/bin/open` by absolute path with the constant as its only argument, no shell, nothing from input, at most one open in 2 s. Unit tests cover the guard decision (the constant opens; prefixes, suffixes, other hosts, ports, schemes and the trailing slash are refused).
2. A request: every page route runs its ordered checks as in the Node helper and fails closed; the
   bundle is served from memory with `Content-Type`, `X-Content-Type-Options: nosniff` and
   `Cache-Control` `no-store` for `index.html`, immutable for the hashed files under `assets/` and
   `no-cache` for the rest. Unknown paths are 404.
3. Windows system reading: one reading at a time, shared by concurrent requests; CPU over 1 s,
   power cached for 15 s.
4. Windows media: the first request starts one worker thread that reads the session manager every
   second and runs the six fixed commands; 60 s without a request stops it; after a crash it may
   restart once in 30 s.
5. Windows audio: one open `GET /api/audio/stream` starts one thread that listens to the default
   playback device in loopback, analyses 16 ms frames and sends four numbers; it stops within 2 s
   after the stream closes; a failure to open is remembered for 30 s as `unsupported`.
6. macOS media: no worker and no long-lived process. A read is one round, shared by every caller
   that asks at the same time and cached for 2 s. The round goes through Spotify, Music and then
   Google Chrome, in that order: `/usr/bin/pgrep -x Spotify`, `-x Music` and `-x "Google Chrome"`
   (so no app is launched), and for each app that runs, one `/usr/bin/osascript -e <fixed script>`
   read. It stops at the first player that plays (the first playing player wins, else the first
   paused, else idle), so Chrome is not asked when an earlier player plays. At most 3 `pgrep` and 3
   `osascript` runs per round, all on the blocking pool. A command runs one fixed script chosen by
   (player, action) and resets the cache; with no player open it is refused (503) without running
   anything.
   YouTube Music in Chrome is the first tab whose address starts with `https://music.youtube.com/`
   (windows scanned in order, one filtered `tabs of w whose URL starts with ...` query per window
   rather than one Apple Event per tab, so many tabs stay well inside the 4 s timeout). A constant JavaScript runs in that tab (`execute ... javascript`): the state of its
   first `video` element, the title and artist from `navigator.mediaSession.metadata`, and the
   position and duration. It needs Chrome's View, Developer, Allow JavaScript from Apple Events.
   When that is off the read falls back to the tab title (without " - YouTube Music"), counted as
   playing, with no artist, no progress and no seeking (`can_seek` false), and the commands, which
   need the same setting, answer 503. The six commands are constant JavaScript too: the video's
   play and pause, a click on `ytmusic-player-bar`'s `.next-button` or `.previous-button`, and
   `currentTime = 0`. The app shows as "YouTube Music". No tab means nothing is read.
7. macOS audio: one open `GET /api/audio/stream` starts one thread (`illusion-audio`) that creates a
   private, unmuted stereo global tap, a private aggregate device (the default output as clock, the
   tap in its tap list with drift compensation) and an IO block. The IO block runs on Core Audio's
   real-time thread, mixes the channels to mono and feeds the shared analyser with `try_lock` (a busy
   lock drops that one buffer; it never waits and never allocates). The thread takes a frame every
   16 ms. On stop or failure it stops the device and destroys the IO proc, the aggregate device and
   the tap, in that order. Before macOS 14.2 (Darwin 23.2) the probe says `unsupported`; a refused
   tap, aggregate device or start says `needs-permission`; an unexpected tap format or no default
   output device says `unsupported`.
8. Quit: closing the window ends the app; the streams end and the work stops.
9. Display awake. In background mode (Windows and macOS) the wallpaper's page cannot hold a wake
   lock, so the app holds it while the mode is background, the session is not locked and the page
   wants it; a change of mode or of the locked reading applies it at once. In window mode on macOS
   a WKWebView refuses `navigator.wakeLock`, so the app holds the assertion
   itself while the main window is visible and not minimised. Tauri has no minimise event, so
   focus, resize and move events re-check `is_visible()` and `is_minimized()`, and one re-check
   1.5 s later (at most one waiting) catches a minimise whose animation had not finished. A
   minimised or hidden window releases it; restoring takes it again; exit releases it. The state
   is one `Arc<AtomicBool>` read by `GET /api/wake`, a guarded page route with exactly the checks of
   the media state `GET`, answering `{"held":true|false}` and nothing else (Linux always `false`,
   and Windows in window mode, where the page holds its own lock). `POST /api/wake/off` (the page's "Screen awake" switch turned off) releases
   the assertion at once and keeps it released while the window shows; `POST /api/wake/on` takes it
   again if the window shows. Both answer the same `{"held":...}`. The page asks once when its own
   lock is missing or refused (see
   [wake-lock-and-fullscreen.md](wake-lock-and-fullscreen.md)). `GET /api/system` is unchanged.

### Start at sign-in, the export download and deleting data (0.23.0)

- Start at sign-in (Windows and macOS only): `tauri-plugin-autostart` 2, registered in
  [lib.rs](../../src-tauri/src/lib.rs) and used from Rust only (no capability, so the page cannot
  reach it). Its app name is set to the product name, `Project Illusion` (a test compares it with
  `tauri.conf.json`). On Windows that is the value name under
  `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, with the command line
  `"<exe>" --autostart`; the NSIS uninstaller always deletes the Run value named `${PRODUCTNAME}`,
  so uninstalling removes it. (The plugin also writes a `StartupApproved\Run` value with the same
  name; the uninstaller leaves that harmless value.) On macOS it is a LaunchAgent plist
  `~/Library/LaunchAgents/Project Illusion.plist` with the same argument. The system's entry is the
  truth: `GET /api/app` reads `is_enabled` each time, and no file of ours keeps it. Nothing reads
  `--autostart` since 1.3.0: a start at sign-in opens visibly in the mode last used, like any start.
- The settings export is the only download. [download.rs](../../src-tauri/src/download.rs) decides:
  the main, settings and overlay windows have an `on_download` hook that accepts only a `blob:` address of
  the app's own page (`blob:http://127.0.0.1:<port>/...`), sets the destination to the Downloads
  folder (`dirs::download_dir`) with the name `illusion-settings.json` (` (2)`, ` (3)`... when taken,
  nothing is overwritten) and refuses everything else. The page triggers it only on a click. On
  macOS a blob download does nothing without this hook; WebView2 downloads by itself, and with the
  hook it goes where the hook says.
- Delete data (`POST /api/app/delete-data`, after the page removed its own `project-illusion:`
  keys): after 300 ms (the answer goes out first) the app turns the start at sign-in off, clears the
  webview's browsing data (`clear_all_browsing_data`, which also flushes the store), removes
  `app.json` and the `update` folder with `appmode::delete_data` (fixed names, and only when the
  folder is absolute and is named like the app's identifier; a symbolic link is removed, not
  followed) and exits with code 0. The WebView folder itself stays.
- Uninstall (Windows NSIS): the uninstaller has a box, unticked by default, "Also delete my
  settings, presets and saved data" (the template's `deleteAppData` string, overridden in
  [nsis/English.nsh](../../src-tauri/nsis/English.nsh) through `bundle.windows.nsis.customLanguageFiles`;
  that file replaces the template's whole English file, so it holds every English string of it, with
  the product name written as `${PRODUCTNAME}`). When ticked and not during an update, the template
  deletes `$APPDATA\com.atpminto.illusion` (where `app.json` and `update/` live: `app_data_dir`) and
  `$LOCALAPPDATA\com.atpminto.illusion`. WebView2's profile, with the page's `localStorage`
  (the settings), is `EBWebView` inside the folder Tauri gives it as the WebView2 user data folder,
  `app_local_data_dir`, which is `$LOCALAPPDATA\com.atpminto.illusion`; so the box removes the
  settings too, and no extra uninstall hook is needed. It also works silently with `/DELETEAPPDATA`.
  The MSI has no such option: uninstalling it keeps the data (use "Delete data…" in the About page
  first). macOS and Linux have no uninstaller; "Delete data…" is the way there.

### Overlay, shortcut and number label (1.3.0)

The page's side is in [settings-overlay.md](settings-overlay.md). One thread
([panels.rs](../../src-tauri/src/desktop/panels.rs)) takes one message at a time, so quick presses
never build two windows and only one of the settings window and the overlay shows; the event loop's
thread only sends it messages.

- Shortcut: registered at start from `app.json` (default `ctrl-alt-i`; `off` registers nothing) and
  toggles the overlay, in both modes, on the press only. A combination is `ctrl alt shift cmd` in
  that order, each at most once, then one key, joined by `-` (`a`-`z`, `0`-`9`, `f1`-`f24`, the
  named keys of [shortcut.rs](../../src-tauri/src/shortcut.rs)); it needs Ctrl, Alt or Cmd, or an
  F-key. `cmd` is macOS only (409 elsewhere). A new one is registered, then saved, then the old one
  dropped; a refusal (409) leaves the old one working.
- Recording: `record/on` lets the shortcut go so the page can see the keys. It comes back on
  `record/off`, on `set`, `off` or `default`, when the overlay or the settings window hides or
  closes, and by itself 30 s after the last `record/on`.
- Overlay (label `overlay`, `/?view=settings&overlay=1`): no title bar, always on top, off the
  taskbar, not resizable, transparent on Windows and macOS, 980 by 700 logical pixels clamped to the
  work area less 16, in the middle of the monitor that has the mouse (the primary one when that
  cannot be told). Opening it hides the settings window and the other way round. It is hidden, not
  destroyed, by the shortcut, `overlay/close` (409 when not showing) or a close request, and stays
  open across a mode switch. `overlay/drag` calls the window's `start_dragging`.
- Number label (label `screen-number`, `/?view=number&n=<1 to 8>`, background mode only): 190
  logical pixels in the middle of that screen, no decorations or shadow, on top, off the taskbar,
  takes no focus and lets clicks through. Shown once its page has loaded (Windows shows it with
  `SetWindowPos` and `SWP_NOACTIVATE`), one at a time, gone after 2 s. Its label is not a wallpaper
  label, so a rebuild or a mode switch never touches it.

## Outside calls

The running app makes one kind of external call, and only the Rust backend makes it: the update
check and, when the user asks to update now or on next start, the download of the installer
(`/api/update/download` or `/defer`), both from this project's GitHub releases (see
[updates.md](updates.md)). Nothing about the user is sent, and the page never reaches
the network. Windows uses system APIs in-process: `GetSystemTimes`,
`GlobalMemoryStatusEx`, `GetSystemPowerStatus`, the Windows.Media.Control session manager, and
WASAPI (Core Audio) loopback with `timeBeginPeriod(1)` while the meter runs. No PowerShell and no
child process. macOS runs `/usr/bin/pmset -g batt`, `/usr/bin/pgrep -x <Spotify|Music|"Google Chrome">` and
`/usr/bin/osascript -e <fixed script>` (absolute paths, fixed arguments, no shell, one at a time, 4 s
timeout), reads CPU and memory from the Mach host, reads `kern.osrelease` with `sysctl`, and meters
audio in-process through Core Audio (no `swiftc`, no Swift program, no child, no file); Linux reads
`/proc` and `/sys`. Install-time only: the NSIS
and MSI installers use the WebView2 `downloadBootstrapper`, which may download the WebView2 runtime
from Microsoft, and only when it is missing (Windows 10 and 11 normally have it).

## Rules and invariants

- Loopback only; Host must be `127.0.0.1:<port>` or `localhost:<port>`. No `Access-Control-*`
  header, ever. The window page is same-origin with the API, so the guard checks work unchanged.
- The page has no Tauri IPC permission: no capability file, `withGlobalTauri` off. It talks only
  HTTP. The updater plugin is used from Rust only and installs only what the app's updater key
  signed.
- No request data reaches a command or a system call. The only actions are the six fixed media
  commands and metering. Nothing about titles, audio values, notice titles or bodies, or the token
  is logged. The updater writes only fixed failure lines to stderr (`eprintln!` in
  `update/mod.rs`), with no content.
- Streams: the audio stream is one at a time, a new one ends the old one, a frame that the socket
  cannot take is dropped, never queued, and frames come at least 12 ms apart. The notice stream is
  one at a time with at most 20 lines waiting (the oldest is dropped) and a `{}` heartbeat every 25 s
  only while it is open. The app stream (`GET /api/app/stream`) follows the same rules.
- One thread polls the desktop state, only in background mode, and no window title is read or logged.
- The choice routes are exact paths with the same ordered checks; each group allows one change in
  1 s (the preview one in 2 s, the number label one in 300 ms), and they answer 409 where the app
  has no such choice (not Windows or macOS) or the system refused.
- The overlay drag allows one start in 100 ms; all shortcut requests share one gap of 200 ms, and
  `record/off` is never refused. A combination is never logged. Deleting data touches only `app.json` and the
  `update` folder of the app's own data folder.
- The capture runs only while a stream is open. Time and the clock are passed in; no sleeps in the
  hot loops; the sample loop allocates nothing.
- The unsigned installer triggers Windows SmartScreen ("More info", then "Run anyway").
- macOS: every script is a compile-time constant picked by (player, action), the programs are
  absolute paths, and no request data reaches a command line, an argument or a script. The IO block
  never allocates, locks with `try_lock` only, and nothing about the sound is stored or logged. The
  tap, aggregate device and IO proc exist only while a stream is open and are destroyed on every
  path (a guard struct with `Drop`).

## Tests

Rust, `cargo test` in `src-tauri` (unit and router tests): `--port` parsing, the bind retry (address
in use only, 3 s), `HOMEBASE` parsing (only `1` is on), the guard order for every check, the action
limiter, the webhook (each check in order, signature, timestamp window, dedupe, rate limit, bounded
read), the envelope and `cleanText`, ISO time parsing, the hub and the
page stream (heartbeat, 20 pending lines, one stream at a time), the audio lifecycle with a fake
source (rate, stop after 2 s, restart gaps, dispose), the analyzer maths, the parsers, frame and
body formatting, the media body, `friendly_app_name`, the macOS `osascript` output parser, the
player choice, the script table (every action for all three players, 18 scripts), the Chrome title-only fallback, the round limits (3 `pgrep`, 3 `osascript`), the updater (see [updates.md](updates.md)), `WakeHold` (one assertion, released and re-taken, nothing after dispose), `GET /api/wake` (body, guard, no CORS), the combination grammar, the shortcut's record and
restore states with a fake registrar, the overlay and label placement, `MacMedia` single flight, the
2 s cache and the cache reset after a command (with a fake runner), the Darwin 23.2 version gate
and the interleaved and planar sample mixing, the router with in-memory requests and a
real loopback socket. `cargo clippy --all-targets -- -D warnings` and `cargo fmt --check` run in CI.
The Windows-only code (WASAPI, the media session, the system calls) is not checked from Linux (no CI
job builds that target) and has no runtime test yet; the Windows job of `desktop.yml` compiles it
when it builds the installer. The macOS-only code
(the Core Audio tap, the process runner) is type-checked and linted from Linux in CI with
`cargo clippy --target aarch64-apple-darwin --all-targets -- -D warnings` (clang compiles the one
C file in the dependency tree; nothing is linked). The macOS job of `desktop.yml` builds the
bundle on Apple Silicon and checks that a `.dmg` exists, `codesign --verify --deep --strict` passes
and both usage descriptions are in the built `Info.plist`. It does not run the app.

Testing on a Mac (manual checks, not automated):

- Install from the `.dmg` built by the Desktop workflow and open the app past Gatekeeper.
- The window loads the page.
- The music bubble shows Spotify and Music tracks and the six controls work; the Automation prompt
  is answered once.
- With YouTube Music open in Google Chrome: the bubble shows the title and artist as "YouTube Music"
  and the six controls work after Chrome's View, Developer, Allow JavaScript from Apple Events is
  switched on (progress and Restart need it too). With it off, only the tab title shows and the
  controls fail.
- The footer pill reads "Screen awake" (title "kept by the app"), the display stays on past the system
  display sleep time, and it sleeps normally while the window is minimised
  (`pmset -g assertions` lists "Project Illusion is showing the illusion" only while it shows).
- The sound meter on macOS 14.2 or later asks for System Audio Recording once and reacts to music.
- Closing the sound stream frees the tap within 2 s (the purple recording indicator in the menu
  bar goes away).
- Fullscreen works.

## Known gaps and decisions

- Screensaver (0.26.0): see [screensaver.md](screensaver.md). The idle thread and the `saver` window are the two additions to the app's windows and threads; neither has a capability file or page IPC.
- The installers are unsigned. Windows SmartScreen shows "Windows protected your PC" (More info,
  Run anyway) until a code-signing certificate is added. The macOS app is signed ad hoc (`-`)
  with no hardened runtime. On first launch macOS blocks the app: open System Settings, Privacy
  and Security and click "Open Anyway" (on macOS 14 and earlier right-click, Open also works;
  macOS 15 Sequoia and later no longer allow that), or run
  `xattr -dr com.apple.quarantine "/Applications/Project Illusion.app"`.
  Notarization needs an Apple Developer ID and the hardened runtime (the entitlements file is ready).
- The first `osascript` run for Spotify, Music or Chrome triggers the macOS Automation prompt ("Project
  Illusion wants to control ..."). Each run is killed after 4 s, so if the prompt is not answered
  in time it may close and appear again on the next read. This is unverified on a Mac and is the
  first thing to check. If it happens, the fix is a longer timeout for the state script only.
- macOS privacy grants (Automation for Spotify, Music and Google Chrome, System Audio Recording) are tied to the
  app's code signature. An ad-hoc signature changes with every build, so macOS may ask again after
  each update, including an in-app update. Developer ID signing would keep them.
- The release overlay ([tauri.updater.conf.json](../../src-tauri/tauri.updater.conf.json)) carries
  the update public key, and a tagged build needs the `TAURI_SIGNING_PRIVATE_KEY` secret (the
  Desktop workflow stops without it). A build without that overlay, such as `pnpm desktop:build`,
  reports updates as not supported (see [updates.md](updates.md)). The first version with updates
  must be installed by hand.
- Managed updates need HomeBase 0.15.0. [homebase.json](../../homebase.json) gets
  `"desktop": {"update": "homebase"}` only after HomeBase 0.15.0 ships; until then HomeBase never sets
  `HOMEBASE_DESKTOP_UPDATE` and the app behaves as before (update shown, install by hand).
- If System Audio Recording is denied, the tap may still be created and deliver silence, so the
  meter shows no signal instead of `needs-permission`. Check System Settings, Privacy and Security.
- The macOS meter keeps the tap it made at the start of a stream. If the default output device
  changes during a stream (headphones plugged in), the meter may go quiet until the next stream;
  the Windows meter re-opens the new default after a second. Not handled yet.
- The macOS meter has been run on a Mac. The first build captured only silence because the IO
  proc id was passed to Core Audio with the wrong layout (a doubled `Option`), so the audio
  callback was never attached; 0.14.1 fixes that. The aggregate device, `osascript`, the `.dmg`
  and fullscreen of the page in WKWebView are still mostly unverified. The page's Fullscreen API
  on WKWebView and whether it also needs the window set fullscreen (as `follow_page_fullscreen`
  does for WebView2) is unverified.
- Ad-hoc builds may need System Audio Recording granted again after each update: System Settings,
  Privacy and Security, Screen and System Audio Recording, System Audio Recording Only, or run
  `tccutil reset AudioCapture com.atpminto.illusion` and start a stream again.
- The app must be in Applications, not run from the download folder, or macOS may not keep or
  show its privacy grants.
- Windows runtime behaviour (loopback capture, media session, SmartScreen, the installer) is not
  yet verified on a real machine. WebView2 only makes the page's fullscreen element fill the
  window, so the app listens for `ContainsFullScreenElementChanged` and also sets the window
  fullscreen and back (`follow_page_fullscreen` in `lib.rs`); this is untested at run time.
- The Linux build was started under Xvfb and answered `GET /` and the API routes with curl. Linux
  has the same server and system readings, but media and audio report unavailable.
- HomeBase (0.14.0 or later) starts the installed app through the `desktop` block, and falls back
  to `start` (the Node app) when it is not installed. The Linux path covers the `.deb`
  (`/usr/bin/project-illusion`, from `tauri.linux.conf.json`) only. The app sends no notices to
  HomeBase (no sender to `$HOMEBASE_HUB_URL/messages`), and a second launch exits 0, not 75.
- `dist/` is embedded twice (by this server and by Tauri's own asset table) because
  `frontendDist` is required by the build; the cost is under 1 MB.
- `createdAt` is parsed as strict ISO 8601 (what `toISOString` writes); the Node helper accepted
  anything `Date.parse` does. A time without an offset is read as UTC.
- A body that stalls past 2 s closes the connection without an answer, as the Node helper does.
- Decision: Rust in-process instead of a sidecar, so no PowerShell child and no second program.
