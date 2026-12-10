# System helper

Status: Built. PRD: [6.2](../PRD.md#62-security-and-privacy). Spec: [9](../TECH_SPEC.md#9-system-helper-api), [8](../TECH_SPEC.md#8-security). Related: [quality.md](quality.md), [music-bubble.md](music-bubble.md).

## Purpose

Gives the page CPU, memory and power readings, and the current media player's state and six
commands, which a browser cannot do itself. It is the only part of the app that acts on the
computer, so it is zero trust.

## Data model

`GET /api/system`: `{ cpu: number | null, memory: number | null, power: 'mains' | 'battery' | 'unknown' }`.

`GET /api/media`: `{ available, active, playing, title, artist, app, position, duration, canSeek }`
(see [TECH_SPEC 9](../TECH_SPEC.md#9-system-helper-api)). `POST /api/media/<action>` with action
`play`, `pause`, `toggle`, `next`, `previous` or `restart`: 204 or `{"ok":false}`.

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

## Outside calls

No network. macOS: `pmset -g batt` and `vm_stat`; for media, `/usr/bin/pgrep -x Spotify` and
`-x Music` (exit 0 means running, so no app is launched and no "where is" prompt appears), then
`/usr/bin/osascript` with fixed scripts for the running apps (macOS asks once per app to allow
Automation). The script joins its fields with the ASCII unit separator (31), so a title with a
newline cannot shift the fields. Windows: a PowerShell `Win32_Battery` query; for media, one persistent
`%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File <media.ps1>` child.
Other systems: CPU and memory from `os`, power `unknown`. Power cached 15 s. CPU from two
`os.cpus()` snapshots 1 s apart.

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
to 200 characters. Nothing about the media is logged. Media executables are started by absolute path (`src/bin-paths.ts`), never through PATH;
`SystemRoot` is used only when it is an absolute Windows path without `"<>|?*`, else `C:\\Windows`.
No shell: `execFile` or `spawn` with
`shell: false`, fixed arguments, a timeout. Reads are asynchronous and never block the server.

## Tests

Planned: parser unit tests from saved command output; run on macOS and Windows runners. Security
tests for the media routes: wrong Host, missing header, foreign `Origin`, `POST` without `Origin`,
`Sec-Fetch-Site: cross-site`, `OPTIONS`, query string, body, unknown action, wrong method, no
`Access-Control-*` header, and the rate limit. Plus text cleaning, the line splitter cap, child
output validation and the process lifetime with a fake child. Tests are not written yet (deferred
by the owner).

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
- Decision: macOS supports Spotify and Music only, and asks neither to start.
