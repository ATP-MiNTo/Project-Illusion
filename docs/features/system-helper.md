# System helper

Status: Built. PRD: [6.2](../PRD.md#62-security-and-privacy). Spec: [9](../TECH_SPEC.md#9-system-helper-api). Related: [quality.md](quality.md).

## Purpose

Gives the page CPU, memory and power readings, which a browser cannot read itself.

## Data model

`{ cpu: number | null, memory: number | null, power: 'mains' | 'battery' | 'unknown' }`.

## Code map

- [index.ts](../../services/system-helper/src/index.ts): the Vite plugin for the dev and preview servers.
- [handler.ts](../../services/system-helper/src/handler.ts): method, Host, path and response.
- [reader.ts](../../services/system-helper/src/reader.ts): the shared reading, CPU sampling, power cache.
- [parsers.ts](../../services/system-helper/src/parsers.ts), [exec.ts](../../services/system-helper/src/exec.ts).

## Key flows

1. Request arrives; check Host, method and path.
2. Take or share a reading; return it. Concurrent requests share one reading in flight.
3. On failure return `null` or `unknown` for that value.

## Outside calls

No network. macOS: `pmset -g batt` and `vm_stat`. Windows: a PowerShell `Win32_Battery` query.
Other systems: CPU and memory from `os`, power `unknown`. Power cached 15 s. CPU from two
`os.cpus()` snapshots 1 s apart.

## Rules and invariants

Loopback only (`127.0.0.1`, strict port, `cors: false` in the Vite config). `GET` only; a Host other
than `127.0.0.1:<port>` or `localhost:<port>` gets 403, another method 405, a query string 400. No
CORS headers. `execFile` with fixed arguments, a 4 s timeout and no shell. Three values and nothing
that identifies the machine. Never `os.loadavg()`. Never blocks the server: reads are asynchronous.

## Tests

Planned: parser unit tests from saved command output; run on macOS and Windows runners. Tests are not
written yet (deferred by the owner).

## Known gaps and decisions

- macOS memory is pages active, wired and held by the compressor, over total memory, from `vm_stat`.
  Verify it against Activity Monitor.
- The Windows battery query depends on PowerShell being on the path. Statuses 1, 4 and 5 count as
  battery; no battery counts as mains.
- On macOS and Windows, none of this has been run yet (the build session had Linux only).
