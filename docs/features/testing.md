# Testing and CI

Status: Not built. PRD: [6](../PRD.md#6-non-functional-requirements). Spec: [11](../TECH_SPEC.md#11-testing). Related: [versioning.md](versioning.md).

## Purpose

Keep behaviour, documents and versions checked on every pull request.

## Data model

None.

## Code map

Planned: `e2e/`, `scripts/check-docs.mjs`, `check-paths.mjs`, `check-bundle.mjs`,
`.github/workflows/ci.yml`.

## Key flows

`pnpm check` locally; CI jobs `checks`, `e2e`, `docs`, `helper`.

## Outside calls

None.

## Rules and invariants

90% line coverage on `packages/*`. No hard-coded browser paths. `docs-check` requires the eight
template headings, a valid status line, working relative links and a matching index.

## Tests

Each check script has its own `*.test.mjs`.

## Known gaps and decisions

None.
