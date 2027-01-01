# Project Illusion: Technical Specification

Companion documents: [PRD.md](PRD.md), [architecture.md](architecture.md).

## 1. Summary

A static Vite app served on `127.0.0.1`, rendering with Three.js, plus a small Vite plugin (the
system helper) that reports system CPU, memory and power, reads and controls the media player,
meters the system audio, relays HomeBase notices, and answers the update and wake routes (as
unsupported there). The same server is also built in Rust inside a Tauri 2 desktop app
(`src-tauri`) that Windows, macOS and Linux users install from one file.

## 2. Stack

| Tool | Version |
|---|---|
| Node | 22 (`.nvmrc`; `engines` says 22.12 or later) |
| pnpm | 10.28.0 (`packageManager`), workspaces |
| TypeScript | 5.9.3 |
| Vite | 8.3.8 |
| Three.js | 0.186.1 |
| Vitest | 5.1.2 |
| Playwright | 1.64.1 |
| ESLint | 10.15.0 |
| Prettier | 3.10.1 |
| Zod | pin the current 4.x at M1 |
| Tauri | 2.x (`@tauri-apps/cli` 2.13.1, crate versions in `src-tauri/Cargo.lock`) |
| Rust | stable, edition 2021, `rust-version` 1.90 (the desktop app only) |

Pin exact versions. If two do not work together, stop and tell the owner. Vitest and Playwright are
not installed yet, because tests are deferred (see section 11). Also pinned: `@types/three`
0.186.0 (the 0.186.1 types are not published), `typescript-eslint` 8.74.0, `@eslint/js` 10.0.1,
`globals` 17.15.0, `@types/node` 22.20.7 and Zod 4.6.7.

TypeScript: `strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, bundler resolution.
Prettier: `singleQuote`, `printWidth` 100, `trailingComma` all. ESLint flat config with
type-checked rules and import restrictions that keep `packages/*` pure.

## 3. Repository layout

```
apps/web/src/{app,store,viewport,objects,backgrounds,input,quality,media,sound,notify,persistence,update}
packages/{schema,geometry,quality,colour,pace}  scope @pi/*
services/system-helper/{src,src/media,src/audio,src/notify,src/update,src/wake,scripts}
src-tauri/{src,src/system,src/media,src/audio,src/notify,src/update,icons}   the desktop app
e2e/                                          planned, not in the repo yet
scripts/
docs/
.github/workflows/{ci.yml,desktop.yml}
```

## 4. Running the app

`scripts/start.mjs` checks Node 22 and pnpm, installs (`pnpm install --frozen-lockfile`) and builds
only when a hash of the sources changed (kept in `.start-cache/source-hash`), serves the build with
`vite preview` on `127.0.0.1:5173` with a strict port, and opens the browser. Options: `--port N`,
`--no-browser`. `pnpm start` runs it directly. `scripts/start.sh`, `start.command` and `start.cmd`
check that Node is installed and then run it. Every text file is
checked out with LF line endings on every OS, so Prettier's check passes on Windows. The one exception is
`.cmd`, which uses CRLF (set in `.gitattributes`).

### Desktop app

`pnpm desktop:build` runs `pnpm build` and `tauri build` and writes an NSIS `.exe` and an `.msi`
(Windows), a dmg and app (macOS) or a deb and AppImage (Linux) under `src-tauri/target/release/bundle`.
The app binds `127.0.0.1:5173` (`--port N` overrides; an address still in use is retried for 3 s,
then a busy port is a native error dialog), serves the embedded bundle and every helper route, and a
second launch only brings the first window forward. The window loads that URL, so Host, Origin and
`Sec-Fetch-Site` checks are unchanged. `pnpm desktop:dev` runs `tauri dev`. The Windows
installers are unsigned. The macOS app targets Apple Silicon (`aarch64-apple-darwin`, macOS 11 or
later; `x86_64-apple-darwin` still compiles) and is signed ad hoc (`signingIdentity` `-`, no hardened
runtime), so Gatekeeper blocks the first launch (System Settings, Privacy and Security, Open
Anyway; right-click, Open works only on macOS 14 and earlier). Notarization needs an Apple Developer
ID. The bundle carries `NSAppleEventsUsageDescription` and `NSAudioCaptureUsageDescription`
from `src-tauri/Info.plist` and an entitlements file for the day the hardened runtime is on.
In the desktop app the macOS meter is a Core Audio process tap in-process (no `swiftc`, no child,
macOS 14.2 or later, checked from `kern.osrelease`) and macOS media runs `pgrep` and `osascript` with
fixed scripts (Spotify, Music, YouTube Music in Google Chrome), cached for 2 s with one shared round,
and the app holds a display-sleep power assertion while its window shows and the page's Screen awake
setting is on (`GET /api/wake`; the page sends `POST /api/wake/on` or `/off`).
Updates (0.15.0, Windows and macOS only): release builds pass `--config src-tauri/tauri.updater.conf.json`
(`pnpm desktop:build --config ...`), which adds `bundle.createUpdaterArtifacts` and `plugins.updater`
(public key, the GitHub releases endpoint, Windows `passive` install) and needs the signing key in
`TAURI_SIGNING_PRIVATE_KEY`. A plain `pnpm desktop:build` needs neither. Under HomeBase (`HOMEBASE=1`) the app never downloads,
defers or installs an update. Details:
[features/updates.md](features/updates.md), [features/desktop-app.md](features/desktop-app.md).

## 5. Settings

One versioned `localStorage` entry. Zod validates each field and a bad field falls back to its
default without discarding the rest. Every read from storage is validated. Sliders save on release
(the `change` event at drag end), not on `input`; buttons and other controls save on click. A drag
previews live without a storage write.

The one other store is IndexedDB, one record per imported model with its cleaned mesh and name
([features/your-object.md](features/your-object.md)).

| Field | Values | Default |
|---|---|---|
| `object` | object id | `triangle` |
| `background` | background id | `tunnel` |
| `objectPreset`, `objectHue`, `objectStrength` | preset id, 0 to 360, 0 to 100 | `midnight` and its values |
| `backgroundPreset`, `backgroundHue`, `backgroundStrength` | preset id, 0 to 360, 0 to 100 | `midnight` and its values |
| `objectSpeed`, `backgroundSpeed` | one of 0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 4, 8 (`SPEEDS`) | 1 |
| `spin` | `cw`, `ccw` | `cw` |
| `cubeSpin` | boolean (shown as Swivel) | false |
| `wheelSpin` | boolean (shown as Wheel) | true |
| `floating` | boolean | true |
| `whiteDwarf`, `gravity` | boolean | false |
| `enchant` | boolean | false |
| `finish` | `none`, `liquid`, `stardust` | `none` |
| `dustDetail` | 0 to 100, step 5 (followed at Ultra only) | 50 |
| `reflection` | 0 to 100, step 5 (followed by the Black hole only) | 50 |
| `aura` | boolean (followed by the Black hole only) | true |
| `richFps` | 30, 60 (Enchant and the finishes at Very high and Ultra) | 30 |
| `breatheObject`, `breatheBackground` | boolean | false |
| `rainbowObject`, `rainbowBackground` | boolean | false |
| `objectColourSpeed`, `backgroundColourSpeed` | one of `SPEEDS` | 1 |
| `backgroundDirection` | `forward`, `reverse` | `forward` |
| `cursorReactions`, `keyboardReactions` | boolean | true |
| `soundLevel`, `soundPace`, `soundFrequency` | boolean | false |
| `soundSensitivity`, `soundSensitivityObject`, `soundSensitivityBackground` | number 0.25 to 2, step 0.05 | 1 |
| `soundPulseObject`, `soundHueObject`, `soundPulseBackground`, `soundHueBackground` | boolean | false |
| `notifications`, `notificationReactions` | boolean | true |
| `hidden`, `autoHide` | boolean | false |
| `showBubble` | boolean | true |
| `bubbleAutoHide` | boolean | false |
| `bubblePosition` | `topLeft`, `topCentre`, `topRight`, `bottomLeft`, `bottomCentre`, `bottomRight` (`BUBBLE_POSITION_IDS`) | `bottomRight` |
| `size` | 0.5 to 1.5 | 1 |
| `quality` | `auto`, `ultra`, `max` (shown as "Very high"), `high`, `medium`, `low` | `auto` |
| `updateCheck` | boolean (desktop app only) | true |
| `screenAwake` | boolean | true |

A saved `object` of `trident`, which no longer exists, fails its own field and falls back to
`triangle`. The level Auto picks is never saved. The menu's view and page are runtime state and are never saved. The
storage version stays 1: a field missing from an older entry falls back to its default alone. A saved
`colourSpeed` from before the colour speed split is not a field: it is only the fallback of
`objectColourSpeed` and `backgroundColourSpeed`.

## 6. Quality logic

Pure, in `packages/quality`.

| Level | Frame cap | Rendering |
|---|---|---|
| Ultra | None (display rate) | As Very high, plus motion blur, 8 sample object layer (sizes to the object's box) with glow, Mobius 288 by 20, Display P3 where available. Manual only, mains only |
| Very high | None (display rate) | Native pixel ratio, extra detail, 4 samples per pixel, 4 sample RGBA8 object layer without glow, 512 px fields, Mobius 216 by 14, dither |
| High | 60 | Full detail, pixel ratio up to 2 |
| Medium | 30 | Reduced |
| Low | 20 | Lowest |

While Enchant or a finish is in use the cap is 30 at High and 30 or 60 (`richFps`) at Very high and
Ultra, and the frame timing budget follows it. Medium and Low draw the plain background and the plain
shape at their own cap ([features/rich-effects.md](features/rich-effects.md)).

Auto from system CPU:

| CPU | Level |
|---|---|
| Under 40% | Very high (High on battery or unknown power) |
| 40% to under 65% | High |
| 65% to under 85% | Medium |
| 85% or more | Low |

- Memory above 90% lowers the level by one.
- A reading that calls for a lower level applies at once. Raising needs two readings in a row at
  least 5 points below the limit.
- Frame timing: about 3 s of sustained overload lowers one level, without waiting for a reading. It never
  raises above what readings allow. After a calm period of 60 s the frame limit lifts one step; if
  that fails, double the wait, up to 16 minutes.
- Compute Pressure `cpu` (Chromium): `serious` caps at Medium, `critical` forces Low.
- The level in use is the lowest any signal allows.
- Ignore frame samples while hidden or while both speeds are 0, and just after a resize, tab return
  or level change.
- Before the first reading, and when the helper is unreachable, Auto starts at High and never goes
  above it.
- Manual levels ignore CPU, memory and frame timing. Manual Ultra and Very high are allowed only on mains power.
  On battery or unknown power they run High and show why, and return when mains is confirmed. Auto
  never picks Ultra.
  Unknown counts as not mains.

Render scale is separate from device pixel ratio, so a level change does not cause a resize every
frame. At a given motion setting, real-time animation speed is the same at every level. A level
change or window resize clears the canvas, so it takes the new size only at the start of the frame
that draws it, never showing an empty one.

Low holds motion speeds: while the level in use is Low, the effective speed of each layer is the
lesser of the saved speed and 2. The saved value is untouched and applies again when the level
leaves Low. The motion sliders show the effective speed, grey the 4x and 8x stops and cannot select
them while Low holds, and show a note when the saved speed is above 2.

## 7. Objects and rendering

- One `WebGLRenderer` for the whole app, orthographic camera.
- Impossible shapes are designed in `packages/geometry` for one view. It returns plain data only:
  vertex and face arrays, plus render-order or split hints for the join. It has no Three.js.
  `apps/web/src/objects` turns that data into Three.js meshes, using a split mesh or explicit render
  order for the join.
- Use per-face shading and a soft drop shadow, not real-time shadow maps, which can expose the join.
- Wheel spin rotates about the view axis only. Float is vertical movement only (a bob of
  `position.y`), so it never fights the spin. `Floating` off eases its amount to 0 in about half a
  second and the phase carries on when it comes back.
- Every spinning shape fits the view at all angles.
- An imported model (`model:<8 hex>`) is read by `parseGlb` in `packages/geometry`, a strict reader of
  the untrusted file with fixed limits; no glTF loader is used and nothing is fetched.
- One answer to "does this object turn now": `canSpin(entry, { cubeSpin, wheelSpin })` in `objects/types.ts`
  (`ObjectEntry.turn`: `swivel` for the cube, `wheel` for the three wheel shapes, none for the rhombus and the Mobius strip). The direction button
  and the object (through `ObjectFrame.canSpin`) both read it. A cube that stops keeps its angle. The cube is real 3D geometry
  (`buildFrameBox`, depth tested) that turns about the vertical axis, not a wheel spin; its button
  text comes from `ObjectEntry.spinLabels` and its name from `ObjectEntry.spinName` ("Swivel" for the cube, "Wheel" for the shapes, 1.1.0).
- Spinning shapes accumulate their angle from elapsed time, speed and direction (`spin`), so a
  change of speed or direction continues from the current angle.
- While the panel is open, the object's centre moves to the centre of the uncovered part of the
  window and its scale shrinks if needed to fit there. Only the object moves; the background and the
  canvas size do not change.
- The Mobius strip is ordinary geometry and may turn freely.
- Backgrounds are full-screen shaders drawn by the same renderer. The four enchanted versions instead draw
  into their own HDR target (a 3D scene, or for the Black hole one quad and points), with their own
  glow, and composite it onto the canvas through the optional `BackgroundInstance.draw`. The object is still the app's own, drawn after.
- Shape finishes: Liquid is a material on the object's own surface; Stardust replaces the surface
  with particles sampled from it. Both need High or above
  ([features/rich-effects.md](features/rich-effects.md)).
- Colour. Settings carry one colour per layer (preset, hue and strength). `deriveTheme(object,
  background)` is pure: the object roles (faces, highlight) come from the object colour and the
  background roles (`bgDark`, `bgMid`, `bgLine`, `bgAccent`, `fraserMid`) from the background colour;
  it runs only when one of the four values changes. The panel does not use the theme: its colours
  are fixed CSS values (the Graphite preset at strength 0), and nothing writes a CSS variable for
  colour. Saves from before 0.5.0 hold one `preset`, `hue` and `strength`; `parseSettings` uses
  them, each checked alone, as the fallback of both layers, and the saved shape no longer has them
  (the storage version stays 1).
- Colour animation. `ColourFx` holds six shared uniforms: a strength multiplier for the object and
  one for the background (Breathe moves each only when its own `breathe` switch is on), a hue turn
  for each, and one rainbow amount for each. Each layer has its own breathe and hue clocks, advanced
  by the real delta times that layer's effective colour speed (0 while held; the Breathe clock
  capped at 4x, the hue at 60 degrees a second). The loop does not idle while either layer moves.
  A GLSL helper (`viewport/fx-glsl.ts`, `fxApply`) converts each role colour to HSL, moves the hue,
  scales the saturation and converts back, so each role keeps its lightness. Object shaders add a
  per-fragment hue offset (`vPath`, the angle round the centre, or the Mobius running angle).
  Background shaders call `fxSetup(index)` with an element index (tunnel ring, grid cell, moire ring,
  wave band, cafe row, scintillating node, Zollner line, Fraser ring) at the start of `main`.
  Backgrounds do not convert to HSL per pixel: the HSL of the base colours is worked out when the
  theme changes, and while the rainbow is off the five final colours are worked out on the CPU
  (`packages/colour` `fx.ts`, `backgrounds/fx-colour.ts`), only when their inputs change.
  Thumbnails use a `ColourFx` and `StarFx` that never move.
- White dwarf and Gravity (`objects/star-fx.ts`, `star-pieces.ts`, `viewport/gravity.ts`). `StarFx`
  eases three uniforms (face, halo, bend) towards their targets: the first two follow `whiteDwarf`,
  the bend follows `gravity` at detail 2 or more while the object shows. The face lightness is the
  same `fxApply` helper (top .97, left .9, right .8, dark .66). The halo is a quad behind the body
  drawn additively. Both it and Gravity read the object's wide-blurred silhouette: baked once, on
  first need, by `ShadowBaker.bakeWide` (the silhouette is first drawn into one antialiased target of twice
  the texture size, 512 px by default, up to 4 samples, so its edge moves by sub-texels; the blur
  starts from that) into a render target of the texture size, 256 px by default (half floats where the card can
  draw to them, so the slope has no 8-bit steps), and baked again on context restore. The blur
  spread is about 0.2 object units, so the field reaches about half a radius past the outline. The
  Mobius strip tumbles in 3D, so it bakes a disc of radius 0.9 instead (halo and gravity alike).
  `GravityField` (one for the live scene, one that stays off for thumbnails) holds the shared
  uniforms every background reads: the texture, a `vec4` of the object's centre in drawing pixels
  (bob included), radius in drawing pixels and strength, and the cosine and sine of the object's
  angle. `ObjectInstance.pose` gives the angle and the bob each frame without allocation. In the
  background header `bendPos()` returns early when the strength is 0, or outside the texture's box;
  otherwise it rotates the pixel into object space, takes the 4-tap gradient of the field, and moves
  the position toward the shape by `gradient x radius x 0.16 x strength`, fading to 0 at the field's
  edge. The shape's outline shapes the pull, so a triangle and a square bend differently. Every
  background shader calls `bendPos()` for its position.
- Thumbnails render through the same renderer and are cached as images. Only the hovered tile
  animates. Each tile keeps one instance for the session. When a colour drag ends the tiles are
  marked due and redrawn one per frame while the panel is open, keeping the old image until the
  new one is ready (object colour: object tiles; background colour: both kinds, because object
  tiles stand on the darkest background colour).
- The frame loop is time-based, clamps large deltas, and applies the frame cap. Each layer's time
  advances by the delta times its own speed. The background's pattern clock is signed: it advances
  by the delta times its speed times the direction (`backgroundDirection`, +1 or -1) and wraps into
  its period for negative values too, so a direction change continues from the current time. Key
  effects (ageing, phase offsets, surge) use a separate reaction clock of the delta times the lesser
  of the speed and 2, never negative, so they never run faster than 2x. The scintillating grid's
  flash gap is measured in real time. The frame passes these as three numbers (`dt`, `dtReact`,
  `dtReal`) and a direction `sign` in one reused object. A background without direction labels (warped grid, Fraser spiral) always gets +1, and so does a background with `directionMode: 'slant'` (Zollner lines), whose reverse eases the slant of the lines through the `uSlant` uniform instead. Phase-driven key effects (tunnel speed burst,
  Fraser spin kick) step by `sign` and so follow the direction. A layer at speed 0 is frozen: it takes no time, cursor
  or key input, and key presses sent meanwhile are dropped, not played later.
- With both speeds at 0, the picture is still redrawn when something visible changes (selection,
  colour, size, visibility, quality level, window size, panel position, restored graphics context).
- Dispose geometry, materials, textures and render targets on every switch.
- Handle `webglcontextlost` and `webglcontextrestored`.

## 8. Security

- Listen on `127.0.0.1` only.
- The helper is the one place where the page can act on the computer, so it is zero trust. It can
  read the system (`GET /api/system`), read the media player and send it six commands, and meter
  the system audio as three numbers. It can do nothing else, and no input from a request ever
  reaches a command line.
- `GET /api/system` accepts `GET` only, requires a Host of `127.0.0.1` or `localhost` with the
  served port, takes no input and sends no CORS headers.
- Every page request to `/api/media`, `/api/audio`, `/api/wake`, `/api/update` and `/api/notify`
  passes these checks in this order and fails closed:
  1. Path: `/api/media` or `/api/media/<action>` with the action in a fixed list (`play`, `pause`,
     `toggle`, `next`, `previous`, `restart`), `/api/audio`, `/api/audio/stream`, `/api/wake`,
     `/api/wake/on`, `/api/wake/off`, `/api/update`, `/api/update/check`, `/api/update/download`,
     `/api/update/defer`, `/api/update/install`, `/api/update/seen`, `/api/update/pull` (Node helper only;
     the Rust server answers 404), `/api/notify` or
     `/api/notify/stream`; anything else under `/api/media`, `/api/audio`, `/api/wake`, `/api/update`
     or `/api/notify` is 404.
  2. Host: `127.0.0.1:<port>` or `localhost:<port>`, one Host header only; else 403.
  3. Method: `GET` for the state, both audio paths, `/api/wake`, `/api/update`, `/api/notify` and
     `/api/notify/stream`; `POST` for an action, `/api/wake/on`, `/api/wake/off` and the update
     actions (`/check`, `/download`, `/defer`, `/install`, `/seen`, `/pull`); else 405 with `Allow`. `OPTIONS`
     is 405, so a CORS preflight fails.
  4. No query string; else 400.
  5. Header `X-Illusion-Client: 1`; else 403. A page on another origin cannot send this header
     without a preflight, and the preflight fails.
  6. `Origin`, when present, must be `http://127.0.0.1:<port>` or `http://localhost:<port>`; a
     `POST` must carry one; else 403.
  7. `Sec-Fetch-Site`, when present, must be `same-origin` (`none` is also accepted for a `GET`
     typed in the address bar); else 403.
  8. No body: a `Content-Length` above 0 or any `Transfer-Encoding` is 400.
- Commands are rate limited: one in flight and at most 5 a second; extras get 429. A request that
  fails any check never starts the Windows child process and never runs a command.
- Desktop app: the Rust server applies every check of this section in the same order. On Windows
  it reads the system, the media player and the audio in-process (system APIs, WASAPI loopback),
  so no child process exists. The page gets no Tauri IPC permission.
- Audio: the capture child is the second long-lived child (the first is the Windows media child).
  It runs only while one `GET /api/audio/stream` is open, one stream at a time (a new valid stream
  ends the previous one), and is stopped (stdin closed, then killed) within 2 s after the last
  stream closes, when the server closes and when the process exits. It restarts at most once every
  30 s after a crash. Its stdin accepts no commands. Each output line is capped at 256 characters
  and validated (finite numbers, clamped to 0 to 1) before it is forwarded; a frame less than 12 ms
  after the last forwarded one is dropped (the children send about 60 a second); a full socket drops
  frames and never queues them. The stream ends when
  the request closes. Audio values are never logged. Windows compiles the shipped inline C# of
  `audio.ps1` in memory with the .NET compiler of Windows. macOS compiles the shipped
  `audio-tap.swift` with `/usr/bin/swiftc -O` (fixed arguments, 120 s timeout) into
  `.start-cache/audio-tap/<first 16 hex of the SHA-256 of the source>/`, a folder of mode 0700 that
  holds the copy that was compiled. The binary is run only from the folder of the current source
  hash, only when the folder and binary belong to this user, are not links and are not group or
  world writable. No prebuilt binary, third-party code or download exists, except the signed updater download of
  the desktop app described below.
- Notices: two kinds of request. The page's `GET /api/notify` and `GET /api/notify/stream` pass the
  eight checks above (read-only, like the audio paths). HomeBase's `POST /homebase/notify` is not
  from the page, so it has its own ordered checks, failing closed with a short fixed JSON error:
  path exactly `/homebase/notify` (a sub-path is 404); one Host header, `127.0.0.1:<port>` or
  `localhost:<port>` (403); `POST` only (405 with `Allow: POST`, `OPTIONS` too); no query (400);
  `HOMEBASE_HUB_TOKEN` set and 43 characters of base64url (else 503 `{"error":"unavailable"}`); no
  `Origin` and no `Sec-Fetch-Site`, since a browser always adds one (403); `Content-Type:
  application/json` (415); no `Transfer-Encoding` and a `Content-Length` of digits, 1 to 65536 (400,
  411, 413); a token bucket of 10 a second with burst 30 (429 with `Retry-After: 1`); a raw body
  read capped at the stated length within 2 s (413, 400, or the request is destroyed); `X-HomeBase-Timestamp`
  digits within 300 s and `X-HomeBase-Signature` equal to `sha256=` and the hex HMAC-SHA256 of
  `timestamp + "." + body` keyed with the token, compared with `timingSafeEqual` (401), all before
  the JSON is parsed; the envelope (version 1, id like the header, from a valid app id (`^[a-z0-9-]{1,32}$`) other than `illusion`, to
  `illusion`; the senders are the `from` list in `homebase.json` (`["*"]`), approved in HomeBase, not filtered here, a type in `NOTICE_TYPES`, a title, a date; 422). It is the only route with a body.
  Ids are remembered (last 1000) and repeats are answered 200 and not relayed. Title and body are
  cleaned and cut to 120 and 240 characters, `data` is dropped, nothing is logged and the token is
  never logged or echoed. The stream is one at a time, `{}` every 25 s, with at most 20 lines
  waiting for a slow socket.
- Updates (desktop app only): `GET /api/update` and the `POST` routes `/api/update/check`,
  `/download`, `/defer`, `/install` and `/seen` pass the eight checks above, like the media routes.
  `GET` never starts a fetch. The check is single-flight, at most one fetch a minute, 20 s long. A
  download starts only from `available`, a defer from `available` or `ready`, and an install only
  from `ready` or `deferred`, one at a time. This is the one exception to "no external calls": only
  the desktop app's Rust backend, through `tauri-plugin-updater`, may request one kind of thing, the
  update manifest and installer from `https://github.com/ATP-MiNTo/Project-Illusion/releases`,
  only when the page asks: a check runs while the `updateCheck` setting is on (the automatic check at 03:00 local time), when the person clicks the footer pill, opens the update dialog on a found or downloaded update, or chooses "Update now" or "Update on next start". It installs
  only an installer whose signature verifies against the public key built into the app, sends
  nothing about the user, and logs neither the notes, the address nor the key. The page gets no
  Tauri IPC permission and never reaches GitHub. The Node helper makes no such call.
- The helper never sends any `Access-Control-*` header, so no other origin can read a response.
- No shell: `execFile` (macOS) or `spawn` with `shell: false` (Windows), fixed arguments and a
  timeout. The only text written to the Windows child is one of six fixed words, and the macOS
  scripts are constants chosen from a fixed table of two apps and six actions.
- Responses hold only the documented fields. Title, artist and app are trimmed, stripped of control
  and bidirectional-override characters and cut to 200 characters; the page shows them with
  `textContent` only. Nothing that identifies the machine or the user is sent, and the helper logs
  nothing about the media.
- The page sends no body and no credentials (`credentials: 'omit'`).

## 9. System helper API

`GET /api/system`, served by both the dev and preview servers.

```json
{ "cpu": 37, "memory": 62, "power": "mains" }
```

`cpu` and `memory` are percentages or `null`. `power` is `mains`, `battery` or `unknown`.

| Value | macOS | Windows |
|---|---|---|
| CPU | Two `os.cpus()` snapshots about 1 s apart | Same |
| Memory | `vm_stat` (`os.freemem()` reads too low, so it is the fallback only) | `os.freemem()` and `os.totalmem()` |
| Power | `pmset -g batt` | `Win32_Battery` |

Linux has no extra reading but power: it comes from `/sys/class/power_supply` (fixed path, no
shell): a Mains or USB supply with `online` 1 is `mains`, else any Battery is `battery`, no
battery is `mains`, and an unreadable folder is `unknown`. At most 16 entries are read, 64 bytes a file.

Do not use `os.loadavg()`: it is always zero on Windows. Concurrent requests share one reading.
Cache power for 15 s. No battery means `mains`.

### Media

`GET /api/media` returns exactly these fields:

```json
{
  "available": true,
  "active": true,
  "playing": true,
  "title": "Song",
  "artist": "Artist",
  "app": "Spotify",
  "position": 42,
  "duration": 215,
  "canSeek": true
}
```

`available` is false where the system is not supported or the media API is missing (everything
else is then `false` or `null`). `active` is false when no player is open. `position` and
`duration` are seconds or `null`. Strings are at most 200 characters.

`POST /api/media/<action>` with `action` one of `play`, `pause`, `toggle`, `next`, `previous`,
`restart` (seek to 0). No query, no body. The answer is 204, or `{"ok":false}` with 429 (rate limit)
or 503 (the player refused or is not there). The checks are in section 8.

| | macOS | Windows | Other |
|---|---|---|---|
| State | `osascript` with fixed scripts, at most one round every 2 s, shared and cached. It checks with `/usr/bin/pgrep -x` whether Spotify, Music and Google Chrome run (never launching them; Chrome is read only for a `https://music.youtube.com/` tab, and only the desktop app does this, the Node helper reads Spotify and Music), then runs `/usr/bin/osascript` with fields joined by the unit separator, and prefers the one that is playing | One persistent child of `powershell.exe` (started by absolute path under `SystemRoot`) (Windows PowerShell 5.1, the WinRT projection is needed) running `services/system-helper/scripts/media.ps1`, which uses the Windows media transport controls session manager | `available: false` |
| Commands | A fixed script per app and action | A fixed word written to the child's stdin: `Play`, `Pause`, `TogglePlayPause`, `Next`, `Previous`, `Restart` (seek to 0). The script runs only an exact match | none |
| Process lifetime | None; each run ends in 4 s at most | Started on the first valid request. The script prints one JSON line when the state changed (checked every second) and after a command. Killed after 60 s without requests and when the server closes. If it exits, it restarts at most once every 30 s. Output lines over 8 KiB are ignored and every field is validated | none |
| Permission | macOS asks once per app (Spotify, Music, Google Chrome) to allow Automation | none | none |

Because the script path is resolved from the module location and the child gets no input except the
six words, the child cannot be made to run anything else. Any failure gives `available: false` or
`active: false`, never an error with details.

The page asks for the state every 2 s only while the tab is visible and "Show music bubble" is on,
never overlapping, with `credentials: 'omit'`, `cache: 'no-store'` and a 4 s timeout. It writes the
runtime `media*` store fields, which are never saved. After a command it asks for a fresh state at
once. Clicks are ignored while a command is in flight.

- Previous: if the song is more than 3 s in and the player can seek, it restarts the song and
  remembers the press time; a second press within 5 s of that press goes to the previous song. At 3
  s or less, with an unknown position, or without seeking, it goes to the previous song.
- Next: sends `next`, then `play` when the player was paused, so the new song plays.
- Play and pause: `toggle`.

The page asks every 15 s (a constant, not a setting; an `interval` saved by an older version is
ignored), in every quality mode (manual modes need it for the figures and Very high gating), never
overlapping, and not while hidden. Where the browser Battery Status API exists, use its events too,
so unplugging applies at once.

### Wake

`GET /api/wake` returns exactly `{ "held": boolean }` (`Cache-Control: no-store`, no CORS headers) and
passes the same checks as the media state `GET`. `POST /api/wake/on` and `POST /api/wake/off` (no
body) set the page's Screen awake setting in the app and answer the same way; the app starts with it
on. In the desktop app on macOS `held` is true while the app holds an IOKit
`PreventUserIdleDisplaySleep` assertion, which it does while its window is visible and not minimised
and the setting is on; everywhere else, and in the Node helper (which does nothing on `on` or `off`),
it is `false`. The page asks it only when `navigator.wakeLock` is missing or refused.

### Update

Desktop app only. The routes pass the checks of section 8 and send `Cache-Control: no-store` and no
CORS headers.

- `GET /api/update`: the cached state, never starts a fetch.
- `POST /api/update/check`: runs or joins the check (one shared fetch; a fetch finished under 60 s
  ago is not repeated) and returns the state. It fetches from every state but `downloading`,
  `installing` and a `ready` update being saved, where it answers from the state. From `ready` or
  `deferred` only a strictly newer release changes the state (back to `available`); a failure keeps
  an `available` offer.
- `POST /api/update/download`: 202 `{"ok":true}` when the state was `available`. The download runs in
  the background and ends `ready`, with the verified installer held in memory; else 409
  `{"ok":false}`.
- `POST /api/update/defer`: 202 when the state was `available` (the download is saved for the next
  start) or `ready` (the installer it holds is saved); the state ends `deferred`. Else 409.
- `POST /api/update/install`: 202 `{"ok":true}` when the state was `ready` or `deferred` and the install
  has started in the background, else 409 `{"ok":false}`. After the install the app restarts.
- `POST /api/update/seen`: 204. Clears the what's-new notes shown after an install.
- Under HomeBase (`HOMEBASE=1`) download, defer and install always answer 409.
- At start, before the window exists, a saved update (`pending.bin` and `pending.json` in the app
  data `update` folder) is looked up again, for 15 s at most. When the release check finds the same
  version and the saved file verifies against the updater key, it is installed and the app restarts.
  A different version or a file that does not verify deletes the saved files; an offline start keeps
  them.

State (exact shape; `latest` is `null` unless an update was found, and it stays set through
`downloading`, `ready`, `deferred` and `installing`; `entries` newest first, only entries newer than
the installed version up to `latest`; `installable` is `false` under HomeBase; `mode` (`now` or `next`)
is set while a download or an install owns the state; `progress` (`{"done","total"}`, `total` `null`
when unknown) is set while downloading; `whatsNew` holds the notes of the update just installed until
it is seen):

```json
{ "supported": true, "installable": true,
  "state": "idle|checking|none|available|downloading|ready|deferred|installing|error",
  "current": "0.19.0", "latest": "0.20.0", "entries": [{ "version": "0.20.0", "date": "2027-01-02",
  "groups": [{ "title": "Added", "items": ["..."] }] }], "mode": null, "progress": null,
  "whatsNew": null }
```

Not supported (no updater config or the placeholder key, or the Node helper): `supported` is false,
`state` is `idle`, `latest` is `null`, `entries` is `[]`, `installable` is `false` and `mode`,
`progress` and `whatsNew` are `null` (the Node helper sends `{"supported":false}` only). The
release source is `latest.json` on GitHub Releases: `version`, `notes` (the newest 30 CHANGELOG
entries as markdown), `pub_date` and `platforms` (`darwin-aarch64`, `windows-x86_64`) with a
`signature` and a `url`. See [features/updates.md](features/updates.md).

### Audio

`GET /api/audio` returns exactly `{ "available": boolean, "reason": "unsupported" | "needs-permission" | "needs-swiftc" | null }`.
`GET /api/audio/stream` answers `200 application/x-ndjson` with `Cache-Control: no-store`,
`X-Content-Type-Options: nosniff` and `X-Accel-Buffering: no`, and sends one line about 60 times a
second until the request closes:

```json
{"l":0.420,"b":0.310,"m":0.200,"t":0.100}
```

`l` is loudness (a soft log curve over -60 dB to 0 dB), `b` bass (20 to 250 Hz), `m` mid (250 Hz to
4 kHz) and `t` treble (4 to 12 kHz), each 0 to 1 with a slow-decaying peak as automatic gain for
`b`, `m` and `t`. Where audio
cannot be captured the stream ends at once with no line.

| | macOS | Windows | Other |
|---|---|---|---|
| Needs | macOS 14.2 or later (Darwin 23.2), Xcode command line tools (`xcode-select -p`; not needed by the desktop app, which meters in-process), System Audio Recording permission (asked once) | Windows with the default playback device; nothing to install | none |
| Capture | `audio-tap.swift`, a Core Audio process tap: stereo global tap, private aggregate device, an IOProc that reads float samples | `audio.ps1`: inline C#, WASAPI shared-mode loopback of the default render device by COM interop, float32 or int16 | `available: false`, `unsupported` |
| Analysis | Two biquad band filters per band (cheaper than an FFT): bass 20 Hz high-pass then 4th-order 250 Hz low-pass, mid 20 Hz high-pass, 4th-order 250 Hz high-pass then 4th-order 4 kHz low-pass, treble 4th-order 4 kHz high-pass then 12 kHz low-pass, RMS every 16 ms (Windows asks for a 1 ms timer) | Same | none |
| Reasons | `unsupported` (older macOS), `needs-swiftc` (no tools or the compile failed), `needs-permission` (the tap could not be created) | `unsupported` (loopback not possible) | `unsupported` |

A program that cannot capture prints `{"available":false}` (macOS adds a reason) once and idles
until stdin closes; the helper then reports the reason for 30 s and ends the stream.

The page (`apps/web/src/sound`) asks `GET /api/audio` once at start-up, then keeps one stream with
`fetch` and a stream reader (an `EventSource` cannot send the client header), with
`X-Illusion-Client: 1`, `credentials: 'omit'` and `cache: 'no-store'`. The stream runs only while
Sound level, Match pace, Sound frequency or any of the four per-layer Sound pulse and Sound hue switches is on, the tab is visible,
the helper reports available and the governor level in use is not Low; otherwise the fetch is
aborted. It retries after 2, 4, 8 s up to 30 s. Lines are capped at 256 characters and validated.
One preallocated `SoundLevels` object is refilled every frame (attack 40 ms, release 250 ms; a beat
is a bass onset over its running mean, with a 0.5 s pause, so at most 2 a second).

### Notifications

`GET /api/notify` returns `{ "available": boolean }` (a HomeBase token is set).
`GET /api/notify/stream` answers `200 application/x-ndjson` (headers as the audio stream) with one
line per notice, `{"id","type","priority","title","body","createdAt"}`, and `{}` every 25 s; 503
when there is no token. `POST /homebase/notify` answers 202 with `{}` (200 for an id seen before).
The page (`apps/web/src/notify`) checks `GET /api/notify` once at start-up and again on becoming
visible, at most every 30 s while unavailable, and keeps one `fetch` stream only while
`notifications` is on, the helper is available and the tab is visible (backoff 2, 4, 8 s up to
30 s). Lines are capped at 1024 characters and validated field by field. Notices show in a toast
and may press the background's key reaction (see [notifications.md](features/notifications.md)).

## 10. Front end

- Plain DOM and CSS. A small store with subscribe and selectors.
- Registries list objects and backgrounds. Each background implements `create`, `update(frame, input)`
  and `dispose`, and each object `create`, `update(dt, frame)` and `dispose`; a background entry may
  carry direction labels. Adding one changes no core or UI code.
- `InputSource` gives pointer position, pointer presence and the pending key presses, each as a
  position on a keyboard layout (never the key itself), at most 8 waiting. Ignore keys used on the
  menu and modified shortcuts. Key effects stack in a fixed array of 8 instances per background.
- The panel follows [PRD 5.1](PRD.md#51-layout-and-menu): two views in one `aside.panel`, Home and
  Customise. Customise is the shell of [features/settings-overlay.md](features/settings-overlay.md):
  a side list of pages and one page at a time, also used by the settings window and the overlay.
  `view` and the shell's `page` are runtime state in the store; opening the menu resets the view to
  Home. Customise widens the panel (`.panel.is-studio`, up to 780 px, no width transition: the
  size changes at once and a `clip-path` animation reveals it (`app/panel-morph.ts`), and `app.ts`
  re-places the object on a view change from the panel's resting edge). A view
  change plays a short CSS rise (transform and opacity only), instant with reduced motion, and moves
  focus to the control that replaces the pressed one. Home reads the saved presets once per open
  (`app/looks.ts` holds the list, apply, save and delete rules, shared with the settings window's Presets
  page; the last delete stores an empty list, so the starters never return) and keeps its cards until an id, name or look changes. The effect tiles keep their switch
  input and id, show the saved value while a hover or focus try previews the other one with
  `preview` (restored on leave, blur, page or view change and close; a click commits it), and the
  sound tiles never try. Icon buttons are real buttons with accessible names. The header logo needs no
  second graphics context.
- Sliders are native range inputs; the motion sliders are index based with labelled stops and a
  dot thumb. Every option picker, Quality included, is the segmented control of
  [features/pickers.md](features/pickers.md).
- `DomInputSource` has switches for the cursor and the keyboard, driven by a store subscription.
  With the cursor off, `present` stays false. With the keyboard off, presses are not queued and
  pending ones are cleared. Backgrounds are unchanged.
- Match pace: `packages/pace` turns the unscaled audio numbers into a factor from 0.6 to 1.5, which
  the frame loop multiplies into the object's and the background's motion time only (see
  [features/match-pace.md](features/match-pace.md)).
- Sound: `ShaderBackground` gets the eased loudness in `BackgroundFrame.sound` (0 while Sound level
  is off). Loudness changes the strength of a look, never its speed: the pattern clock advances by
  `dt` alone. Each background reads the eased loudness in its shader (`uSound`, or `uLoud` in the
  enchanted scenes); the gains are in `backgrounds/shaders.ts`, except the Gravity sheet's heave.
  Beats come in as
  `DomInputSource.pushBeat(x, y)`, which fills the same preallocated key queue, gated by
  `soundFrequency` and not by `keyboardReactions`. The registry also says which peak fires the
  reaction (`bass`, or `treble` for the scintillating grid). `ColourFx` has two more shared uniforms,
  `soundHueObject` and `soundHueBackground` (turns), added in `fxApply` for layers without a
  Rainbow. Per layer, Sound pulse multiplies the `strength` target by `0.175 + 0.825 x level`, where
  the level is the loudness after that layer's sensitivity, and Sound hue slews `soundHue` towards
  `clamp(treble - bass, -1, 1) x 60` degrees, each band re-gained by the same sensitivity first (at
  most 60 degrees a second). Both apply only while sound is fresh and that layer's colour is not
  held; otherwise they ease back to the base, and the loop sleeps once settled.
- Updates (`apps/web/src/update`): the footer pill and the update dialogs read `GET /api/update` and
  post `check`, `download`, `defer`, `install` and `seen`. Opening the dialog on a found or downloaded update, and starting a download, check again. An automatic check (at 03:00 local time, or at start when that time was missed, while the
  `updateCheck` setting is on) runs from the main window only. While a download or an install runs, the
  state is read once a second, paused while the tab is hidden. Where the helper reports
  `supported: false`, nothing is shown and nothing more is asked.
- Reduced motion: the object, the background and the colour run at an effective speed of 0 for the
  session, and their sliders show 0; the colour starts at the base colour. Moving a slider releases
  that layer, and its new value saves on release. Until then the saved speed is kept.
- Each Colour speed slider is the motion slider with a different label (`objectColourSpeed` with
  `objectColourHeld`, `backgroundColourSpeed` with `backgroundColourHeld`, the same Low hold). It
  sits in its layer's half of the Motion section and shows only while
  one of that layer's two is on. A saved `colourSpeed` from before the split is the fallback of
  both fields and is no longer written. The Object | Background colour selector is a segmented control (a group of buttons,
  each with `aria-pressed`); the layer is runtime state (`colourLayer`) and is never saved. The
  panel's colours are fixed CSS values: no code writes a CSS variable for colour.
- The menu button hides only when auto-hide is on and the panel is closed.
- The music bubble is a small DOM pill (title, previous, play or pause, next) driven only by store
  changes: it has no per-frame work and updates the DOM only when a value changed. It is hidden when
  media is not available or nothing is active, or when "Show music bubble" is off. The title is one
  line with an ellipsis; the artist follows after an en dash only when it fits. It carries
  `data-menu`, so key presses on its buttons do not count as keyboard reactions. With "Auto-hide
  music bubble" on, it fades after 3 s without pointer movement or a key press (the same `AutoHide`
  class as the menu button, with its own timer) and returns on movement, a key press or focus
  inside it. Like the object, it follows the panel: `updatePlacement` passes the free area's left
  edge (panel right plus 24 px, 0 when closed) to `setFreeLeft`, which sets one CSS variable;
  left positions sit at that edge, centre positions are centred in the free area, and the left
  edge animates over 320 ms only on a panel toggle. The Windows helper cleans the app id
  (`friendlyAppName`). General has the "Music bubble" section (window mode only): its switches and a 3 by 2 Position picker.
- Wake lock: request when visible, request again on `visibilitychange`, keep one sentinel, show
  status. It stays on while both speeds are 0. It needs a secure context, which localhost is. With
  the Screen awake setting (`screenAwake`) off, the page releases its lock, requests none and sends
  `POST /api/wake/off` (`/on` first, when the setting is back on). Where the browser has no lock, or
  refuses it, the page asks the desktop app (`GET /api/wake`) and shows "kept by the app" when it
  holds the display awake.
- Fullscreen needs a click.

## 11. Testing

- Unit: settings fallback (including `spin`, `backgroundDirection`, the reaction switches, the
  speed set, a saved `trident`, `cubeSpin`, `wheelSpin`, `floating`, `whiteDwarf`, `gravity`, the breathe
  and rainbow switches, `objectColourSpeed`, `backgroundColourSpeed` (with the old `colourSpeed` as fallback), and the move from one saved colour to a colour per layer), the colour clock (Breathe range and period, the hue rate cap, frozen
  at 0, per-layer Breathe), `deriveTheme` giving object roles from the object colour and background
  roles from the background colour, `canSpin`, the float ease, the effect easing and the Gravity
  detail target, the Low speed hold, signed background time with negative wrap, the reaction clock cap
  and the real-time flash gap, input switches, per-layer speed and freeze, spin angle continuity,
  registries, quality logic, colour derivation, geometry, delta clamp, input normalisation, drag
  versus click, wake lock re-request, CPU calculation, and parsers for each OS command output using
  saved samples. Media: the request checks one by one (wrong Host, missing `X-Illusion-Client`,
  foreign `Origin`, `POST` without `Origin`, `Sec-Fetch-Site: cross-site`, `OPTIONS`, a query
  string, a body, an unknown action, a `GET` on an action and a `POST` on the state), no
  `Access-Control-*` header on any answer, the rate limit (one in flight, 5 a second), text
  cleaning and the 200 character cap, the output line splitter with its 8 KiB cap, field-by-field
  validation of the child's lines, the process lifetime (lazy start, 60 s idle stop, restart gap),
  the Previous, Next and play logic, and the bubble settings fallback. Audio: the same request
  checks for `/api/audio` and `/api/audio/stream` (including an unknown sub-path and `Allow`),
  no `Access-Control-*` header, the line parser (NaN, huge numbers, long lines, extra fields),
  the stream limit (a second stream ends the first), backpressure (frames dropped, never queued),
  the child lifetime with a fake child (start on open, stop within 2 s after the last close and on
  server close, restart gap, nothing started by a rejected request), the macOS hash folder and
  ownership checks, the analyser (attack, release, freshness), the beat detector (at most 2 a
  second), Low quality and a hidden tab pausing the stream, the 2, 4, 8 to 30 s backoff, and the
  settings fallback for `soundLevel`, `soundPace`, `soundFrequency` and the four per-layer sound
  switches.
  Notifications: the webhook checks in order, the signature and timestamp, the envelope, dedupe,
  the hub (ten minute rule, buffer of 20), the stream (one at a time, heartbeat, backpressure
  queue), the page line parser, the toast queue, the reaction plans and the settings fallback.
- Playwright: start-up, menu and its order, the two views, Home's presets (delete, live hover) and the hover try, the bubble position picker, direction labels per
  background, reaction switches, Swivel and Wheel (Effects tiles) shown for the cube and the wheel shapes, the direction button following them and the Direction button, both on the Motion page (1.0.4),
  Floating disabled for the Mobius strip, the Object | Background colour selector, the per-layer
  Breathe and Rainbow switches and the Colour speed slider, a panel accent that stays the same while
  Rainbow runs, White dwarf and Gravity on every object without console errors, Gravity bending a
  triangle and a square differently and only at High and Very high, reduced motion holding the colour, Low hold on the motion sliders, motion sliders at 0, rotation button, object position
  with the panel open and closed, reduced motion, every object and background without console
  errors, object row, Very high greyed on battery and on unknown power with a fake helper, helper
  unreachable, the Music group and the bubble with a fake media helper (hidden when unavailable
  or idle, title and artist, play and pause label, the three buttons call the right endpoints,
  Previous restart then previous, Next while paused plays, position setting, auto-hide, collapsed
  controls while Show is off, no key reaction from the bubble buttons), and the sound switches
  with a fake audio helper (disabled with each reason, status line, the stream opens only while
  needed and aborts at Low, beats start the reaction, the per-layer Sound pulse and Sound hue
  colour, no console errors).
- Test hooks only in the e2e build (`vite build --mode e2e`).
- Present since 0.26.1: a first set of Playwright checks in `e2e/` (`pnpm e2e`): start-up, the menu
  and its two views and the presets, the pickers and Swivel and Wheel, White dwarf and Gravity on every object, the welcome, the
  settings window, the helper guard answers and a fake helper for the music bubble and Very high on battery.
  The rest of the Playwright list above is still the plan. `test:scripts` does not exist yet and the
  e2e build with test hooks is not made. The Rust desktop app has unit tests (`cargo test` in
  `src-tauri`).
- Manual: White dwarf, Gravity and the Rainbow by eye (no flashing), illusion alignment, Fraser spiral and cafe wall by eye, wake lock and helper on both
  systems, the media bubble with Spotify and Music on macOS and with Spotify, the Windows media
  player and a browser tab on Windows (including the macOS Automation prompt), sound on both
  systems (the Windows loopback, the macOS compile and the System Audio Recording prompt, the helper
  child ending when the stream closes), 8 hour run, flash check.

## 12. CI

On pull requests:

- `checks`: paths-check, typecheck, lint, format:check, build, bundle-check.
- `docs`: docs-check, `version-check --base origin/<base>`.
- `rust`: in `src-tauri`, `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, a macOS
  type check from Linux (`cargo clippy --target aarch64-apple-darwin --all-targets -- -D warnings`,
  no linking) and `cargo test`.

`desktop.yml` builds the bundles on a `v*` tag or by hand (Windows, macOS and Linux, all required;
Linux is not part of the updates). The macOS job runs on Apple Silicon and verifies the bundle: a
`.dmg` exists, `codesign --verify --deep --strict` passes, the binary is arm64 and both usage
descriptions are in the built `Info.plist`. The Linux job checks that the `.deb` installs
`/usr/bin/project-illusion`, which HomeBase starts.

On a `v*` tag `desktop.yml` builds Windows and macOS with `--config src-tauri/tauri.updater.conf.json`
and the signing key from the repository secrets (it fails at once if the key is still the
placeholder or the secret is missing), then a `release` job writes `latest.json` with
`scripts/release-manifest.mjs` and creates the GitHub release with the installers, the updater
archives, the signatures and `latest.json`. A manual run stays unsigned and makes no release.

Today CI has `checks`, `docs`, `e2e` (installs Chromium, runs `pnpm e2e`, uploads the report only on
failure), `rust` and `desktop.yml`. The `helper` job and the script test steps wait for the tests.

## 13. Versioning and changelog

`VERSION` is the only source. `CHANGELOG.md` has a `## [X.Y.Z] - YYYY-MM-DD` entry per merged
change and no "Unreleased" section. `check-version.mjs` verifies the format, that the top entry
equals `VERSION`, that `src-tauri/Cargo.toml` and the `illusion-desktop` entry in
`src-tauri/Cargo.lock` both equal `VERSION` (the updater compares against the crate version), and with `--base` that the version moved forward. Vite reads `VERSION` at build
time for the menu footer.

## 14. Conventions

See [CLAUDE.md](../CLAUDE.md). Check scripts are `.mjs`; their `*.test.mjs` tests, run by `node --test`,
are planned and not in the repo yet.
`check-paths.mjs` fails on paths that differ only by letter case. `check-bundle.mjs` fails if the
production build contains test hooks or the entry script exceeds 800 KiB gzipped.

## 15. Milestones

See [PRD.md section 8](PRD.md#8-milestones).

## 16. Later

Sound effects, more objects and backgrounds, more input sources.
