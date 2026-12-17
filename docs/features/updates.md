# Updates

Status: Built. PRD: [6.2](../PRD.md#62-security-and-privacy). Spec: [8](../TECH_SPEC.md#8-security), [9](../TECH_SPEC.md#9-system-helper-api). Related: [desktop-app.md](desktop-app.md), [settings.md](settings.md), [system-helper.md](system-helper.md), [app-shell.md](app-shell.md).

## Purpose

The desktop app (Windows and macOS Apple Silicon) tells the user when a newer release exists, shows
what changed, and installs it and restarts on one click. The browser build (`pnpm dev`,
`pnpm start`) has no update feature and shows nothing. GitHub Releases are the one source of truth.

## Data model

Settings (saved, see [settings.md](settings.md)): `updateCheck` (boolean, default true) and
`updateSkipped` (`''` or `x.y.z`, at most 29 characters, default `''`).

Runtime state in the app store (never saved): `updateSupported`, `updateInstallable`, `updateState`, `updateLatest`,
`updateEntries` and `updateMessage` (a short error of the last install try, or `''`).

The state the server keeps and returns (exact shape, same for all three routes that return state):

```json
{
  "supported": true,
  "installable": true,
  "state": "idle | checking | none | available | installing | error",
  "current": "0.15.0",
  "latest": "0.16.0",
  "entries": [
    {
      "version": "0.16.0",
      "date": "2027-01-02",
      "groups": [{ "title": "Added", "items": ["Text of one bullet."] }]
    }
  ]
}
```

`installable` is false when the app was started by HomeBase (`HOMEBASE` is exactly `1`) and when
updates are unsupported. Under HomeBase the app finds and shows an update but never installs or
restarts from inside: `UpdateService::install` refuses (so `POST /api/update/install` answers 409),
the page hides "Update and restart" and shows "Quit HomeBase's copy and open Project Illusion on its
own to install this update." The environment is read once at the top of `run()` in `lib.rs`.

`latest` is `null` unless the state is `available` or `installing`. `entries` is newest first, only
entries with installed < version <= `latest`, at most 30 entries, 8 groups per entry, 40 items per
group, items cleaned and cut to 600 characters, group titles to 40, and `date` is `YYYY-MM-DD` or
`""`. With `"supported": false` the state is `idle`, `latest` is `null` and `entries` is `[]`. The
Node helper answers `{"supported":false}` only, and the page treats both the same.

`latest.json` (what the app fetches, written by `scripts/release-manifest.mjs`): `version`, `notes`
(the raw markdown of the newest 30 CHANGELOG entries, so one request carries both the version and the
changelog), `pub_date`, and `platforms` with `darwin-aarch64` (the `.app.tar.gz`) and
`windows-x86_64` (the NSIS `-setup.exe`), each as `{ "signature": "<.sig text>", "url": "..." }`.

## Code map

- [update/mod.rs](../../src-tauri/src/update/mod.rs): `UpdateService` (the cached state, the shared
  check, the install gate, the state JSON) and the `UpdateBackend` trait that tests fake.
  [update/notes.rs](../../src-tauri/src/update/notes.rs): the pure `x.y.z` parser and compare and
  `parse_notes`. [update/tauri_backend.rs](../../src-tauri/src/update/tauri_backend.rs): the real
  backend on `tauri-plugin-updater`, the config check and the placeholder key.
- [lib.rs](../../src-tauri/src/lib.rs) registers the plugin only when
  `plugins.updater` is complete. [guard.rs](../../src-tauri/src/guard.rs) and
  [server.rs](../../src-tauri/src/server.rs) carry the three routes.
- [tauri.updater.conf.json](../../src-tauri/tauri.updater.conf.json): the build overlay
  (`bundle.createUpdaterArtifacts`, `plugins.updater`).
- [update-client.ts](../../apps/web/src/update/update-client.ts): the requests and the strict
  response check. [update-controller.ts](../../apps/web/src/update/update-controller.ts): the
  schedule. [update-dialog.ts](../../apps/web/src/app/update-dialog.ts): the modal. The pill and the
  switch are in [panel.ts](../../apps/web/src/app/panel.ts).
- [update/handler.ts](../../services/system-helper/src/update/handler.ts): the Node stub.
- [release-manifest.mjs](../../scripts/release-manifest.mjs) and the `release` job of
  [desktop.yml](../../.github/workflows/desktop.yml).

## Key flows

0. Restart: the app restarts through `AppHandle::restart`, which starts the new process just before
   the old one exits. At startup, `bind_with_retry` in `lib.rs` retries the port bind only on
   `AddrInUse`, every 100 ms for at most 3 s, then takes the normal "port in use" failure path. Other
   errors are not retried.
1. Routes (desktop server, each through the same ordered `check_request` as the media routes):
   `GET /api/update` returns the cached state and never fetches. `POST /api/update/check` runs or
   joins the check and returns the state. `POST /api/update/install` starts the install in the
   background and returns 202 `{"ok":true}` only when the state is `available`; otherwise 409
   `{"ok":false}`. The page sends no body and no query; a POST carries `Origin`.
2. Check: concurrent requests share one fetch, which runs as its own task (a page that leaves does
   not strand the state). A fetch finished less than 60 s ago, or a running install, is answered from
   the cache. The fetch has a 20 s limit. It is one request for `latest.json` through the plugin,
   which compares the version and returns the notes. A failure of any kind (offline, a bad answer,
   a version that is not a plain newer `x.y.z`) is the quiet state `error`; the log says only that a
   check failed.
3. Schedule (the page decides, so the setting is honoured): at start, with `updateCheck` on, the
   page sends `POST /api/update/check`. With it off the page reads `GET /api/update` once, only to
   learn whether updates exist here. Then one 24 h timer re-arms after each check; a check that is
   due while the tab is hidden runs when it shows; one never overlaps another; nothing runs while
   the setting is off; turning it on checks at once if none ran in the last 24 h. If the answer says
   `supported: false` (or the request fails at the first try) nothing more is asked.
4. The pill: a small "Update" button by the version in the panel footer, shown only while the state
   is `available` or `installing` and `latest` is not `updateSkipped`. It opens the modal.
5. The modal (`<dialog>`, `showModal()`, labelled by its heading, Escape closes it, no motion when
   reduced): the notes of every entry between the installed version and `latest`, newest first, then
   "Later", "Skip this version" and "Update and restart". Skip saves `latest` as `updateSkipped`,
   which hides the pill until a newer version is offered.
6. Install: "Update and restart" sends `POST /api/update/install`. The state is `installing`, the
   buttons are disabled and the page reads `GET /api/update` every 2 s (one timer, chained after each
   answer, paused while the tab is hidden, stopped when the state leaves `installing`). The backend
   downloads the installer, the plugin verifies its signature against the app's public key, installs
   it and restarts the app (Windows: the installer closes the app and relaunches it; macOS:
   `AppHandle::restart`). If it fails, the state goes back to `available`, the page shows "The update
   did not finish. Try again." and the buttons work again.

## Outside calls

The one exception to "no external calls", and only in the desktop app's Rust backend: the update
check (`https://github.com/ATP-MiNTo/Project-Illusion/releases/latest/download/latest.json`) and the
download of the installer it names (a `releases/download` address of the same repository). They
happen only when the page asks (the launch check, the 24 h check, or the user's install) and, for
checks, only while `updateCheck` is on. The request carries no user data, only what any HTTP client
sends: the plugin's User-Agent names the plugin and its version, and the address has no placeholder, so the app's own version and system are not in it. The page itself never
reaches GitHub, and the Node helper makes no such call.

## Rules and invariants

- Updates use `tauri-plugin-updater` from Rust only. The page has no Tauri IPC: no capability file,
  `security.capabilities` stays `[]`.
- Only installers whose signature verifies against the public key in the app are installed. The
  endpoint must be `https`. The notes are never trusted: they are parsed into bounded, cleaned
  strings, shown with `textContent`, and never logged, nor is the address or the key.
- Single flight, a 60 s minimum gap, a 20 s limit, and one install at a time (the `installing` state
  is the one-in-flight gate). Reading the state costs nothing.
- Updates are supported only when `plugins.updater` is complete (an `https` endpoint and a public key
  that is not `REPLACE_WITH_UPDATER_PUBLIC_KEY`) and the app runs on Windows or macOS. Otherwise the
  plugin is not registered (it would refuse to start without its config) and the routes report
  `supported: false`. A plain `pnpm desktop:build` and `cargo test` are in this mode.
- HomeBase gate: with `HOMEBASE=1` no install starts, whatever the page sends.
- The page keeps one 24 h timer and at most one 2 s poll timer; no work in the frame loop.
- The plugin uses the operating system's TLS (`native-tls`: SChannel, Secure Transport, OpenSSL on
  Linux) and proxy settings, with no bundled TLS library. Its minimum Rust version is 1.90.
- Versions are compared as plain `x.y.z`; a pre-release or anything else is refused.

## Tests

`cargo test` in `src-tauri`: the version parser and compare, the notes parser (range, order, wrapped
bullets, bad input, every bound), the service (idle, available, none, error, cache for 60 s, a
failed fetch cached, single flight, a page that leaves, the 20 s limit, install only when
available, one in flight, failure back to `available`, unsupported, the HomeBase gate: install
refused, check still works, `installable` in the body), the config check and the
shipped overlay, the guards of the three routes (paths, methods, Origin, query, body) and the routes
with a fake updater. The page, the Node stub and `release-manifest.mjs` have no automated tests yet
(TypeScript tests are deferred); `release-manifest.mjs` exports its functions so they can be tested.

## Known gaps and decisions

- Owner setup, once: run `pnpm tauri signer generate -w ~/.tauri/illusion.key`, paste the public key
  over `REPLACE_WITH_UPDATER_PUBLIC_KEY` in `src-tauri/tauri.updater.conf.json` and commit it, add
  the repository secrets `TAURI_SIGNING_PRIVATE_KEY` (the private key's text) and
  `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (empty if it has none), then push a tag `vX.Y.Z` equal to
  `VERSION`. The Desktop workflow fails at once, with a message, on a tag build whose key is still the
  placeholder or whose secret is missing. Keep the private key safe: a lost key means the installed
  apps can never update again. A manual (`workflow_dispatch`) run stays unsigned and makes no release.
- The first release that contains this feature cannot be reached by an update: an installed older
  app has no updater, so it is installed by hand once.
- macOS: the app is signed ad hoc, so the signature changes with every build. macOS ties its
  permission grants (Automation, System Audio Recording) to the signature, so they may need to be
  granted again after an update (see [desktop-app.md](desktop-app.md)). Developer ID signing would
  fix it. The update archive itself is verified by the updater key, not by Apple.
- The backend has one `installing` state, so the dialog says "Downloading and installing" and does
  not show download progress.
- Only `darwin-aarch64` and `windows-x86_64` are in `latest.json`; an Intel Mac or Linux gets the
  quiet `error` state. A Windows install from the `.msi` is offered the NSIS installer.
- The tag's CHANGELOG entry is the release text. `notes` carries the newest 30 entries; an app more
  than 30 releases behind sees the newest 30 of its gap.
- Decision: the page, not the backend, schedules the checks, so the setting is honoured with no
  setting stored on the Rust side.
- Decision: install failure returns to `available` (the page tells it from success because a success
  restarts the app), which keeps the state shape exact.
