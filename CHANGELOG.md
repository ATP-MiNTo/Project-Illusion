# Changelog

All notable changes to Project Illusion are listed here, newest first.

Versioning: [semver](https://semver.org/). The version lives in the `VERSION` file at the repo
root and stays `0.x` until the owner releases `1.0.0`. Every merged change bumps `VERSION` and adds
a dated entry for that version. There is no "Unreleased" section.

## [0.3.0] - 2026-12-07

### Added

- `homebase.json`, so HomeBase can list, update and start the app at
  `http://illusion.localhost:4300`. The start scripts already met the protocol (`--port N`,
  `--no-browser`, build only on change, no git).

## [0.2.0] - 2026-12-05

### Added

- The app, milestones M1 to M6 together: Vite and TypeScript workspace, one Three.js renderer, the
  frame loop, and the full menu in its fixed order with fullscreen, wake lock and saved settings.
- Seven objects: endless triangle, impossible cube, trident, Mobius strip, square, pentagon and
  rhombus, with shading, soft shadows, wheel spin, float and a travelling light.
- Eight animated backgrounds as shaders, including the Fraser spiral and the cafe wall, with cursor
  and key reactions through one `InputSource`.
- Pickers with cached 3D thumbnails and one live hover preview; colour presets, hue and strength.
- System helper (`GET /api/system`), quality levels with an Auto governor, power-gated Max.
- Start scripts for macOS and Windows, check scripts (docs, version, paths, bundle) and CI.

### Changed

- Every panel row is live, because M1 to M6 were built together; no disabled placeholder rows.
- Feature docs describe the built code. Tests are deferred by the owner and listed as planned.
- Placeholders awaiting the owner: preset colours, the background dim amount, the square, pentagon
  and rhombus topology, and the loop periods of backgrounds without a stated period.

## [0.1.1] - 2026-12-05

### Changed

- Geometry returns plain data only; `apps/web/src/objects` builds the Three.js meshes.
- The helper poll uses the saved interval in every quality mode, including manual modes.
- Manual Max needs mains power; on battery or unknown power it runs High and shows why.
- M2 lays out the full menu; sections not yet built are disabled placeholders.
- Sliders save on release, buttons on click; storage is validated on every read.

## [0.1.0] - 2026-12-04

### Added

- Project documents: product requirements, technical specification, architecture, feature docs and
  working rules. No app code yet.
- Planned design: menu panel with Object, Background and Performance sections; separate motion
  sliders for object and background; rotation direction for the spinning shapes; object recentring
  beside the open panel; seven objects and eight animated backgrounds.
