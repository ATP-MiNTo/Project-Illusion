# Project Illusion

A page of optical illusions to leave open on a second monitor. One 3D illusion object turns over a
moving illusion background. The screen stays awake while the page is visible, unless the "Screen
awake" switch in the footer is turned off (it is on by default). The object and the background each
have a motion slider that can stop them.

Status: built (milestones M1 to M6). TypeScript tests are not written yet. The Rust desktop app has
unit tests (`cargo test` in `src-tauri`). Preset colours, the dim amount, the square, pentagon and
rhombus drawings and some loop periods are placeholders for the owner to confirm; they are listed in
the feature docs.

## Requirements

- macOS, Windows or Linux. The music bubble and the sound need macOS or Windows; elsewhere they
  report as unavailable.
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

## Install the desktop app

The desktop app is for people without Node or a terminal. Download the file for your system from
the releases. None of the builds has a developer signature, so each system warns once. The app
serves the page on `http://127.0.0.1:5173` and shows it in its own window; a second launch focuses
the open window. To use another port, start it with `--port N`.

**Windows.** Run the `.exe` (NSIS) setup. It installs for the current user only and needs no
administrator rights. SmartScreen says it protects your PC: choose "More info", then "Run anyway".
The app needs the WebView2 runtime, which Windows 11 has and the installer fetches if missing.

**macOS (Apple Silicon).** Open the `.dmg` and drag Project Illusion to `/Applications`. The app is
only ad hoc signed and not notarised, so Gatekeeper refuses it at first. Remove the quarantine mark,
then open it:

```sh
xattr -dr com.apple.quarantine "/Applications/Project Illusion.app"
```

**Linux.** Install the `.deb` with `sudo apt install ./<file>.deb`. It installs
`/usr/bin/project-illusion`. For the AppImage, run `chmod +x <file>.AppImage` and start it. HomeBase's
desktop path covers the `.deb` only.

Build it yourself with Rust (stable) and the Tauri prerequisites for your system:

```sh
pnpm install
pnpm desktop:build   # installers are written to src-tauri/target/release/bundle
```

`pnpm desktop:dev` runs it in development. See [desktop app](docs/features/desktop-app.md).

**Settings shortcut.** In the desktop app, Ctrl+Alt+I opens the settings menu as a floating window over
the desktop. Change it or turn it off under General.

**Updates.** The desktop app can update itself. It looks for a newer release at 03:00 local time each
day, or at start when the app was not running at 03:00, unless "Check for updates daily" is turned off in the menu (on by
default). Clicking the footer pill checks by hand, even with the daily check off. The pill shows
"Check for updates", "Checking…", "Up to date" or "Couldn't check" (for 3 s), "Update ready",
"Downloading N%", "Updates on next start" or "Installing…". Clicking "Update ready" opens the
update dialog. "Update now" downloads the update with a progress bar, counts down 5 s (Cancel stops
it), then installs and restarts. "Update on next start" saves the verified installer, and the app
installs it before its window opens at the next start. After an update that installed itself, a
"What's new" dialog ("Updated to vX") shows the release notes once. The app accepts only installers
signed with its updater key, and its only outside request goes to this project's GitHub releases.

## HomeBase

[HomeBase](https://github.com/ATP-MiNTo/Homebase) lists, starts and stops the app in one click:
clone it into HomeBase's apps folder and approve it there. It reads [homebase.json](homebase.json).

- HomeBase 0.14.0 or later starts the installed desktop app (the `desktop` block) instead of the
  `start` command, and passes `--port N`. When the desktop app is not installed it falls back to
  `start`, which runs the Node app and opens it at `http://illusion.localhost:4300`.
- The desktop app updates itself only when you run it outside HomeBase. Started by HomeBase, it
  still checks and shows that an update exists, but "Update now", "Update on next start" and the
  install are refused; quit HomeBase's copy and open Project Illusion on its own to update it.
- A second Start while the app is already open focuses the open window, and HomeBase shows its
  "already open" message.
- HomeBase can also show notifications from the apps it runs (such as PRDashboards) as a small
  message in the top right corner (see [notifications](docs/features/notifications.md)).

## Documents

- [Product requirements](docs/PRD.md)
- [Technical specification](docs/TECH_SPEC.md)
- [Architecture and feature index](docs/architecture.md)
- [Feature docs](docs/features/README.md)
- [Changelog](CHANGELOG.md)
