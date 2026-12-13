# Desktop app

Status: Partial. PRD: [6.2](../PRD.md#62-security-and-privacy). Spec: [3](../TECH_SPEC.md#3-repository-layout), [4](../TECH_SPEC.md#4-running-the-app), [8](../TECH_SPEC.md#8-security). Related: [system-helper.md](system-helper.md), [sound.md](sound.md), [music-bubble.md](music-bubble.md), [notifications.md](notifications.md), [wake-lock-and-fullscreen.md](wake-lock-and-fullscreen.md).

## Purpose

An installable Windows app (Tauri 2) for people who have no Node, pnpm or terminal. One unsigned
`.exe` or `.msi` installs it with a Start menu entry. The Node helper is rewritten in Rust and runs
inside the app, so nothing else has to be installed or started. The Vite and Node path
(`pnpm dev`, `pnpm start`) is unchanged and stays the way HomeBase starts the app for now.

## Data model

No new settings. The window loads `http://127.0.0.1:<port>/`, so saved settings live in the
WebView2 profile of the app (`localStorage` for that origin), separate from a browser's. The port is
5173 unless `--port N` is given; a different port is a different origin with its own settings.

The server answers exactly the routes and bodies of the Node helper (see
[system-helper.md](system-helper.md)), plus `GET /` and the files of the built bundle.

## Code map

- [src-tauri/Cargo.toml](../../src-tauri/Cargo.toml), [tauri.conf.json](../../src-tauri/tauri.conf.json):
  package `illusion-desktop`, product name "Project Illusion", identifier `com.atpminto.illusion`,
  NSIS (current user, no admin prompt) and MSI bundles, the WebView2 bootstrapper, macOS and Linux
  targets (configured, not yet built or tested). No capability file exists, so no window has any
  Tauri permission.
- Identity (set in `tauri.conf.json`): the built binary is `Project Illusion.exe` (`mainBinaryName`;
  the Cargo package and bin stay `illusion-desktop`), publisher `ATP-MiNTo` (the installer
  manufacturer and the exe's CompanyName), copyright "© 2026 ATP-MiNTo" (LegalCopyright). The WiX
  upgrade code is pinned to `391a54dd-3493-55ea-85e0-cb1ff8d8744e`, the value Tauri derives from the
  product name, so a later product name change cannot stop the MSI upgrading older installs. The
  identifier `com.atpminto.illusion` and the upgrade code must never change: they tie installs,
  upgrades and app data together.
- [lib.rs](../../src-tauri/src/lib.rs): `--port`, the single instance plugin, binding the port
  (a native error dialog and exit when busy), the runtime, and the window with the external URL.
  [main.rs](../../src-tauri/src/main.rs).
- [server.rs](../../src-tauri/src/server.rs): the hyper server and the router (order: `/api/system`,
  media, audio, the webhook, the notice routes, the bundle). [guard.rs](../../src-tauri/src/guard.rs):
  `check_request` and the action limiter. [http.rs](../../src-tauri/src/http.rs): responses and the
  streaming body. [assets.rs](../../src-tauri/src/assets.rs): `dist/` embedded at compile time.
- [notify/](../../src-tauri/src/notify/mod.rs): webhook, signature, envelope, hub, dedupe, the page
  stream and ISO time parsing. [text.rs](../../src-tauri/src/text.rs): `cleanText`.
- [system/](../../src-tauri/src/system/mod.rs): the shared reading and the parsers, with
  `windows.rs` (GetSystemTimes, GlobalMemoryStatusEx, GetSystemPowerStatus), `linux.rs` and
  `macos.rs`.
- [media/](../../src-tauri/src/media/mod.rs): the state, `friendly_app_name` and, on Windows,
  `windows.rs` (Windows.Media.Control on one worker thread).
- [audio/](../../src-tauri/src/audio/mod.rs): the capture lifecycle, [analyzer.rs](../../src-tauri/src/audio/analyzer.rs)
  (pure filters and maths, shared with later macOS work) and on Windows `windows.rs` (WASAPI loopback).
- [.github/workflows/desktop.yml](../../.github/workflows/desktop.yml): the bundle build on a tag or by
  hand. The `rust` job in [ci.yml](../../.github/workflows/ci.yml): fmt, clippy and tests.

## Key flows

1. Start: the single instance plugin hands a second launch to the first (it focuses its window).
   Read `HOMEBASE_HUB_TOKEN` once. Bind `127.0.0.1:<port>`; if that fails, show a dialog and exit.
   Start the server, then open the window on the server's URL. Only same-origin navigation is allowed.
2. A request: every page route runs its ordered checks as in the Node helper and fails closed; the
   bundle is served from memory with `Content-Type`, `X-Content-Type-Options: nosniff` and
   `Cache-Control: no-store` for `index.html` (immutable for the hashed files). Unknown paths are 404.
3. Windows system reading: one reading at a time, shared by concurrent requests; CPU over 1 s,
   power cached for 15 s.
4. Windows media: the first request starts one worker thread that reads the session manager every
   second and runs the six fixed commands; 60 s without a request stops it; after a crash it may
   restart once in 30 s.
5. Windows audio: one open `GET /api/audio/stream` starts one thread that listens to the default
   playback device in loopback, analyses 16 ms frames and sends four numbers; it stops within 2 s
   after the stream closes; a failure to open is remembered for 30 s as `unsupported`.
6. Quit: closing the window ends the app; the streams end and the work stops.

## Outside calls

The running app makes no external calls. Windows uses system APIs in-process: `GetSystemTimes`,
`GlobalMemoryStatusEx`, `GetSystemPowerStatus`, the Windows.Media.Control session manager, and
WASAPI (Core Audio) loopback with `timeBeginPeriod(1)` while the meter runs. No PowerShell and no
child process. macOS runs `/usr/bin/pmset -g batt` (absolute path, fixed arguments, no shell) and
reads CPU and memory from the Mach host; Linux reads `/proc` and `/sys`. Install-time only: the NSIS
and MSI installers use the WebView2 `downloadBootstrapper`, which may download the WebView2 runtime
from Microsoft, and only when it is missing (Windows 10 and 11 normally have it).

## Rules and invariants

- Loopback only; Host must be `127.0.0.1:<port>` or `localhost:<port>`. No `Access-Control-*`
  header, ever. The window page is same-origin with the API, so the guard checks work unchanged.
- The page has no Tauri IPC permission: no capability file, `withGlobalTauri` off. It talks only
  HTTP.
- No request data reaches a command or a system call. The only actions are the six fixed media
  commands and metering. Nothing about titles, audio values, notice titles or bodies, or the token
  is logged. There is no logging at all.
- Streams: the audio stream is one at a time, a new one ends the old one, a frame that the socket
  cannot take is dropped, never queued, and frames come at least 12 ms apart. The notice stream is
  one at a time with at most 20 lines waiting (the oldest is dropped) and a `{}` heartbeat every 25 s
  only while it is open.
- The capture runs only while a stream is open. Time and the clock are passed in; no sleeps in the
  hot loops; the sample loop allocates nothing.
- The unsigned installer triggers Windows SmartScreen ("More info", then "Run anyway").

## Tests

Rust, `cargo test` in `src-tauri` (unit and router tests): the guard order for every
check, the action limiter, the webhook (each check in order, signature, timestamp window, dedupe,
rate limit, bounded read), the envelope and `cleanText` parity, ISO time parsing, the hub and the
page stream (heartbeat, 20 pending lines, one stream at a time), the audio lifecycle with a fake
source (rate, stop after 2 s, restart gaps, dispose), the analyzer maths, the parsers, frame and
body formatting, the media body, `friendly_app_name`, the router with in-memory requests and a
real loopback socket. `cargo clippy -- -D warnings` and `cargo fmt --check` run in CI. The
Windows-only code (WASAPI, the media session, the system calls) is type-checked from Linux with
`cargo check --target x86_64-pc-windows-msvc` and has no runtime test yet.

## Known gaps and decisions

- The installers are unsigned. Windows SmartScreen shows "Windows protected your PC" (More info,
  Run anyway) until a code-signing certificate is added. macOS Gatekeeper will need an Apple
  Developer ID and notarization in stage 2.
- Windows runtime behaviour (loopback capture, media session, SmartScreen, the installer) is not
  yet verified on a real machine. WebView2 only makes the page's fullscreen element fill the
  window, so the app listens for `ContainsFullScreenElementChanged` and also sets the window
  fullscreen and back (`follow_page_fullscreen` in `lib.rs`); this is untested at run time.
- The Linux build was started under Xvfb and answered `GET /` and the API routes with curl; macOS
  was only type-checked for its system readings.
- macOS and Linux build with the same server and system readings, but media and audio report
  unavailable. macOS media and audio follow in a later stage.
- HomeBase still starts the Node app (`homebase.json` is unchanged) until the Windows build is
  installed and checked.
- `dist/` is embedded twice (by this server and by Tauri's own asset table) because
  `frontendDist` is required by the build; the cost is under 1 MB.
- `createdAt` is parsed as strict ISO 8601 (what `toISOString` writes); the Node helper accepted
  anything `Date.parse` does. A time without an offset is read as UTC.
- A body that stalls past 2 s closes the connection without an answer, as the Node helper does.
- Decision: Rust in-process instead of a sidecar, so no PowerShell child and no second program.
