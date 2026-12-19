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
- Planned, not yet present: `e2e/`, `*.test.mjs` next to each script.

## Key flows

`pnpm check` locally runs, in CI order: paths-check, typecheck, lint, test:coverage, format:check,
build, bundle-check, docs-check, version-check. It does not run the Rust checks. CI jobs in `ci.yml`:
`checks` (paths-check, typecheck, lint, test:coverage, format:check, build, bundle-check), `docs` (docs-check,
`version-check --base origin/<base>`) and `rust` (`cargo fmt --check`, `cargo clippy` with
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
only in the e2e build, and there is no e2e build yet.

## Tests

Present: Rust unit tests in the desktop app, run by `cargo test` in the CI `rust` job on Linux only.
Tests compiled only for Windows or macOS therefore do not run in CI.

Present: Vitest unit tests for the four pure packages, next to the code (`pnpm test`). `pnpm
test:coverage` adds v8 coverage over `packages/*/src/**` and fails below 90% of lines, for all
packages together and for each package alone (`schema`, `geometry`, `quality`, `colour`). Tests
pass time in and use no clock, random numbers, files or network, so they run unchanged on Linux,
macOS and Windows. They are type-checked by `pnpm typecheck` and linted like the rest, and the web
build never imports them. The strict settings import check ([import.test.ts](../../packages/schema/src/import.test.ts)) is among them. The CI `checks` job runs `pnpm test:coverage` on Linux.

Planned: Playwright acceptance checks; each check script with its own `*.test.mjs`; system helper
tests on macOS and Windows runners. These are not written yet (deferred by the owner), so the
`e2e`, `helper` jobs and the `test:scripts` and `e2e` commands do not exist.

## Known gaps and decisions

- Decision (owner): no TypeScript tests in the first build. The pure packages are written so they
  can be tested without changes.
- The coverage gate counts lines only, as the plan says. Branch coverage is reported but not gated.
- Tests of the app code in `apps/web` (stores, parsers, menu) are not written yet.
- Prettier ignores Markdown, so hand-wrapped documents are not reflowed.
