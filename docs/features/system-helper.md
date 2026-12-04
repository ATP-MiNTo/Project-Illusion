# System helper

Status: Not built. PRD: [6.2](../PRD.md#62-security-and-privacy). Spec: [9](../TECH_SPEC.md#9-system-helper-api). Related: [quality.md](quality.md).

## Purpose

Gives the page CPU, memory and power readings, which a browser cannot read itself.

## Data model

`{ cpu: number | null, memory: number | null, power: 'mains' | 'battery' | 'unknown' }`.

## Code map

Planned: `services/system-helper/` (Vite plugin, one reader per OS, parsers).

## Key flows

1. Request arrives; check method and Host.
2. Take or share a reading; return it.
3. On failure return `null` or `unknown` for that value.

## Outside calls

No network. macOS: `pmset -g batt` and `vm_stat` or `memory_pressure`. Windows: a `Win32_Battery`
query. Power cached 15 s.

## Rules and invariants

Loopback only, read-only, no shell, fixed arguments, timeouts, never block the server.

## Tests

Parser unit tests from saved command output; run on macOS and Windows runners.

## Known gaps and decisions

Verify the macOS memory calculation against Activity Monitor.
