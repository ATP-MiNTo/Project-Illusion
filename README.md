# Project Illusion

A page of optical illusions to leave open on a second monitor. One 3D illusion object turns over a
moving illusion background, and the screen stays awake while the page is visible. The object and the
background each have a motion slider that can stop them.

Status: planned, not built.

## Requirements

- macOS or Windows
- Node 22 and pnpm 10
- A current Chrome, Edge, Firefox, or Safari (macOS)

## Run the app

Available after milestone M1.

```sh
pnpm install
pnpm start
```

You can also use `scripts/start.sh`, `scripts/start.command` (macOS) or `scripts/start.cmd`
(Windows). Options: `--port N`, `--no-browser`. The default address is `http://127.0.0.1:5173`.

Always open the same address. Saved settings belong to that address.

## Documents

- [Product requirements](docs/PRD.md)
- [Technical specification](docs/TECH_SPEC.md)
- [Architecture and feature index](docs/architecture.md)
- [Changelog](CHANGELOG.md)
