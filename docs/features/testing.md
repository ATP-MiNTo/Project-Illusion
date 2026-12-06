# Testing and CI

Status: Partial. PRD: [6](../PRD.md#6-non-functional-requirements). Spec: [11](../TECH_SPEC.md#11-testing). Related: [versioning.md](versioning.md).

## Purpose

Keep behaviour, documents and versions checked on every pull request.

## Data model

None.

## Code map

- [check-docs.mjs](../../scripts/check-docs.mjs), [check-paths.mjs](../../scripts/check-paths.mjs),
  [check-bundle.mjs](../../scripts/check-bundle.mjs), [check-version.mjs](../../scripts/check-version.mjs).
- [ci.yml](../../.github/workflows/ci.yml).
- [eslint.config.js](../../eslint.config.js): type-checked rules and the rules that keep
  `packages/*` pure, keep storage in `persistence/` and keep DOM events out of backgrounds.
- Planned, not yet present: `e2e/`, `*.test.mjs` next to each script, Vitest tests next to the code.

## Key flows

`pnpm check` locally runs, in CI order: paths-check, typecheck, lint, format:check, build,
bundle-check, docs-check, version-check. CI jobs: `checks` (paths-check, typecheck, lint,
format:check, build, bundle-check) and `docs` (docs-check, `version-check --base origin/<base>`).

## Outside calls

None.

## Rules and invariants

No hard-coded browser paths. `docs-check` requires the eight template headings, a valid status
line, working relative links (including heading anchors) and a matching index.
`bundle-check` limits the gzipped entry script to 800 kB and fails on test hooks. Test hooks exist
only in the e2e build, and there is no e2e build yet.

## Tests

Planned: Vitest with a 90% line coverage gate on `packages/*`; Playwright acceptance checks; each
check script with its own `*.test.mjs`; system helper tests on macOS and Windows runners. Tests are
not written yet (deferred by the owner). Until then the `e2e`, `helper` and coverage CI jobs and the
`test`, `test:coverage`, `test:scripts` and `e2e` commands do not exist.

## Known gaps and decisions

- Decision (owner): no tests in the first build. The pure packages are written so they can be tested
  without changes.
- The 90% coverage gate cannot hold until unit tests exist, so it is not enforced.
- Prettier ignores Markdown, so hand-wrapped documents are not reflowed.
