# Testing and CI

Status: Partial. PRD: [6](../PRD.md#6-non-functional-requirements). Spec: [11](../TECH_SPEC.md#11-testing). Related: [versioning.md](versioning.md).

## Purpose

Keep behaviour, documents and versions checked on every pull request.

## Data model

None.

## Code map

- [check-docs.mjs](../../scripts/check-docs.mjs), [check-paths.mjs](../../scripts/check-paths.mjs),
  [check-bundle.mjs](../../scripts/check-bundle.mjs),
  [check-version.mjs](../../scripts/check-version.mjs).
- [ci.yml](../../.github/workflows/ci.yml) and [desktop.yml](../../.github/workflows/desktop.yml).
- [eslint.config.js](../../eslint.config.js): type-checked rules and the rules that keep
  `packages/*` pure, keep storage in `persistence/` and keep DOM events out of backgrounds.
- Rust unit tests (`#[cfg(test)]` modules) in [src-tauri](../../src-tauri/src).
- [vitest.config.ts](../../vitest.config.ts): finds `packages/*/src/**/*.test.ts`, v8 coverage over
  `packages/*/src/**` with the line gate. Unit tests sit next to the code
  (`packages/<name>/src/*.test.ts`).
- [playwright.config.ts](../../playwright.config.ts) and [e2e](../../e2e): the Playwright checks.
  `fixtures.ts` fails a test on any console error or page error and seeds saved settings.
- Planned, not yet present: `*.test.mjs` next to each script.

## Key flows

`pnpm check` locally runs, in CI order: paths-check, typecheck, lint, test:coverage, format:check,
build, bundle-check, docs-check, version-check. It does not run the Rust checks or `pnpm e2e` (that
needs a browser). CI jobs in `ci.yml`:
`checks` (paths-check, typecheck, lint, test:coverage, format:check, build, bundle-check), `docs` (docs-check,
`version-check --base origin/<base>`), `e2e` (installs Chromium with `pnpm exec playwright install
--with-deps chromium`, runs `pnpm e2e`, uploads `playwright-report` only on failure) and `rust` (`cargo fmt --check`, `cargo clippy` with
`-D warnings` for the host and for `aarch64-apple-darwin`, then `cargo test` in `src-tauri`).
`desktop.yml` runs on a manual start and on a `v*` tag: it builds the installers for Windows, macOS
(Apple Silicon) and Linux and checks their contents. On a tag it also writes the updater manifest
and creates the release.

## Outside calls

None.

## Rules and invariants

No hard-coded browser paths. `docs-check` requires the eight template headings, a valid status
line, working relative links (including heading anchors) and a matching index.
`bundle-check` limits the gzipped entry script to 800 kB and fails on test hooks. Test hooks exist
only in the e2e build, and there is no e2e build yet: the Playwright checks run against the normal
build and add no hook to the app.

## Tests

Present: Rust unit tests in the desktop app, run by `cargo test` in the CI `rust` job on Linux only.
Tests compiled only for Windows or macOS therefore do not run in CI.

Present: Vitest unit tests for the four pure packages, next to the code (`pnpm test`). `pnpm
test:coverage` adds v8 coverage over `packages/*/src/**` and fails below 90% of lines, for all
packages together and for each package alone (`schema`, `geometry`, `quality`, `colour`). Tests
pass time in and use no clock, random numbers, files or network, so they run unchanged on Linux,
macOS and Windows. They are type-checked by `pnpm typecheck` and linted like the rest, and the web
build never imports them. The strict settings import check ([import.test.ts](../../packages/schema/src/import.test.ts)) is among them. The CI `checks` job runs `pnpm test:coverage` on Linux.

Present: Playwright acceptance checks in `e2e/` (`pnpm e2e`), DOM assertions only, no pixel checks.
Run by `node scripts/start.mjs --port 5174 --no-browser` (the config starts it, or reuses a server
already on that port when not in CI), in one Chromium project with software WebGL (ANGLE and
SwiftShader), reduced motion and one retry in CI. Each spec seeds `localStorage` with an init
script and fails on any console or page error. The specs: `app-shell` (canvas, burger, close, page
toggle), `pickers` (object tile, saved across a reload, Swivel only for the cube, Wheel only for the triangle, square and pentagon), `effects` (White
dwarf and Gravity on every object), `welcome` (fresh profile, Skip, saved settings), `quality-switch` (no empty canvas on a
quality change or a resize, see [quality.md](quality.md)), `settings-window`
(nav, `aria-current`, desktop-only pages hidden), `helper-guard` (the guard's status codes, with
the request fixture and no page) `rich-scenes` (Enchant and the finishes, see [rich-effects.md](rich-effects.md)) and `fake-helper` (`page.route` on `/api/media` for the music
bubble, and on `/api/system` for the greyed Very high on battery).
The desktop app's routes are stubbed by [desktop-stub.ts](../../e2e/desktop-stub.ts) for the overlay,
shortcut and screen checks ([settings-overlay.spec.ts](../../e2e/settings-overlay.spec.ts)).

Run them with `pnpm exec playwright install chromium` once, then `pnpm e2e`. To use a Chromium
that is already installed, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to its binary; the config reads it
and no browser path is written in the repository. They run on Linux, macOS and Windows; CI runs
them on Linux.

Planned: the rest of the Playwright list in the spec (sliders, colour, sound, per-background
checks and the e2e build with hooks); each check script with its own `*.test.mjs`; system helper
tests on macOS and Windows runners. These are not written yet (deferred by the owner), so the
`helper` job and the `test:scripts` command do not exist.

## Known gaps and decisions

- Decision (owner): no TypeScript tests in the first build. The pure packages are written so they
  can be tested without changes.
- The coverage gate counts lines only, as the plan says. Branch coverage is reported but not gated.
- Tests of the app code in `apps/web` (stores, parsers, menu) are not written yet.
- Prettier ignores Markdown, so hand-wrapped documents are not reflowed.
