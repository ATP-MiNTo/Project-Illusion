# Project Illusion

An ambient optical illusion app that runs on localhost and loops forever on a second monitor.
Background: [docs/PRD.md](docs/PRD.md), [docs/TECH_SPEC.md](docs/TECH_SPEC.md) and
[docs/architecture.md](docs/architecture.md).

## Repo map

Built in 0.2.0 (milestones M1 to M6). Unit tests: Vitest for `packages/*` (`*.test.ts` next to the code) and
`cargo test` in `src-tauri`. Playwright acceptance checks are in `e2e` (`pnpm e2e`). Other TypeScript tests are deferred and not present.

- `apps/web` - Vite and TypeScript, Three.js, plain DOM menu. `app/`, `store/`, `viewport/`,
  `objects/`, `backgrounds/`, `input/`, `quality/`, `update/`, `persistence/`, `test/`.
- `packages/schema` - settings types and zod validation, and the notice types.
- `packages/geometry` - impossible shape data, pure.
- `packages/pace` - works out the Match pace factor from the audio numbers, pure.
- `packages/quality` - quality decision logic, pure.
- `packages/colour` - theme colour calculation, pure.
- `services/system-helper` - Vite plugin that reads CPU, memory and power, reads and controls the
  media player (six fixed commands) and meters system audio as numbers only, on macOS and Windows.
  Zero trust: see Security. Also receives HomeBase's signed notices.
- `src-tauri` - the Tauri 2 desktop app: the helper rewritten in Rust (server, guards, webhook,
  hub, system, media, audio, update) serving the embedded `dist/`, plus the two app modes (window and
  background, the wallpaper), the tray icon, the settings window, the settings overlay and the
  recordable global shortcut (Ctrl+Alt+I by default) (`appmode.rs`, `shortcut.rs`, `desktop/`). On Windows it reads the system, the
  media player and the audio in-process, with no PowerShell. On macOS (Apple Silicon) the audio is
  a Core Audio tap in-process and the media goes through `osascript` with fixed scripts. Zero
  trust: see Security.
- `homebase.json` - the manifest HomeBase reads (start command, notifications).
- `e2e` - Playwright specs (a first set). `scripts` - start and check scripts.
- `docs` - PRD, tech spec, architecture, one doc per feature, plans.

No React and no Zustand.

## Feature docs

- `docs/features/<feature>.md` is the source of truth for each feature, and
  `docs/architecture.md` for cross-cutting rules and the feature index.
- Read the feature docs a task touches before starting, and follow them.
- A change to a feature's behaviour, data, flows, files or tests updates its doc in the same PR.
- A new feature adds a doc from the template in `docs/features/README.md` and a row in the index.
- When code and doc disagree, fix the one that is wrong in the same PR.

## Commands

```sh
pnpm install
pnpm dev             # development server
pnpm start           # build if the source changed, serve, open the browser [--port N] [--no-browser]
pnpm typecheck       # also: lint, format:check, build, bundle-check
pnpm test            # Vitest unit tests; test:coverage adds the 90% line gate on packages/*
pnpm desktop:dev     # the desktop app in development (needs Rust)
pnpm desktop:build   # unsigned installers in src-tauri/target/release/bundle
pnpm docs-check
pnpm version-check   # add `--base origin/main` to compare
pnpm paths-check
pnpm check           # everything, in CI order (not e2e)
pnpm e2e             # Playwright checks; needs a browser: pnpm exec playwright install chromium
```

Not yet present, because those tests are deferred: `test:scripts`.

## Security

- Bind `127.0.0.1` only. The system helper rejects any other Host header.
- The helper reads the system, the media player and the system audio. Its only actions are six
  fixed media commands (play, pause, toggle, next, previous, restart) and metering audio as numbers
  only (loudness, bass, mid, treble), which are never stored or sent anywhere. `GET /api/system` takes
  no parameters. Page requests: every `/api/media`, `/api/audio`, `/api/wake` (also `POST /api/wake/on`
  and `/off`), `/api/update` (also `POST /api/update/check`, `/download`, `/defer`, `/install`, `/seen` and `/pull`, the last in the Node helper only), `/api/app` (also `GET /api/app/stream`, `POST /api/app/mode/window` and `/background`,
  `POST /api/app/settings`, `POST /api/app/autostart/on` and `/off`,
  `POST /api/app/overlay/close` and `/drag`, `POST /api/app/shortcut/set/<combo>`, `/off`,
  `/default`, `/record/on` and `/record/off`,
  `POST /api/app/apply/<on|off>/<1|5|10|15|30>/<same|look id>/<0 to 75, step 5>`,
  `POST /api/app/screen/<1 to 7>/same`, `/nothing` and `/look/<id>`, `/screen/<0 to 7>/number`, `POST /api/app/span/on` and `/off`,
  `POST /api/app/saver/on`, `/off`, `/after/<1|5|10|15|30>`, `/look/same` and `/look/<id>` and `/preview`,
  `POST /api/app/see-through/<0 to 75, step 5>` and `POST /api/app/delete-data`) and `/api/notify` request is
  checked in order, failing closed: path allow-list, single Host, method (`OPTIONS` refused), no
  query, `X-Illusion-Client: 1`, `Origin` (required for `POST`), `Sec-Fetch-Site`, no body. Never
  send an `Access-Control-*` header. Commands are rate limited. No request data reaches a command
  line. Do not log media titles, audio values, notice titles or bodies, or the token.
- HomeBase's `POST /homebase/notify` is not a page request and has its own ordered checks (path,
  Host, method, query, token, no `Origin` or `Sec-Fetch-Site`, JSON type, bounded `Content-Length`,
  rate limit, bounded timed read, timestamp, HMAC signature with `HOMEBASE_HUB_TOKEN`, then the
  envelope). It is the only route that takes a body (max 64 KiB, signed). Verify the signature
  before parsing; clean text; ignore `data`; never log or echo the token.
- Run OS commands without a shell, with fixed arguments. There are at most two long-lived
  children: the PowerShell media script (Windows) and the audio child. Both are started from paths
  resolved from the module, never from input. The one exception: on `POST /api/update/pull` only,
  the Node helper may run `git` (from `PATH`) with these fixed argument lists, in the repository root
  resolved from the module (never from input or the working folder), each with its own timeout (60 s
  for the fetch, 15 s for the others) and a small output limit: `rev-parse --show-toplevel`,
  `symbolic-ref --short HEAD`, `status --porcelain --untracked-files=no`,
  `fetch --no-tags origin main`, `rev-list --count HEAD..FETCH_HEAD` and `merge --ff-only FETCH_HEAD`.
  It runs them only for a checkout that is on `main` with no tracked changes, one pull at a time and at
  most one every 30 s, and never logs their output or the remote address. The desktop app has no
  such route.
- The notice stream (`GET /api/notify/stream`) is one at a time, with a heartbeat timer that exists
  only while it is open, at most 20 lines waiting for a slow socket, and is ended when the server
  closes.
- The audio child runs only while one `GET /api/audio/stream` is open: one stream at a time, stopped
  within 2 s after the last one closes and when the server closes, restarted at most once every 30
  s, output validated line by line, and its stdin accepts no commands. Windows compiles the
  shipped inline C# of `audio.ps1` in memory. macOS compiles the shipped `audio-tap.swift` locally
  on first use into `.start-cache`, in a folder named after the hash of that source, and runs
  nothing else. No prebuilt binary, no third-party code, no downloaded file, except the desktop
  app's signed update (see the external call exception below).
- The desktop app's Rust server keeps every rule above (same checks, same order, same limits),
  binds `127.0.0.1` only and gives the page no Tauri IPC permission (no capability file). On
  Windows the audio capture and media session run in-process (no PowerShell, no child). On macOS
  the audio tap runs in-process (no Swift, no `swiftc`, no child) and the media runs
  `/usr/bin/pgrep` and `/usr/bin/osascript` with compile-time constant scripts, by absolute path,
  no shell, one at a time. Nothing about them is logged.
- The desktop app writes only these small files. Four are in `<app data>/update/`: a downloaded update saved
  for the next start (`pending.bin` and `pending.json`, at most 512 MiB, written to a temp file and
  renamed), the what's-new marker (`whatsnew.json`, written just before an install) and, on Windows
  in install mode only, `install.exe` (the verified installer, removed by the next start). The
  fifth is `<app data>/app.json` (`{"mode":"window"|"background","shortcut":"<combo>"|"off","screens":{"<key>":"same"|"nothing"|"look:<id>"},"span":bool,"saver":{"on":bool,"after":1|5|10|15|30,"look":"same"|"look:<id>"},"seeThrough":0..75}`,
  at most 4 KiB, a temp file then a rename; read once at start, each field with its own default;
  fields of older versions, such as `startIn`, are ignored).
  On Windows and macOS the start at sign-in is the system's own entry, made and removed by the
  app on request (Windows: the HKCU Run value `Project Illusion`; macOS: a LaunchAgent plist
  `Project Illusion.plist` in `~/Library/LaunchAgents`), never kept in a file of ours. The
  webview saves the settings export (`illusion-settings.json`) in the person's Downloads folder,
  only on their click: only a `blob:` link made by the app's own page is accepted, the name is
  never overwritten and every other download is refused. "Delete data" (the page asks, then the
  app) removes `app.json` and the `update` folder (fixed names, only inside the app's own data
  folder, never a path from input), turns the start at sign-in off, clears the webview's data and
  quits.
  Install mode (`--install-update`, run by HomeBase) has no window, server, network or hub call and
  starts one short-lived child, the installer (Windows), or swaps the `.app` bundle in process
  (macOS). The saved installer is verified again against the updater key before it is installed,
  at the next start (before the window exists) or on "Restart and update now". Never log their
  contents.
- The tray icon, the settings window, the settings overlay, the screen number label and the global
  shortcut are Rust-only (no capability file, no IPC for the page): the page asks over the guarded
  routes, and the overlay is dragged by Rust's own `start_dragging`. A combination reaches the
  shortcut plugin only as the typed value `shortcut.rs` parsed by allow-list; the new one is
  registered and saved before the old one is dropped, and while the page records the shortcut is
  let go for 30 s at most. Combinations are never logged. One thread (`desktop/panels.rs`) does all
  of this in order; the event loop's thread only sends it messages.
- The display is kept awake while the page's "Screen awake" setting is on: on macOS by one IOKit
  assertion (window mode: while the window shows; background mode: while the session is not
  locked), on Windows in background mode only by one display power request
  (`PowerCreateRequest`), both in-process. The screensaver adds no hold.
- Background mode (Windows and macOS) runs one polling thread, only while the
  wallpaper shows, that reads whether a full-screen app runs, the screen is locked or windows
  cover the desktop, with in-process system calls, no shell and no child. It never reads, keeps or
  logs a window title. `GET /api/app/stream` is one at a time (a new one ends the old one), with a
  heartbeat timer that exists only while it is open and at most 20 lines waiting, and is ended when
  the server closes. The mode switch is rate limited (one in 2 s).
  The screensaver adds one idle thread, only while it is on or previewing, that reads the idle time
  (`GetLastInputInfo` on Windows, Core Graphics on macOS) with in-process calls, no shell and no
  child, and one full-screen window (`saver`) on the primary screen; it never holds the system awake.
- An imported `.glb` stays on this computer: read only by the app's own strict parser
  (`packages/geometry/src/glb.ts`, no glTF loader), nothing in it is fetched, and it is never sent to
  the helper or anywhere.
- No `innerHTML` with variable content. No third-party scripts, fonts or CDNs at runtime.
- The desktop app opens one outside address in the person's browser: the About page's link to
  `https://github.com/ATP-MiNTo/Project-Illusion` (a constant). The page has no IPC, so its
  navigation guard refuses every address except its own page and, for exactly that constant, asks
  the system to open it (Windows `ShellExecuteW` with the constant wide string and "open"; macOS
  `/usr/bin/open` by absolute path with the constant as the only argument, no shell), at most once
  in 2 s. Nothing from input reaches the call and the app makes no network request itself.
- No external network calls, with one narrow exception: only the desktop app's Rust backend may
  make one request type, the update check and download against the GitHub releases of
  `ATP-MiNTo/Project-Illusion`, only when the page asks (`POST /api/update/check`, `/download` or
  `/defer`; a saved update is also looked up once at the next start) and a check runs when the
  `updateCheck` setting is on (the automatic check, daily at 03:00 local time) or when the person clicks the footer pill. It accepts
  only installers signed with the app's updater key, and nothing about the user is sent. The page
  gets no Tauri IPC and never reaches GitHub; the Node helper makes no such call, apart from the one
  below. Do not log the
  notes, the address or the key. Another outside call is the Node helper's `git fetch` of the
  checkout's own `origin main`, only on `POST /api/update/pull` (the browser build's update pill click);
  it sends nothing about the user and the desktop app never makes it. The one other call is the loopback hub request
  (`POST http://127.0.0.1:<port>/hub/v1/self/update`, never again once HomeBase has accepted, with
  HomeBase's bearer token), made by the Rust backend only under `HOMEBASE_DESKTOP_UPDATE=1`, never
  from the page; do not log the token, address or body.
- Test hooks exist only in the e2e build.

## Calls and storage

- No N+1 work: no repeated reads, requests or commands inside loops.
- One system reading every 15 s, never overlapping, none while the tab is hidden.
- No per-frame allocations and no storage writes in the frame loop.
- Settings are one `localStorage` entry, validated on every read. The one other key is the time of the last update check (a single number, validated, written once per check, read only at start).

## Package boundaries

`packages/*` are pure: no DOM, no Node APIs, no Three.js, no storage, no clock. Time is passed in.
Only `services/system-helper` reads the operating system. Only `persistence/` touches
`localStorage`. Backgrounds read `InputSource`, never DOM events. The one other store is the imported
models' meshes and names in IndexedDB (`persistence/model-store.ts`).

## Testing

Vitest unit tests for `packages/*` are written and gated in `pnpm check` and CI. A first set of
Playwright checks runs in the CI `e2e` job (not in `pnpm check`). The script tests are deferred by
the owner; the rules below are the plan for them.

- Vitest, with tests next to the code. 90% line coverage gate on `packages/*`.
- Playwright for acceptance checks. Never hard-code a browser path.
- Scripts and tests run unchanged on macOS and Windows.

## Versioning

Every merged change bumps `VERSION` and adds a dated entry to `CHANGELOG.md`. No "Unreleased"
section. A feature raises the minor number; a fix, docs or chore change raises the patch number. A
breaking change (settings, stored data or the HomeBase contract no longer compatible) raises the
major number, only with the owner's explicit approval.

## Commits, branches and pull requests

- Commits are authored by the owner with the Git name and email already configured. Never change
  that configuration.
- No AI attribution anywhere: no co-author trailers, session links or "generated with" text in
  commits, PR text, code or docs.
- Conventional Commits (`feat:`, `fix:`, `docs:`, `chore:`, `test:`, `refactor:`). No markdown in
  commit messages.
- Branch names: `type/short-title-in-kebab-case`, where type is `feat`, `fix`, `doc` or `chore`.
- No tickets and no ticket section.
- Do not push and do not open a pull request. Write the PR title and body for the owner to copy.

PR body:

```
# Overview
[Brief summary of the PR]

# Change
- [x] [Specific change made]

Note: [Essential context or deployment notes only]
```

## Agent workflow

Follow for every task, in order, without skipping:

1. Tracer (Haiku): explore, map dependencies, return a context brief.
2. Coder (Sonnet): implement and test from the brief. The lead never writes the first implementation.
3. Audit (lead): line-by-line review for repeated work, inefficient loops, redundant calls,
   performance, security and rule breaks. Send itemised corrections back until it passes.
4. Hand-off (lead): after approval only, write the PR text. Do not push or open the PR.

Keep to the task. Flag unrelated debt briefly without rewriting it. If an instruction is ambiguous,
ask, with a recommended answer. On an unexpected blocker, stop and tell the owner.

Update this file only on milestones or core architecture changes.
