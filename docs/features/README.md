# Feature docs

One doc per feature. Together with [architecture.md](../architecture.md) they are the source of
truth for how the app is built. Once built, they describe what the code does. Before that, they
are marked `Not built` and describe the plan.

## Workflow rules

- Read the feature docs a task touches before starting, and follow them.
- A change to a feature's behaviour, data, flows, files or tests updates its doc in the same PR.
- A new feature adds a doc from the template below and a row in the `architecture.md` index.
- The PR's Change list names every feature doc it updated.
- When code and doc disagree, fix the one that is wrong in the same PR.

## Writing a doc

- Keep every heading from the template, in order. Write "None." where there is nothing to say.
- Link existing files with repo-relative links. Write planned paths as inline code. No line numbers.
- Link to the PRD and TECH_SPEC instead of copying them.
- Status is one of `Built`, `Partial` or `Not built`.
- `pnpm docs-check` fails when a doc's headings, its `Status:` line, a relative link or a heading
  anchor, or its index row in `architecture.md` does not match the rules above.

## Template

```markdown
# <Feature name>

Status: Built | Partial | Not built. PRD: <link>. Spec: <link>. Related: <links>.

## Purpose

## Data model

## Code map

## Key flows

## Outside calls

## Rules and invariants

## Tests

## Known gaps and decisions
```
