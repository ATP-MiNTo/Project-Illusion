# Architecture

Cross-cutting rules and the feature index. Details are in [TECH_SPEC.md](TECH_SPEC.md).

## Components

```mermaid
flowchart LR
  subgraph Browser
    UI[Menu and pickers]
    STORE[(Settings store)]
    IN[InputSource]
    LOOP[Frame loop]
    GL[One WebGL renderer<br/>object and background]
    Q[Quality governor<br/>pure]
  end
  subgraph Local server on 127.0.0.1
    H[System helper<br/>GET /api/system<br/>GET /api/media<br/>POST /api/media/action<br/>GET /api/audio and /api/audio/stream<br/>GET /api/wake, POST /api/wake/on and /off<br/>GET /api/update, POST /api/update/check, /download, /defer, /install and /seen, desktop app only<br/>POST /api/update/pull, Node helper only (git fast-forward of main)<br/>GET /api/notify and /api/notify/stream<br/>POST /homebase/notify, signed, from HomeBase]
  end
  OS[macOS or Windows<br/>system readings, media player and system audio]
  HB[HomeBase<br/>local app, forwards app notices]

  UI --> STORE --> LOOP
  UI -- panel open or closed --> LOOP
  IN --> LOOP --> GL
  LOOP -- frame timing --> Q
  H -- CPU, memory, power --> Q
  Q -- level --> LOOP
  UI -- music bubble commands --> H
  H -- title, artist, position --> UI
  H -- loudness, bass, mid, treble --> IN
  H --> OS
  HB -- signed notice --> H
  H -- notice lines --> UI
```

The same server also exists in Rust, inside the desktop app (`src-tauri`, see
[features/desktop-app.md](features/desktop-app.md)). It serves the built bundle and every helper
route with the same checks. On Windows it reads the system, the media player and the system audio
in-process (no PowerShell, no child). On macOS the system audio is metered in-process through a
Core Audio process tap (no Swift, no child), and the media player is read and controlled through
`/usr/bin/pgrep` and `/usr/bin/osascript` with fixed scripts (Spotify, Music and YouTube Music in
Google Chrome), one short shared round at most every 2 s and no long-lived process. It also holds a
macOS power assertion while its window shows and the page's "Screen awake" setting is on, because a
WKWebView refuses the page's wake lock (in background mode, on Windows too, it holds the display
while the session is not locked, because the wallpaper's page cannot); `GET /api/wake` tells the page and `POST /api/wake/on` and
`/off` carry the setting. The desktop window loads the page from that server, so the
page is same-origin with the API and has no other channel. The one exception is the update check:
only the desktop app's Rust backend may ask GitHub for the next release and download it, and only
when the page asks (`POST /api/update/check`, `/download` or `/defer`; a saved update is also
looked up once at the next start), see [features/updates.md](features/updates.md). The app keeps
three small files in `update/` under its data folder for that (a saved update, its record and the
what's-new marker); the saved installer is verified again against the updater key before it is
installed.

## Frame flow

```mermaid
sequenceDiagram
  participant R as requestAnimationFrame
  participant L as Frame loop
  participant I as InputSource
  participant S as Scene
  participant Q as Quality governor

  R->>L: timestamp
  L->>L: apply frame cap, clamp delta
  L->>I: read state
  L->>S: update object (dt x objectSpeed), skipped at 0 or while hidden
  L->>S: update background (dt x backgroundSpeed), skipped at 0
  L->>S: place object for panel state and render once (see the render flow below)
  L->>Q: frame sample
  Q-->>L: level (only when it changes)
```

## Render flow

```mermaid
flowchart LR
  BG[Background pass<br/>1 sample, or 4 at Very high and Ultra] --> C[Canvas]
  OBJ[Object scene] -- below Very high: drawn straight on --> C
  OBJ -- Very high and Ultra --> T[Multisampled RGBA8 object target<br/>4 samples at Very high, 8 at Ultra<br/>box sized, transparent, premultiplied]
  T --> BR[Bright pass, blur at 1/2, 1/4, 1/8]
  T --> CO[Composite quad over the box<br/>obj + glow over the canvas]
  BR --> CO --> C
```

The glow (Ultra only; Very high skips the bright and blur passes) is made from the object layer only,
never from the background. The targets exist only while Very high or Ultra is the level in use, and they
cover only the object's box (the stage computes it each frame in drawing pixels, a multiple of 64 px
of allocation, reused), so memory scales with the object and not the screen (about 64 MB for a
1000 x 1000 px box at 8 samples, half that at Very high). Ultra also asks for a Display P3 canvas where the
screen and the browser allow it. See [features/star-look.md](features/star-look.md) and
[features/quality.md](features/quality.md).

With Enchant on, at High and above, the enchanted version of the background replaces the background
pass: it draws into its own HDR target, makes its own glow and composites onto the canvas. The Liquid
finish draws through the object target with its glow (from High up), and the Stardust finish draws
particles into its own HDR target over the object's square and lays them on the canvas. The enchanted
Fraser spiral (the Black hole) is one quad and points, and reads the object's blurred silhouette to
mirror it. See
[features/rich-effects.md](features/rich-effects.md).

## Reading flow

```mermaid
sequenceDiagram
  participant P as Page
  participant H as System helper
  participant Q as Quality governor

  P->>H: GET /api/system (every 15 s, only while visible)
  H-->>P: cpu, memory, power
  P->>Q: reading
  Q-->>P: level and whether Very high is allowed
```

## Media flow

```mermaid
sequenceDiagram
  participant B as Music bubble
  participant P as Media poller
  participant H as System helper
  participant M as Media player

  P->>H: GET /api/media (every 2 s, only while visible and the bubble is on)
  H->>H: zero-trust checks (path, Host, method, query, header, Origin, Sec-Fetch-Site)
  H->>M: read state (Node helper: Windows child process or macOS osascript; desktop app: in-process on Windows, pgrep and osascript on macOS)
  H-->>P: nine fields
  P-->>B: store change, DOM update only if a value changed
  B->>H: POST /api/media/action (one at a time)
  H->>M: fixed command
  B->>P: ask for a fresh state
```

## Sound flow

The diagram shows the Node helper. The desktop app meters the system audio in-process on Windows and
macOS, with no child process.

```mermaid
sequenceDiagram
  participant L as Frame loop
  participant S as Sound controller
  participant H as System helper
  participant A as Audio capture child

  S->>H: GET /api/audio (availability, once)
  S->>H: GET /api/audio/stream (only while a sound effect or Match pace is on, tab visible, level not Low)
  H->>H: zero-trust checks, one stream at a time
  H->>A: start (second child), stdin kept open
  A-->>H: {"l","b","m","t"} about 60 a second
  H-->>S: validated lines (drops frames while the socket is full)
  L->>S: step (smooth, beat flags)
  L->>L: level to backgrounds and colour, beats to the key queue (at most 2 a second)
  L->>L: with Match pace on, the pace factor scales the two motion clocks
  S-->>H: abort when not needed, the child stops within 2 s
```

## Notification flow

```mermaid
sequenceDiagram
  participant B as HomeBase
  participant H as System helper
  participant U as Hub
  participant N as Notify controller
  participant T as Toast and reactions

  B->>H: POST /homebase/notify (signed, at most 64 KiB)
  H->>H: path, Host, method, query, token, no Origin, type, length, rate limit
  H->>H: read bounded body, timestamp, HMAC, then parse and validate
  H-->>B: 202 (200 when the id was seen)
  H->>U: clean notice (older than 10 minutes: accepted, not shown)
  N->>H: GET /api/notify (once), then GET /api/notify/stream (only while on, available, visible)
  H->>H: zero-trust page checks, one stream at a time
  U-->>N: buffered notices not yet sent, then live ones, {} every 25 s
  N->>T: toast (8 s, queue of 5) and reaction presses (timers, markDirty)
```

## Cross-cutting rules

### Calls and performance

- No N+1 work. One reading every 15 s, never overlapping.
- One frame loop, one renderer, no per-frame allocations.
- Object and background have independent speeds. A speed of 0 freezes that layer.
- Nothing that scales with the number of objects or backgrounds runs each frame.

### Storage

- One `localStorage` entry, written when a setting changes: sliders on release, other controls on
  click. Never during a drag or in the frame loop.
- One IndexedDB record per imported model (mesh and name), written only on Save, rename and delete
  ([features/your-object.md](features/your-object.md)).

### Security

- Loopback only. No external calls, with one exception: the desktop app's Rust backend may fetch
  the update manifest and installer from this project's GitHub releases, only when the page asks
  (a check runs while `updateCheck` is on, as the automatic check at 03:00 local time, or when the person clicks the footer
  pill, opens the update dialog on a found update or starts its download), and installs only what the app's updater key signed. Under HomeBase the app may check and
  show an update, but never downloads, saves or installs one. See TECH_SPEC section 8. The desktop
  app's server keeps every rule below, and its page gets no Tauri IPC permission.
- The helper is zero trust: it reads the system, the media player and the system audio (as numbers
  only, never stored or sent) and its only action is six fixed media commands. The audio child is
  the second long-lived child: it runs only while one guarded `/api/audio/stream` is open. Page
  requests (`/api/system`, `/api/media`, `/api/audio`, `/api/wake` with `/on` and `/off`,
  `/api/update` with `/check`, `/download`, `/defer`, `/install`, `/seen` and (Node helper only) `/pull`, `/api/notify`) pass the
  path, Host, method, query, `X-Illusion-Client`, `Origin` and `Sec-Fetch-Site` checks, no body is
  allowed, commands are
  rate limited, and no CORS header is ever sent. HomeBase's `POST /homebase/notify` is the one other
  kind of request: it is not from the page, so it has its own ordered checks (path, Host, method,
  query, token, no `Origin` or `Sec-Fetch-Site`, JSON type, bounded length, rate limit, bounded read,
  timestamp, HMAC signature, then the envelope) and is the only route that takes a body (at most 64
  KiB, signed). No request input reaches a command line.

### Package boundaries

- `packages/*` are pure. Only the helper reads the OS. Only `persistence/` touches storage.

## Testing layers

Rust unit tests in `src-tauri` run in CI (`cargo test`), and so do the Vitest unit tests of the
pure packages (`pnpm test:coverage`, with a 90% line gate on `packages/*`). Planned: unit tests for
parsers in the app and component-level tests for the menu. A first set of Playwright acceptance
checks runs in the CI `e2e` job (see [features/testing.md](features/testing.md)).

## Feature index

| Feature | Doc | Status |
| --- | --- | --- |
| App shell and menu | [features/app-shell.md](features/app-shell.md) | Built |
| Objects | [features/objects.md](features/objects.md) | Built |
| Your object | [features/your-object.md](features/your-object.md) | Built |
| Backgrounds | [features/backgrounds.md](features/backgrounds.md) | Built |
| Enchant, Liquid and Stardust | [features/rich-effects.md](features/rich-effects.md) | Built |
| Pickers | [features/pickers.md](features/pickers.md) | Built |
| Colour | [features/colour.md](features/colour.md) | Built |
| White dwarf and Gravity | [features/star-look.md](features/star-look.md) | Built |
| Quality | [features/quality.md](features/quality.md) | Built |
| System helper | [features/system-helper.md](features/system-helper.md) | Built |
| Music bubble | [features/music-bubble.md](features/music-bubble.md) | Built |
| Sound | [features/sound.md](features/sound.md) | Built |
| Match pace | [features/match-pace.md](features/match-pace.md) | Built |
| Notifications | [features/notifications.md](features/notifications.md) | Built |
| Input | [features/input.md](features/input.md) | Built |
| Settings | [features/settings.md](features/settings.md) | Built |
| Wake lock and fullscreen | [features/wake-lock-and-fullscreen.md](features/wake-lock-and-fullscreen.md) | Built |
| Versioning | [features/versioning.md](features/versioning.md) | Built |
| Updates | [features/updates.md](features/updates.md) | Built |
| Desktop app | [features/desktop-app.md](features/desktop-app.md) | Partial |
| Background mode | [features/background-mode.md](features/background-mode.md) | Built |
| Screens | [features/screens.md](features/screens.md) | Built |
| Screensaver | [features/screensaver.md](features/screensaver.md) | Built |
| First-run welcome | [features/welcome.md](features/welcome.md) | Built |
| Presets | [features/presets.md](features/presets.md) | Built |
| Settings overlay | [features/settings-overlay.md](features/settings-overlay.md) | Built |
| Testing and CI | [features/testing.md](features/testing.md) | Partial |
