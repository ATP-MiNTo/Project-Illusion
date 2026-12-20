# Versioning

Status: Built. PRD: [10](../PRD.md#10-decisions-log). Spec: [13](../TECH_SPEC.md#13-versioning-and-changelog). Related: [testing.md](testing.md).

## Purpose

One version, shown in the menu and recorded in the changelog.

## Data model

[VERSION](../../VERSION) and [CHANGELOG.md](../../CHANGELOG.md). The desktop crate version is in
[Cargo.toml](../../src-tauri/Cargo.toml) (`[package]`) and in
[Cargo.lock](../../src-tauri/Cargo.lock) (the `illusion-desktop` entry).

## Code map

[check-version.mjs](../../scripts/check-version.mjs); the Vite `define` in
[vite.config.ts](../../vite.config.ts) that gives the panel footer `__APP_VERSION__`. The release
tag check is `versionOfTag` in [release-manifest.mjs](../../scripts/release-manifest.mjs), used by
the `release` job of [desktop.yml](../../.github/workflows/desktop.yml).

## Key flows

Each change: bump `VERSION`, add a dated entry, run `pnpm version-check` (with `--base origin/main`
to compare with the base branch). CI's `docs` job runs the same check against the pull request's
base, so a pull request must raise `VERSION`. The check also fails unless `src-tauri/Cargo.toml`
`[package]` and the `illusion-desktop` entry in `src-tauri/Cargo.lock` both equal `VERSION`,
because the updater compares the release version with the crate version.

A release is a `vX.Y.Z` tag. The `release` job runs only on a tag, and `release-manifest.mjs`
refuses a tag that is not `vX.Y.Z` or that does not equal `VERSION`.

## Outside calls

None.

## Rules and invariants

No "Unreleased" section. Top entry equals `VERSION`. Higher than the base branch (CI, with `--base`).
The desktop crate version equals `VERSION`. The script does not check the bump size (a feature
raises the minor number, a fix, docs or chore change the patch number, a breaking change to
settings, stored data or the HomeBase contract the major number, only with the owner's approval);
it is a rule in CLAUDE.md.

## Tests

Planned: script tests with `node --test`. Not written yet (deferred by the owner).

## Known gaps and decisions

None.
