# System helper

Status: Built. PRD: [6.2](../PRD.md#62-security-and-privacy). Spec: [9](../TECH_SPEC.md#9-system-helper-api), [8](../TECH_SPEC.md#8-security). Related: [updates.md](updates.md), [quality.md](quality.md), [music-bubble.md](music-bubble.md), [sound.md](sound.md), [notifications.md](notifications.md).

## Purpose

Gives the page CPU, memory and power readings, and the current media player's state and six
commands, and meters the system audio as four numbers (loudness, bass, mid, treble), which a browser
cannot do itself. It is the only part of the app that acts on the computer, so it is zero trust.

## Data model

`GET /api/system`: `{ cpu: number | null, memory: number | null, power: 'mains' | 'battery' | 'unknown' }`.

`GET /api/media`: `{ available, active, playing, title, artist, app, position, duration, canSeek }`
(see [TECH_SPEC 9](../TECH_SPEC.md#9-system-helper-api)). `POST /api/media/<action>` with action
`play`, `pause`, `toggle`, `next`, `previous` or `restart`: 204, or `{"ok":false}` with 429 (one
command in flight, or 5 started in a second) or 503 (the command failed).

`GET /api/wake`: `{ held: boolean }`, always `false` here (the desktop app answers `true` while it
keeps the display awake; see [desktop-app.md](desktop-app.md)). `POST /api/wake/on` and
`POST /api/wake/off` (the page's "Screen awake" switch) answer `{"held":false}` here and do nothing.

`GET /api/app`: `{"available":false,"mode":"window","fullscreenApp":false,"locked":false,"covered":false,"paused":false,"saver":false,"autostart":false,"shortcut":null,"shortcutActive":false,"screens":[],"span":false,"canSpan":false,"saverAvailable":false,"saverOn":false,"saverAfter":10,"saverLook":"same","seeThrough":0,"desktop":false}` here (only the desktop app has a background mode, a tray and a settings window; see [background-mode.md](background-mode.md)). `GET /api/app/stream`, `POST /api/app/mode/window`, `POST /api/app/mode/background`, `POST /api/app/settings`, `POST /api/app/autostart/on` and `/off`, `POST /api/app/overlay/close` and `/drag`, `POST /api/app/shortcut/set/<combo>`, `/off`, `/default`, `/record/on` and `/record/off`, `POST /api/app/apply/<on|off>/<minutes>/<same|id>/<see-through>`, `POST /api/app/screen/<0 to 7>/number`, `POST /api/app/screen/<1 to 7>/same`, `/nothing` and `/look/<id>`, `POST /api/app/span/on` and `/off`, `POST /api/app/saver/on`, `/off`, `/after/<1|5|10|15|30>`, `/look/same|<id>` and `/preview` and `POST /api/app/delete-data` pass the same checks and then answer 404 here.

`GET /api/update`, `POST /api/update/check`: `{"supported":false}` here; `POST /api/update/download`,
`/defer` and `/install`: 409 `{"ok":false}`; `POST /api/update/seen`: 204. `GET /api/update` adds
`"source":true` when the repository root is a git checkout (found once at start). `POST
/api/update/pull` (Node helper only) fast-forwards a clean `main` checkout from `origin main` with six
fixed `git` commands (`src/update/git.ts`: `rev-parse --show-toplevel`, `symbolic-ref --short HEAD`,
`status --porcelain --untracked-files=no`, `fetch --no-tags origin main`, `rev-list --count
HEAD..FETCH_HEAD`, `merge --ff-only FETCH_HEAD`; no shell, root from the module path, 60 s for the
fetch and 15 s for the rest, small output limit, output never logged), one at a time (409), one per 30
s (429), and answers `{"result":"updated|up-to-date|not-repo|not-main|dirty|failed"}`. See
[updates.md](updates.md). Only the desktop app
updates itself (see [updates.md](updates.md)); the stub passes the same guard as the media routes
(GET for the state, POST with `Origin` for the others) and makes no network call.

`GET /api/notify`: `{ available }` (a HomeBase token is set). `GET /api/notify/stream`: one notice per
line, `{}` as heartbeat. `POST /homebase/notify`: HomeBase's signed message, answered 202, 200
(seen before) or an error with `{"error":"..."}` (see [notifications.md](notifications.md)).

`GET /api/audio`: `{ available, reason }`. `GET /api/audio/stream`: newline-delimited
`{"l","b","m","t"}`, about 60 a second (see [sound.md](sound.md)).

## Code map

- [index.ts](../../services/system-helper/src/index.ts): the Vite plugin for the dev and preview servers.
- [handler.ts](../../services/system-helper/src/handler.ts): method, Host, path and response.
- [reader.ts](../../services/system-helper/src/reader.ts): the shared reading, CPU sampling, power cache.
- [parsers.ts](../../services/system-helper/src/parsers.ts), [exec.ts](../../services/system-helper/src/exec.ts).
- [media/handler.ts](../../services/system-helper/src/media/handler.ts): the media routes, the rate
  limit and the responses.
- [media/guard.ts](../../services/system-helper/src/media/guard.ts): the zero-trust request checks and
  the action limiter. Pure, so it can be tested with plain objects.
- [media/types.ts](../../services/system-helper/src/media/types.ts): the action allow-list, the state
  shape and the text and number cleaning.
- [media/windows.ts](../../services/system-helper/src/media/windows.ts) and
  [media.ps1](../../services/system-helper/scripts/media.ps1): the persistent PowerShell child and
  the script that wraps the Windows media session API.
- [media/macos.ts](../../services/system-helper/src/media/macos.ts): the fixed `osascript` scripts.
- [media/service.ts](../../services/system-helper/src/media/service.ts): picks the backend by system.
- [wake/handler.ts](../../services/system-helper/src/wake/handler.ts) and
  [update/handler.ts](../../services/system-helper/src/update/handler.ts): the stubs for the routes
  that only the desktop app answers for real (see Known gaps). Both are mounted by
  [index.ts](../../services/system-helper/src/index.ts).
- [bin-paths.ts](../../services/system-helper/src/bin-paths.ts): the absolute paths of the Windows
  PowerShell, `osascript`, `pgrep`, `swiftc` and `xcode-select`.

- The notice routes, the webhook and the hub are in the `src/notify/` folder, listed in
  [notifications.md](notifications.md). `checkRequest` also guards the two `/api/notify` paths.
- The audio routes, capture child and capture programs are listed in [sound.md](sound.md).
  [media/guard.ts](../../services/system-helper/src/media/guard.ts) is shared: `checkRequest` guards
  the media and the audio paths. [line-splitter.ts](../../services/system-helper/src/line-splitter.ts)
  is shared by both children (8 KiB cap for media, 256 characters for audio).

- The desktop app runs the same helper in Rust, in-process: see [desktop-app.md](desktop-app.md).
  The macOS media control is [media/macos.rs](../../src-tauri/src/media/macos.rs) (the same scripts,
  separator, cache and single flight as `media/macos.ts`; the process runner is
  [macos_exec.rs](../../src-tauri/src/macos_exec.rs)) and the macOS meter is
  [audio/macos.rs](../../src-tauri/src/audio/macos.rs), a Core Audio tap in-process with no Swift.
  Routes, bodies, status codes, the check order and the limits are the same; the Node plugin above
  stays the helper for `pnpm dev` and `pnpm start`.

## Key flows

1. Request arrives; check Host, method and path.
2. Take or share a reading; return it. Concurrent requests share one reading in flight.
3. On failure return `null` or `unknown` for that value.
4. Media request: run the checks in order (path, Host, method, query, `X-Illusion-Client`, `Origin`,
   `Sec-Fetch-Site`, no body); on any failure answer 400, 403, 404 or 405 and do nothing else. A
   state request returns the backend's validated state. An action request takes the limiter (one in
   flight, 5 a second, else 429), sends the fixed command and answers 204 or 503 `{"ok":false}`.
5. Windows: the first valid request starts one `powershell.exe` child on `media.ps1`. It prints a
   JSON line when the state changed; Node keeps the last valid one. On Windows the app id is
   turned into a plain name in TypeScript (`friendlyAppName`), for example
   "music.youtube.com-5929F88E_vezhnr0wkvrcy!App" becomes "music.youtube.com". Commands are written as one of
   six fixed words. 60 s without a request, or the server closing, kills it. If it exits, it may
   restart once every 30 s. macOS: at most one round every 2 s, shared and cached: `/usr/bin/pgrep -x` per app, then
   `/usr/bin/osascript` only for apps that run.

6. Audio request: the same checks as a media state `GET`. `/api/audio` answers availability.
   `/api/audio/stream` opens the one audio session (a previous stream ends), starts the audio child,
   forwards validated frames and drops them while the socket is full, and closes the session when the
   request closes. The child stops 2 s after the last stream closes and when the server closes.

## Outside calls

No network. In the desktop app on Windows nothing is run: system readings, media and audio use
system APIs in-process (no PowerShell, no child). In the desktop app on macOS the audio meter is
in-process too (no `swiftc`, no child); only `pmset`, `pgrep` and `osascript` run, by absolute path
with fixed arguments and no shell, one at a time, from a blocking thread, with a 4 s timeout, and at
most three `pgrep` and three `osascript` runs per 2 s round (Spotify, Music, Google Chrome). Notices: `HOMEBASE_HUB_TOKEN` from the environment, nothing else. The Node helper on macOS reads power with `pmset -g batt` and memory with `vm_stat`,
both by name through `PATH`; for media, `/usr/bin/pgrep -x Spotify` and
`-x Music` (exit 0 means running, so no app is launched and no "where is" prompt appears), then
`/usr/bin/osascript` with fixed scripts for the running apps (macOS asks once per app to allow
Automation). The script joins its fields with the ASCII unit separator (31), so a title with a
newline cannot shift the fields. Windows: a PowerShell `Win32_Battery` query; for media, one persistent
`%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File <media.ps1>` child.
Linux: power from `/sys/class/power_supply` with `fs/promises` (a fixed path, no shell, no input): the `type` and `online` files of at most 16 entries, at most 64 bytes each. A Mains or USB supply with `online` 1 is mains; otherwise any Battery is battery; no battery counts as mains; an unreadable folder is `unknown` (`parsePowerSupplies` in parsers.ts). Other systems: CPU and memory from `os`, power `unknown`. Power cached 15 s. CPU from two
`os.cpus()` snapshots 1 s apart.

Audio lines are validated as four finite numbers (clamped to 0 to 1) and rebuilt with three
decimals; frames closer than 12 ms (`MIN_FRAME_GAP_MS`) are dropped. The Windows meter asks for a 1 ms
timer (`timeBeginPeriod`) while it runs, so its 16 ms frames are steady, and sleeps until the next
frame is due (about 60 wakeups a second, not 1000); the capture buffer holds a second, so draining
once a frame loses nothing. The macOS meter uses a 16 ms
`DispatchSourceTimer`. Source changes recompile the macOS binary, because the cache folder is named
after the hash of the source.

Audio: Windows runs `powershell.exe` on `audio.ps1` (the same absolute path and arguments as media).
macOS runs `/usr/bin/xcode-select -p`, then `/usr/bin/swiftc -O -o <bin> <copy>` once per source
hash, then the compiled program from `.start-cache/audio-tap/<hash>/`.

## Rules and invariants

Loopback only (`127.0.0.1`, strict port, `cors: false` in the Vite config). `/api/system`: `GET`
only; a Host other than `127.0.0.1:<port>` or `localhost:<port>` gets 403, another method 405, a
query string 400. Three values and nothing that identifies the machine. Never `os.loadavg()`.

Media is zero trust and fails closed. Every `/api/media` request is checked in this order: path in
the allow-list (404), Host (403), method (405 with `Allow`; `OPTIONS` is 405), no query (400),
`X-Illusion-Client: 1` (403), `Origin` equal to the page's own origin when present and required for
`POST` (403), `Sec-Fetch-Site` `same-origin` when present, or `none` for a `GET` (403), no body
(400). No `Access-Control-*` header is ever sent, so a preflight fails and no other origin can read
an answer. A request that fails a check starts no process and runs no command. At most one command
is in flight and at most 5 start per second (429). The action names, the Windows command words and
the macOS scripts are constants; request data never reaches a command line, an argument or stdin.
The child's script path is resolved from the module location. Child output lines over 8 KiB are
ignored and fields are validated. Text fields are trimmed, stripped of control characters and cut
to 200 characters. Nothing about the media is logged. Media executables are started by absolute path (`src/bin-paths.ts`), never through PATH (the
readings' `vm_stat`, `pmset` and battery `powershell.exe` are the exception, see Known gaps);
`SystemRoot` is used only when it is an absolute Windows path without `"<>|?*`, else `C:\\Windows`.
No shell: `execFile` or `spawn` with
`shell: false`, fixed arguments, a timeout. Reads are asynchronous and never block the server.

Two kinds of request reach the helper. Page requests (`/api/system`, `/api/media`, `/api/audio`,
`/api/wake` and its `/on` and `/off`, `/api/update` and its six POST routes, `/api/notify`, `/api/app` and its stream, two mode routes and settings route) keep
every rule above. HomeBase's `POST /homebase/notify` is not a page request, so
it does not use `checkRequest` and has its own checks, in order, failing closed, with short fixed
JSON errors and no `Access-Control-*` header: path exactly (sub-path 404), single Host (403), POST
only (405 with `Allow: POST`), no query (400), token set (503), no `Origin` or `Sec-Fetch-Site`
(403), `application/json` (415), no `Transfer-Encoding` and a `Content-Length` of 1 to 65536
(400, 411, 413), rate limit of 10 a second with burst 30 (429), a body read of at most the stated
length within 2 s, timestamp within 300 s and HMAC-SHA256 signature (401), the envelope (422). It
is the only route that takes a body. The token is read once from `HOMEBASE_HUB_TOKEN` and never
logged. Details: [notifications.md](notifications.md).

Audio is zero trust like media: `/api/audio`, `/api/audio/stream` and `/api/wake` get exactly the checks of a
media state `GET` (the wake and update POST routes the checks of a media action `POST`), never an `Access-Control-*` header, and a failed check starts nothing. At most one
stream and one audio child; the child stops within 2 s after the last stream closes and when the
server closes or the process exits; it restarts at most once every 30 s; its stdin accepts no
commands; each line is capped at 256 characters and validated; audio values are never logged. The
macOS binary is run only from the folder named after the hash of the current source, owned by this
user, not a link and not group or world writable. Details: [sound.md](sound.md).

## Tests

Planned: parser unit tests from saved command output; run on macOS and Windows runners. Security
tests for the media routes: wrong Host, missing header, foreign `Origin`, `POST` without `Origin`,
`Sec-Fetch-Site: cross-site`, `OPTIONS`, query string, body, unknown action, wrong method, no
`Access-Control-*` header, and the rate limit. Plus text cleaning, the line splitter cap, child
output validation and the process lifetime with a fake child. Tests are not written yet (deferred
by the owner).

Notification tests are planned in [notifications.md](notifications.md).

Audio tests are planned in [sound.md](sound.md): guard tests for the two audio paths, the line
parser, the stream limit, backpressure, the child lifetime with a fake child and the macOS hash
folder checks. Not written yet (deferred by the owner).

## Known gaps and decisions

- The 0.2.0 readers still resolve `vm_stat`, `pmset` and `powershell.exe` (battery) through PATH.
  They should move to absolute paths later.
- macOS memory is pages active, wired and held by the compressor, over total memory, from `vm_stat`.
  Verify it against Activity Monitor.
- The Windows battery query depends on PowerShell being on the path. Statuses 1, 4 and 5 count as
  battery; no battery counts as mains.
- On macOS and Windows, none of this has been run yet (the build session had Linux only). This
  includes `media.ps1` and the `osascript` scripts of 0.6.0: the owner must try them (see the
  0.6.0 changelog).
- Decision: Windows uses Windows PowerShell 5.1 (`powershell.exe`), not `pwsh`, because the WinRT
  projection works only there. `-ExecutionPolicy Bypass` applies to this one process and this one
  shipped file.
- Decision: the Windows state refreshes about once a second, so a command waits 450 ms before it
  answers, and the page then sees the new state.
- Decision: the Node helper on macOS supports Spotify and Music only, and asks neither to start.
  YouTube Music in Google Chrome (0.14.0) is in the desktop app's Rust backend only, so the
  development server stays as it was; the owner can port it later.
- `/api/update` exists here as a stub (`services/system-helper/src/update/handler.ts`, mounted in
  both the dev and the preview server), so the page has one contract. The page shows no update
  control when `supported` is false.
- `/api/app` exists here as a stub (`services/system-helper/src/app/handler.ts`): the state says `available: false`, so the page shows no app-mode control; the other routes answer 404 after the checks.
- `GET /api/wake` and `POST /api/wake/on` and `/off` exist here too, with the same guard, and always
  answer `{"held":false}`: only the desktop app holds a power assertion. The page then uses the
  browser's own wake lock, and the switch only changes the page's own request.

- `audio.ps1` and `audio-tap.swift` are reviewed against the Windows Core Audio and macOS 14.2
  process tap APIs but were not compiled or run (Linux build session). The owner must try them
  (see the 0.7.0 changelog and [sound.md](sound.md)).
