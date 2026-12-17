# Versioning

Status: Built. PRD: [10](../PRD.md#10-decisions-log). Spec: [13](../TECH_SPEC.md#13-versioning-and-changelog). Related: [testing.md](testing.md).

## Purpose

One version, shown in the menu and recorded in the changelog.

## Data model

[VERSION](../../VERSION) and [CHANGELOG.md](../../CHANGELOG.md).

## Code map

[check-version.mjs](../../scripts/check-version.mjs); the Vite `define` in
[vite.config.ts](../../vite.config.ts) that gives the panel footer `__APP_VERSION__`.

## Key flows

Each change: bump `VERSION`, add a dated entry, run `pnpm version-check` (with `--base origin/main`
to compare with the base branch). The check also fails unless `src-tauri/Cargo.toml` `[package]`
and the `illusion-desktop` entry in `src-tauri/Cargo.lock` both equal `VERSION`, because the
updater compares the release version with the crate version.

## Outside calls

None.

## Rules and invariants

No "Unreleased" section. Top entry equals `VERSION`. Higher than the base branch. `0.x` until the
owner says `1.0.0`. The desktop crate version equals `VERSION`.

## Tests

Planned: script tests with `node --test`. Not written yet (deferred by the owner).

## Known gaps and decisions

None.
