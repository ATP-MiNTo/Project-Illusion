# Project Illusion

A page of optical illusions to leave open on a second monitor. One 3D illusion object turns over a
moving illusion background, and the screen stays awake while the page is visible. The object and the
background each have a motion slider that can stop them.

Status: built (milestones M1 to M6). Tests are not written yet. Preset colours, the dim amount, the
square, pentagon and rhombus drawings and some loop periods are placeholders for the owner to
confirm; they are listed in the feature docs.

## Requirements

- macOS or Windows
- Node 22 and pnpm 10
- A current Chrome, Edge, Firefox, or Safari (macOS)

## Run the app

```sh
pnpm install
pnpm start
```

Other commands: `pnpm dev` (development server), `pnpm check` (every check, in CI order),
`pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm build`, `pnpm bundle-check`,
`pnpm docs-check`, `pnpm version-check` and `pnpm paths-check`.

You can also use `scripts/start.sh`, `scripts/start.command` (macOS) or `scripts/start.cmd`
(Windows). Options: `--port N`, `--no-browser`. The default address is `http://127.0.0.1:5173`.

Always open the same address. Saved settings belong to that address.

[HomeBase](https://github.com/ATP-MiNTo/Homebase) can also update and start the app in one click:
clone it into HomeBase's apps folder and approve it there. It reads [homebase.json](homebase.json)
and opens the app at `http://illusion.localhost:4300`, which keeps its own saved settings. It can
also show notifications from the apps HomeBase runs (such as PRDashboards) as a small message in the top right corner (see
[notifications](docs/features/notifications.md)).

## Documents

- [Product requirements](docs/PRD.md)
- [Technical specification](docs/TECH_SPEC.md)
- [Architecture and feature index](docs/architecture.md)
- [Feature docs](docs/features/README.md)
- [Changelog](CHANGELOG.md)
