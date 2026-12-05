# Architecture

Cross-cutting rules and the feature index. Details are in [TECH_SPEC.md](TECH_SPEC.md).

## Components

```mermaid
flowchart LR
  subgraph Browser
    UI[Menu and pickers]
    STORE[(Settings store)]
    IN[InputSource]
    LOOP[Frame loop]
    GL[One WebGL renderer<br/>object and background]
    Q[Quality governor<br/>pure]
  end
  subgraph Local server on 127.0.0.1
    H[System helper<br/>GET /api/system]
  end
  OS[macOS or Windows]

  UI --> STORE --> LOOP
  UI -- panel open or closed --> LOOP
  IN --> LOOP --> GL
  LOOP -- frame timing --> Q
  H -- CPU, memory, power --> Q
  Q -- level --> LOOP
  H --> OS
```

## Frame flow

```mermaid
sequenceDiagram
  participant R as requestAnimationFrame
  participant L as Frame loop
  participant I as InputSource
  participant S as Scene
  participant Q as Quality governor

  R->>L: timestamp
  L->>L: apply frame cap, clamp delta
  L->>I: read state
  L->>S: update object (dt x objectSpeed), skipped at 0
  L->>S: update background (dt x backgroundSpeed), skipped at 0
  L->>S: place object for panel state and render once
  L->>Q: frame sample
  Q-->>L: level (only when it changes)
```

## Reading flow

```mermaid
sequenceDiagram
  participant P as Page
  participant H as System helper
  participant Q as Quality governor

  P->>H: GET /api/system (once per interval, only while visible)
  H-->>P: cpu, memory, power
  P->>Q: reading
  Q-->>P: level and whether Max is allowed
```

## Cross-cutting rules

### Calls and performance

- No N+1 work. One reading per interval, never overlapping.
- One frame loop, one renderer, no per-frame allocations.
- Object and background have independent speeds. A speed of 0 freezes that layer.
- Nothing that scales with the number of objects or backgrounds runs each frame.

### Storage

- One `localStorage` entry, written when a setting changes: sliders on release, other controls on
  click. Never during a drag or in the frame loop.

### Security

- Loopback only. Read-only helper. No external calls. See TECH_SPEC section 8.

### Package boundaries

- `packages/*` are pure. Only the helper reads the OS. Only `persistence/` touches storage.

## Testing layers

Unit tests for pure packages and parsers, component-level tests for the menu, Playwright for
acceptance checks.

## Feature index

| Feature | Doc | Status |
| --- | --- | --- |
| App shell and menu | [features/app-shell.md](features/app-shell.md) | Not built |
| Objects | [features/objects.md](features/objects.md) | Not built |
| Backgrounds | [features/backgrounds.md](features/backgrounds.md) | Not built |
| Pickers | [features/pickers.md](features/pickers.md) | Not built |
| Colour | [features/colour.md](features/colour.md) | Not built |
| Quality | [features/quality.md](features/quality.md) | Not built |
| System helper | [features/system-helper.md](features/system-helper.md) | Not built |
| Input | [features/input.md](features/input.md) | Not built |
| Settings | [features/settings.md](features/settings.md) | Not built |
| Wake lock and fullscreen | [features/wake-lock-and-fullscreen.md](features/wake-lock-and-fullscreen.md) | Not built |
| Versioning | [features/versioning.md](features/versioning.md) | Not built |
| Testing and CI | [features/testing.md](features/testing.md) | Not built |
