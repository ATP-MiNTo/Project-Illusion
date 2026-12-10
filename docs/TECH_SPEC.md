# Project Illusion: Technical Specification

Companion documents: [PRD.md](PRD.md), [architecture.md](architecture.md).

## 1. Summary

A static Vite app served on `127.0.0.1`, rendering with Three.js, plus a small Vite plugin that
reports system CPU, memory and power.

## 2. Stack

| Tool | Version |
|---|---|
| Node | 22 (`.nvmrc`) |
| pnpm | 10.28.0 (`packageManager`), workspaces |
| TypeScript | 5.9.3 |
| Vite | 8.3.8 |
| Three.js | 0.186.1 |
| Vitest | 5.1.1 |
| Playwright | 1.64.1 |
| ESLint | 10.15.0 |
| Prettier | 3.10.1 |
| Zod | pin the current 4.x at M1 |

Pin exact versions. If two do not work together, stop and tell the owner. Vitest and Playwright are
not installed in 0.2.0, because tests are deferred (see section 11). Also pinned: `@types/three`
0.186.0 (the 0.186.1 types are not published), `typescript-eslint` 8.74.0, `@eslint/js` 10.0.1,
`globals` 17.15.0, `@types/node` 22.20.7 and Zod 4.6.7.

TypeScript: `strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, bundler resolution.
Prettier: `singleQuote`, `printWidth` 100, `trailingComma` all. ESLint flat config with
type-checked rules and import restrictions that keep `packages/*` pure.

## 3. Repository layout

```
apps/web/src/{app,store,viewport,objects,backgrounds,input,quality,persistence,test}
packages/{schema,geometry,quality,colour}     scope @pi/*
services/system-helper/
e2e/
scripts/
docs/
.github/workflows/ci.yml
```

## 4. Running the app

`scripts/start.sh` (with `start.command` and `start.cmd`) checks Node and pnpm, installs and builds
only when a hash of the sources changed, serves the build on `127.0.0.1:5173` with a strict port,
and opens the browser. Options: `--port N`, `--no-browser`. `pnpm start` runs it. `.sh` and
`.command` use LF line endings, `.cmd` uses CRLF (set in `.gitattributes`).

## 5. Settings

One versioned `localStorage` entry. Zod validates each field and a bad field falls back to its
default without discarding the rest. Every read from storage is validated. Sliders save on release
(the `change` event at drag end), not on `input`; buttons and other controls save on click. A drag
previews live without a storage write.

| Field | Values | Default |
|---|---|---|
| `object` | object id | `triangle` |
| `background` | background id | `tunnel` |
| `preset`, `hue`, `strength` | preset id, 0 to 360, 0 to 100 | `midnight` and its values |
| `objectSpeed`, `backgroundSpeed` | one of 0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 4, 8 (`SPEEDS`) | 1 |
| `spin` | `cw`, `ccw` | `cw` |
| `backgroundDirection` | `forward`, `reverse` | `forward` |
| `cursorReactions`, `keyboardReactions` | boolean | true |
| `hidden`, `autoHide` | boolean | false |
| `size` | 0.5 to 1.5 | 1 |
| `quality` | `auto`, `max`, `high`, `medium`, `low` | `auto` |
| `interval` | 5, 15, 25, 50, 100 | 15 |

The level Auto picks is never saved. The panel page is runtime state and is never saved. The
storage version stays 1: a field missing from an older entry falls back to its default alone.

## 6. Quality logic

Pure, in `packages/quality`.

| Level | Frame cap | Rendering |
|---|---|---|
| Max | None (display rate) | Native pixel ratio, extra detail |
| High | 60 | Full detail, pixel ratio up to 2 |
| Medium | 30 | Reduced |
| Low | 20 | Lowest |

Auto from system CPU:

| CPU | Level |
|---|---|
| Under 40% | Max (High on battery or unknown power) |
| 40% to under 65% | High |
| 65% to under 85% | Medium |
| 85% or more | Low |

- Memory above 90% lowers the level by one.
- A reading that calls for a lower level applies at once. Raising needs two readings in a row at
  least 5 points below the limit.
- Frame timing: about 3 s of sustained overload lowers one level, whatever the interval. It never
  raises above what readings allow. After a calm period of 60 s the frame limit lifts one step; if
  that fails, double the wait.
- Compute Pressure `cpu` (Chromium): `serious` caps at Medium, `critical` forces Low.
- The level in use is the lowest any signal allows.
- Ignore frame samples while hidden or while both speeds are 0, and just after a resize, tab return
  or level change.
- Before the first reading, and when the helper is unreachable, Auto starts at High and never goes
  above it.
- Manual levels ignore CPU, memory and frame timing. Manual Max is allowed only on mains power. On
  battery or unknown power it runs High and shows why, and returns to Max when mains is confirmed.
  Unknown counts as not mains.

Render scale is separate from device pixel ratio, so a level change does not cause a resize every
frame. At a given motion setting, real-time animation speed is the same at every level.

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
- Wheel spin rotates about the view axis only. Float is vertical movement or in-plane tilt only.
- Every spinning shape fits the view at all angles.
- Spinning shapes accumulate their angle from elapsed time, speed and direction (`spin`), so a
  change of speed or direction continues from the current angle.
- While the panel is open, the object's centre moves to the centre of the uncovered part of the
  window and its scale shrinks if needed to fit there. Only the object moves; the background and the
  canvas size do not change.
- The Mobius strip is ordinary geometry and may turn freely.
- Backgrounds are full-screen shaders drawn by the same renderer.
- Thumbnails render once through the same renderer and are cached as images. Only the hovered tile
  animates. Rebuild them when a colour drag ends.
- The frame loop is time-based, clamps large deltas, and applies the frame cap. Each layer's time
  advances by the delta times its own speed. The background's pattern clock is signed: it advances
  by the delta times its speed times the direction (`backgroundDirection`, +1 or -1) and wraps into
  its period for negative values too, so a direction change continues from the current time. Key
  effects (ageing, phase offsets, surge) use a separate reaction clock of the delta times the lesser
  of the speed and 2, never negative, so they never run faster than 2x. The scintillating grid's
  flash gap is measured in real time. The frame passes these as three numbers (`dt`, `dtReact`,
  `dtReal`) and a direction `sign` in one reused object. Phase-driven key effects (tunnel speed burst,
  Fraser spin kick) step by `sign` and so follow the direction. A layer at speed 0 is frozen: it takes no time, cursor
  or key input, and key presses sent meanwhile are dropped, not played later.
- With both speeds at 0, the picture is still redrawn when something visible changes (selection,
  colour, size, visibility, quality level, window size, panel position, restored graphics context).
- Dispose geometry, materials, textures and render targets on every switch.
- Handle `webglcontextlost` and `webglcontextrestored`.

## 8. Security

- Listen on `127.0.0.1` only.
- The helper accepts `GET` only, requires a Host of `127.0.0.1` or `localhost` with the served
  port, takes no input and sends no CORS headers.
- No shell: `execFile` with fixed arguments and a timeout.
- The response holds three values and nothing that identifies the machine.

## 9. System helper API

`GET /api/system`, served by both the dev and preview servers.

```json
{ "cpu": 37, "memory": 62, "power": "mains" }
```

`cpu` and `memory` are percentages or `null`. `power` is `mains`, `battery` or `unknown`.

| Value | macOS | Windows |
|---|---|---|
| CPU | Two `os.cpus()` snapshots about 1 s apart | Same |
| Memory | `vm_stat` or `memory_pressure` (`os.freemem()` reads too low) | `os.freemem()` and `os.totalmem()` |
| Power | `pmset -g batt` | `Win32_Battery` |

Do not use `os.loadavg()`: it is always zero on Windows. Concurrent requests share one reading.
Cache power for 15 s. No battery means `mains`.

The page asks once per interval, in every quality mode (manual modes need it for the figures and
Max gating), never overlapping, and not while hidden. The interval is the saved `interval` setting,
also in manual modes, where the slider is hidden. Where the browser Battery Status API exists,
use its events too, so unplugging applies at once.

## 10. Front end

- Plain DOM and CSS. A small store with subscribe and selectors.
- Registries list objects and backgrounds. Each implements `create`, `update(frame, input)` and
  `dispose`; an entry may carry direction labels. Adding one changes no core or UI code.
- `InputSource` gives pointer position, pointer presence and the pending key presses, each as a
  position on a keyboard layout (never the key itself), at most 8 waiting. Ignore keys used on the
  menu and modified shortcuts. Key effects stack in a fixed array of 8 instances per background.
- The panel follows the order in [PRD 5.1](PRD.md#51-layout-and-menu): a fixed header and page row,
  two pages and a shared bottom. A page swap hides the old page and shows the other, which plays a
  short CSS slide (transform and opacity only). The chevron is one button that turns half a turn
  with a CSS transition; with reduced motion the swap is instant and the button does not turn. Focus
  stays on the chevron. The page is runtime state in the store. Icon buttons are real
  buttons with accessible names. The header logo needs no second graphics context.
- Sliders are native range inputs; the quality, interval and motion sliders are index based with
  labelled stops and a dot thumb.
- `DomInputSource` has switches for the cursor and the keyboard, driven by a store subscription.
  With the cursor off, `present` stays false. With the keyboard off, presses are not queued and
  pending ones are cleared. Backgrounds are unchanged.
- Reduced motion: both layers run at an effective speed of 0 for the session, and their sliders show
  0. Moving a slider releases that layer, and its new value saves on release. Until then the saved
  speed is kept.
- The menu button hides only when auto-hide is on and the panel is closed.
- Wake lock: request when visible, request again on `visibilitychange`, keep one sentinel, show
  status. It stays on while both speeds are 0. It needs a secure context, which localhost is.
- Fullscreen needs a click.

## 11. Testing

- Unit: settings fallback (including `spin`, `backgroundDirection`, the reaction switches and the
  speed set), the Low speed hold, signed background time with negative wrap, the reaction clock cap
  and the real-time flash gap, input switches, per-layer speed and freeze, spin angle continuity,
  registries, quality logic, colour derivation, geometry, delta clamp, input normalisation, drag
  versus click, wake lock re-request, CPU calculation, and parsers for each OS command output using
  saved samples.
- Playwright: start-up, menu and its order, the page swap and chevron label, direction labels per
  background, reaction switches, Low hold on the motion sliders, motion sliders at 0, rotation button, object position
  with the panel open and closed, reduced motion, every object and background without console
  errors, object row, Max greyed on battery and on unknown power with a fake helper, helper
  unreachable.
- Test hooks only in the e2e build (`vite build --mode e2e`).
- Deferred by the owner: no tests are written in 0.2.0. This section is the plan.
- Manual: illusion alignment, Fraser spiral and cafe wall by eye, wake lock and helper on both
  systems, 8 hour run, flash check.

## 12. CI

On pull requests:

- `checks`: paths-check, typecheck, lint, format:check, test:coverage, build, bundle-check.
- `e2e`: Playwright Chromium, with failure output uploaded.
- `docs`: script tests, docs-check, `version-check --base origin/<base>`.
- `helper`: system helper tests on macOS and Windows runners.

In 0.2.0 only `checks` (without `test:coverage`) and `docs` (without script tests) exist; the `e2e`
and `helper` jobs wait for the tests.

## 13. Versioning and changelog

`VERSION` is the only source. `CHANGELOG.md` has a `## [X.Y.Z] - YYYY-MM-DD` entry per merged
change and no "Unreleased" section. `check-version.mjs` verifies the format, that the top entry
equals `VERSION`, and with `--base` that the version moved forward. Vite reads `VERSION` at build
time for the menu footer.

## 14. Conventions

See [CLAUDE.md](../CLAUDE.md). Check scripts are `.mjs` with `*.test.mjs` run by `node --test`.
`check-paths.mjs` fails on paths that differ only by letter case. `check-bundle.mjs` fails if the
production build contains test hooks or the start-up script exceeds 800 kB gzipped.

## 15. Milestones

See [PRD.md section 8](PRD.md#8-milestones).

## 16. Later

Sound, more objects and backgrounds, more input sources.
