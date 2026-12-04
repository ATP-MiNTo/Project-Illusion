# Versioning

Status: Not built. PRD: [10](../PRD.md#10-decisions-log). Spec: [13](../TECH_SPEC.md#13-versioning-and-changelog). Related: [testing.md](testing.md).

## Purpose

One version, shown in the menu and recorded in the changelog.

## Data model

[VERSION](../../VERSION) and [CHANGELOG.md](../../CHANGELOG.md).

## Code map

Planned: `scripts/check-version.mjs` and its test, Vite `define` for the footer.

## Key flows

Each change: bump `VERSION`, add a dated entry, run `pnpm version-check`.

## Outside calls

None.

## Rules and invariants

No "Unreleased" section. Top entry equals `VERSION`. Higher than the base branch. `0.x` until the
owner says `1.0.0`.

## Tests

Script tests with `node --test`.

## Known gaps and decisions

Both documents exist; the check script does not yet.
