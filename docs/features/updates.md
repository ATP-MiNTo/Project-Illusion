# Updates

Status: Built. PRD: [6.2](../PRD.md#62-security-and-privacy). Spec: [8](../TECH_SPEC.md#8-security), [9](../TECH_SPEC.md#9-system-helper-api). Related: [desktop-app.md](desktop-app.md), [settings.md](settings.md), [system-helper.md](system-helper.md), [app-shell.md](app-shell.md).

## Purpose

The desktop app (Windows and macOS Apple Silicon) tells the user when a newer release exists, shows
what changed, downloads it with a progress bar, and installs it and restarts, now or at the next
start. After an update installed itself, a "what's new" dialog shows the merged notes once. The
browser build (`pnpm dev`, `pnpm start`) has no installer; its pill instead pulls the latest `main`
into the local checkout (see below). GitHub Releases are the one source of truth.

## Data model

Settings (saved, see [settings.md](settings.md)): `updateCheck` (boolean, default true). It only
controls the automatic check (daily at 03:00 local time); the footer pill can always check by hand. The old `updateSkipped`
setting is gone (a saved value is dropped when the settings are read), and so is "Skip this version".

When `updateSupported` is false (the browser build, or a desktop build without the updater such as
`desktop:dev`) the daily-check switch is hidden but the pill stays, labelled "Check for updates". A click
makes no backend call, except in the browser build with a git checkout (below): it shows a `role="status"` line (`#update-notice`, in the footer under the pills,
cleared after 10 s, when the menu closes and when updates become supported). In the browser it reads
"To update, pull the latest code and run pnpm start."; in the desktop app (`appAvailable`) "This build
doesn't update itself. Install a release to get updates." (0.28.0).

**Browser build, update from main.** `GET /api/update` answers `{"supported":false}` and adds
`"source":true` when the helper's repository root (resolved from its own module path) is a git
checkout, found once at start and cached (no git call per poll). The page keeps it as `updateSource`
(default false). With `updateSource` true and no desktop app, a pill click calls `POST /api/update/pull`
(75 s timeout; the pill shows "Updating…", is `aria-busy` and disabled while it runs). The helper
(Node only; the Rust server has no such route and answers 404) passes the usual page checks, then, in
the repository root with no shell and fixed arguments, failing closed: `git rev-parse --show-toplevel`
must equal the root (else `not-repo`); `git symbolic-ref --short HEAD` must be `main` (`not-main`);
`git status --porcelain --untracked-files=no` must be empty (`dirty`); `git fetch --no-tags origin main`
(60 s); `git rev-list --count HEAD..FETCH_HEAD` of 0 is `up-to-date`; `git merge --ff-only FETCH_HEAD`
is `updated`, else `failed`. It answers 200 `{"result":"..."}`; a second request while one runs is 409
and more than one in 30 s is 429. The notice reads: updated "Updated to the latest main. Restart pnpm
start to use it." (kept until the menu closes); up-to-date "Already on the latest main."; not-main
"Switch to the main branch to update."; dirty "Commit or stash your changes to update."; anything else
"Couldn't update. Pull the latest code and run pnpm start." The others clear after 10 s.

Runtime state in the app store (never saved): `updateSupported`, `updateSource`, `updateInstallable`, `updateState`,
`updateLatest`, `updateEntries`, `updateMessage` (a short error of the last start, download or
install try, or `''`), `updateMode` (`now`, `next` or `null`), `updateProgress` (`{done, total}` while downloading,
`total` is `null` when unknown), `updateSpeed` (bytes per second, a moving average of the bytes
between two reads), `updateFlash` (`none`, `uptodate` or `failed`: what the pill shows for 3 s after
a manual check), `updateCountdown` (seconds left before an install, or `null`), `updateWhatsNew`
(the notes of the update just installed, or `null`) and `updateDialogOpen` (the dialog is opened and
closed through this one flag).

The state the server keeps and returns (exact shape, same for every route that returns state):

```json
{
  "supported": true,
  "installable": true,
  "state": "idle | checking | none | available | downloading | ready | deferred | installing | error",
  "current": "0.15.0",
  "latest": "0.16.0",
  "entries": [
    {
      "version": "0.16.0",
      "date": "2027-01-02",
      "groups": [{ "title": "Added", "items": ["Text of one bullet."] }]
    }
  ],
  "mode": "now | next | null",
  "progress": { "done": 3200000, "total": 7400000 },
  "whatsNew": { "from": "0.15.0", "entries": [] },
  "homebase": false
}
```

`mode` is `now` or `next` from `downloading` on (`ready` is always `now`, `deferred` always `next`),
else `null`. `progress` is an object only while `downloading` (`total` is `null` when the server did
not say how big the file is), else `null`. `whatsNew` is `null` until the app restarted after an
install it started; then it holds the version it came from and the entries from there to the
current version (the same bounds as `entries`), until `POST /api/update/seen`.

`homebase` is true only on a managed HomeBase run (see "HomeBase-managed updates" below).

`installable` is false when updates are unsupported and when the app was started by HomeBase
(`HOMEBASE` is exactly `1`) without being managed. Under plain HomeBase the app finds and shows an
update but never installs or restarts from inside: `UpdateService::download`, `defer` and `install` refuse (so those three POSTs
answer 409), the page hides "Update now" and "Update on next start" and shows "Quit HomeBase's copy
and open Project Illusion on its own to install this update." The environment is read once at the
top of `run()` in `lib.rs`. A managed run is the exception: there `installable` is true and the
install is HomeBase's to run.

### HomeBase-managed updates

A run is *managed* when `HOMEBASE=1`, `HOMEBASE_DESKTOP_UPDATE` is exactly `1`, `HOMEBASE_HUB_URL`
is exactly `http://127.0.0.1:<port>/hub/v1` (one optional trailing slash, port 1 to 65535, no
leading zero) and a valid `HOMEBASE_HUB_TOKEN` is present (`update::managed_port`, read once in
`lib.rs`). HomeBase sets the variable only for an opted-in desktop run. Without it everything is as
under plain HomeBase. `installable()` is `supported && (!homebase || managed)`.

- "Update now" works as outside HomeBase (download, countdown). "Update on next start" is hidden
  on a managed run, because the next start does not install there (`defer` still saves, as
  outside HomeBase). The deferred file is saved with its release signature (`pending.json` key `signature`).
- At the end of the countdown, or from `deferred` ("Restart and update now"), `install()` goes to
  `installing`, makes sure the update is on disk, reads the saved file back and verifies it, then
  asks HomeBase (`update/hub.rs`): `POST <hub>/self/update` with `{"version":"X.Y.Z"}`,
  `Authorization: Bearer <token>`, no `Origin` or `Sec-Fetch-Site`, `Host: 127.0.0.1:<port>`, a 5 s
  limit, only the status read. `202` leaves the state `installing` (HomeBase stops the app next).
  Only a `202` marks the run as asked: no second request is sent after it. Any other answer, a
  timeout or no connection ends `deferred` with mode `next`, the update stays saved and "Restart and
  update now" sends a new request (requests cannot overlap, as `install()` needs `ready` or
  `deferred` and sets `installing`). The token, address and body are never logged.
- HomeBase stops the app and runs the same program with exactly `--install-update`. `run()` handles
  that before any Tauri app, window, server, port or hub call (`install/mod.rs`). It needs
  `HOMEBASE=1` (else exit 1), checks for another open copy first, reads `pending.json` and
  `pending.bin` from `<app data>/update/` (`dirs::data_dir()` plus the bundle identifier, which is
  what Tauri's `app_data_dir` is), verifies the file with the saved signature and the built-in
  updater key, writes `whatsnew.json` and hands over. It writes only fixed lines (`install: started`,
  `verified`, `handed off`, `failed`, `nothing to install`, `another copy is open`).
  - Windows: writes `install.exe` (temp file, rename), reopens it read-only with only
    `FILE_SHARE_READ`, reads it back (bounded) and verifies those bytes again, then `CreateProcessW`
    with the absolute path as the application name, command line `"<path>" /P /UPDATE` (no `/R`, so
    the installer does not relaunch the app and shows no admin prompt), no inherited handles, the
    update folder as working directory and an environment of an allow-list of names (never any
    `HOMEBASE*`). Then it closes the handles and exits 0.
  - macOS: finds the `.app` from `current_exe` (must end `.app`), extracts the `.app.tar.gz` into a
    temp folder next to the bundle (rejecting absolute paths, `..`, another top folder, special
    entries, symlinks that are absolute or leave the bundle, more than 1 GiB or too many entries),
    renames the old bundle to a backup, the new one into place, then removes the backup; any failure
    restores the old bundle and exits 1 (a permission error included).
  - Linux and any build without an updater key: exit 1.
- Exit codes: `0` the install ran or was handed to the installer; `75` another copy is open (nothing
  touched); `76` nothing to install, or the saved update is missing, unreadable, not newer than this
  version or does not verify (the saved files are removed); `1` failed before anything installed
  (also: not run by HomeBase).
- Single instance: Windows opens (never creates) the named mutex `<identifier>-sim`; access denied
  counts as open. macOS and other Unix connect to `/tmp/<identifier with . and - as _>_si.sock` and
  close at once. Both match `tauri-plugin-single-instance` 2.5.5 without its `semver` feature
  (`platform_impl/windows.rs` lines 88 to 95, `platform_impl/macos.rs` `socket_path`).
- `pending.bin`, `pending.json` and `install.exe` stay after a hand-off. The result is decided at
  the next start by version: `UpdateService` removes a saved update that is not newer than the
  running version (and `install.exe`). A newer one is left alone on a managed run (the 03:00 check
  offers it again); `apply_pending` never runs under any HomeBase run.

`latest` is `null` unless the state is `available`, `downloading`, `ready`, `deferred` or
`installing`. `entries` is newest first, only entries with installed < version <= `latest`, at most
30 entries, 8 groups per entry, 40 items per group, items cleaned and cut to 600 UTF-16 code units,
group titles to 40 UTF-16 code units, and `date` is `YYYY-MM-DD` or `""`. With
`"supported": false` the state is `idle`, `latest` is `null` and `entries` is `[]`. The Node helper
answers `{"supported":false}` only, and the page treats both the same.

`latest.json` (what the app fetches, written by `scripts/release-manifest.mjs`): `version`, `notes`
(the raw markdown of the newest 30 CHANGELOG entries, so one request carries both the version and the
changelog), `pub_date`, and `platforms` with `darwin-aarch64` (the `.app.tar.gz`) and
`windows-x86_64` (the NSIS `-setup.exe`), each as `{ "signature": "<.sig text>", "url": "..." }`.

## Code map

- [update/mod.rs](../../src-tauri/src/update/mod.rs): `UpdateService` (the cached state, the shared
  check, download, defer and install, the next-start step, the state JSON) and the `UpdateBackend`
  trait that tests fake (`check`, `download(progress)`, `verify`, `install(bytes)`).
  [update/notes.rs](../../src-tauri/src/update/notes.rs): the pure `x.y.z` parser and compare and
  `parse_notes`. [update/store.rs](../../src-tauri/src/update/store.rs): the three small files in
  the app data folder. [update/tauri_backend.rs](../../src-tauri/src/update/tauri_backend.rs): the
  real backend on `tauri-plugin-updater`, the signature check (`verify_signature`, on
  `minisign-verify`), the config check and the placeholder key.
- [lib.rs](../../src-tauri/src/lib.rs) registers the plugin only when
  `plugins.updater` is complete, and runs `apply_pending` before the window exists.
  [guard.rs](../../src-tauri/src/guard.rs) and [server.rs](../../src-tauri/src/server.rs) carry the
  routes.
- [tauri.updater.conf.json](../../src-tauri/tauri.updater.conf.json): the build overlay
  (`bundle.createUpdaterArtifacts`, `plugins.updater`).
- [update-client.ts](../../apps/web/src/update/update-client.ts): the requests and the strict
  response check and the POST helpers. [update-controller.ts](../../apps/web/src/update/update-controller.ts):
  the schedule, the manual check, the polls, the speed and the countdown.
  [update-dialog.ts](../../apps/web/src/app/update-dialog.ts): the update modal and the what's-new
  modal. The pill and the switch are in [panel.ts](../../apps/web/src/app/panel.ts).
- [update/handler.ts](../../services/system-helper/src/update/handler.ts): the Node stub.
- [release-manifest.mjs](../../scripts/release-manifest.mjs) and the `release` job of
  [desktop.yml](../../.github/workflows/desktop.yml).

## Key flows

1. Routes (desktop server, each through the same ordered `check_request` as the media routes):
   `GET /api/update` returns the cached state and never fetches. `POST /api/update/check` runs or
   joins the check and returns the state. `POST /api/update/download`, `/defer` and `/install` start
   background work and answer 202 `{"ok":true}` only from the phase that allows it, otherwise 409
   `{"ok":false}`: download and defer from `available`, defer also from `ready`, install from `ready`
   or `deferred`. `POST /api/update/seen` clears `whatsNew` and answers 204. The page sends no body
   and no query; a POST carries `Origin`.
2. Check: concurrent requests share one fetch, which runs as its own task (a page that leaves does
   not strand the state). A check fetches from every state but `downloading`, `installing` and a
   `ready` update being saved; in those it answers from the state with no fetch. A fetch finished
   less than 60 s ago is answered from the cache (a manual check right after a failure may reuse it,
   which is fine). The fetch has a 20 s limit and one that ends after a download, save or install
   began leaves it alone. It is one request for `latest.json` through the plugin, which returns the
   version it found and its notes; the service keeps only a plain newer `x.y.z`. A failure of any
   kind (offline, a bad answer, a version that is not a plain newer `x.y.z`) is the quiet state
   `error`, except from `available`, where the offer stays as it is; the log says only that a check
   failed. A newer release can be published after one was found, so:
   - `available`, `ready` and `deferred` stay visible as they are while the fetch runs.
   - From `ready` or `deferred`, only a release strictly newer than `latest` counts: the state goes
     back to `available` with its version and notes, `mode` is `null` and the downloaded bytes are
     dropped. The same or an older version, no update or a failure changes nothing. A superseded
     `pending.bin` stays on disk: the next defer overwrites it, and the next start deletes a saved
     version that is not the one found.
   - The backend keeps what a fetch returned aside until the service adopts it (`accept`, under the
     state lock), so the release that is downloaded, verified and installed always matches the
     state.
3. Schedule (the page decides, so the setting is honoured). The automatic check is due at 03:00 in
   the computer's local time, whatever the time zone. The pure maths are in
   [check-schedule.ts](../../apps/web/src/update/check-schedule.ts) (`nextCheckAfter(t)`,
   `lastCheckSlotAtOrBefore(t)`, `isCheckDue(last, now)`; time is passed in, the local calendar comes
   from `Date`, so daylight saving and zone changes follow). Only the main window or wallpaper
   (`new UpdateController(store, true)`) schedules; the settings window's controller
   (`schedule: false`) reads `GET /api/update` once and runs manual checks only, so two windows never
   both run the automatic check. At start, with `updateCheck` on, the page sends
   `POST /api/update/check` if a check is due: none ever ran, or the last finished one was before the
   most recent 03:00 (the app was closed or asleep then), or the stored time is in the future (the
   clock moved back). A check that ran after the most recent 03:00 is not repeated. With the setting
   off the page reads `GET /api/update` once, only to learn whether updates exist here. While the
   page runs, one timer waits for the next 03:00; it is re-armed each time it fires and each time the
   tab shows again (after a sleep, or a clock or zone change). A check that is due while the tab is
   hidden runs when it shows; one never overlaps another; the automatic check does not run while the
   setting is off or while a download, an install or a countdown is under way (a `ready` or
   `deferred` update does not block it); turning the setting on checks at once if one is due. A check that got no answer or ended in `error` is not
   recorded, and the automatic one waits 30 minutes before its next try (it is retried at the next
   start or 03:00). The time of the last answered check (manual or automatic) is one number in
   `localStorage` under `project-illusion:update-checked-at`, written and validated only by
   `persistence/storage.ts` (`loadUpdateCheckedAt`, `saveUpdateCheckedAt`), once per check. It is
   kept there and not in the Rust service because the service keeps no time across runs and writing
   one would add a fifth file to the four the app may write. The Node helper never checks, so it
   never stores it. The pill's manual check (`checkNow`) ignores the setting. While any check request is in flight the page sets
   `updateState` to `checking` (only from `idle`, `none` or `error`, so an offered update never
   flickers). After a manual check only: `none` flashes "Up to date" and `error` flashes "Couldn't
   check" for 3 s (one timer, cleared on dispose). A `supported: false` answer stops the 03:00 timer,
   hides the pill and the switch, and nothing more is asked. A failed request sets `error` (when the
   state was quiet) and changes nothing else; the 03:00 timer still runs.
4. Auto-open: when a check (manual or automatic) finds `available` for a version that has not opened
   the dialog in this page session, the dialog opens by itself, once per version.
   Opening the dialog: when `updateDialogOpen` turns true on `available`, `ready` or `deferred`,
   with no countdown and no check running, the page sends one quiet `POST /api/update/check` (no
   `checking`, no flash, whatever `updateCheck` says, in both windows; not recorded as the last
   check time). The title and notes follow the answer. A dialog opened by a check or by the
   countdown sends nothing more. An answer that a click has overtaken is dropped.
5. The pill (`button.update-pill`, in the footer before the version, hidden when unsupported):
   - `idle`, `none` or `error` with no flash: refresh icon and "Check for updates", quiet look;
     a click runs the manual check.
   - `checking`: a spinning icon and "Checking…" (`aria-busy`). The spin stops under reduced motion.
   - flash: a green check and "Up to date", or a red alert icon and "Couldn't check", for 3 s.
   - `available`, or `ready` with no countdown: down-arrow icon, "Update ready", a lighter border and a
     soft pulsing ring (1.8 s, off under reduced motion). A click opens the dialog.
   - `downloading`: "Downloading N%" with a left-to-right fill driven by the custom property
     `--fill`. A click opens the dialog.
   - `deferred`: clock icon and "Updates on next start". A click opens the dialog.
   - countdown or `installing`: "Installing…".
   `aria-label` gives the full meaning (for example "Update ready: version 0.21.0"). The pill is
   rebuilt (icon, label) only when its kind, version or mode changes; a poll changes only the
   percent text and `--fill`.
6. The update dialog (`<dialog>`, `showModal()`, labelled by its heading, opened and closed through
   `updateDialogOpen`): title "Update to v{latest}", the notes of every entry between the installed
   version and `latest` (newest first) in the one scrolling part (the dialog keeps a maximum height
   of `min(640px, 100vh - 32px)` and its actions always stay in view). Views:
   - `available`, or `ready` without a countdown: "Later" (closes), "Update on next start" (defer,
     then close) and the primary "Update now" (from `available` it downloads; from `ready` it starts
     the countdown). Under HomeBase the two update buttons give way to the HomeBase note. On a managed run "Update on next start" is
     hidden and "Update now" stays.
   - `downloading` with mode `now`: "Hide" (closes; the download goes on) and a 300 px progress bar in
     place of the primary button (`role="progressbar"`, `aria-valuenow`, the fill width is the custom
     property `--p`): "Downloading N%" on the left, "3.1 / 7.4 MB · 1.2 MB/s" on the right, tabular
     numbers (the speed is in KB/s below 1 MB/s). With an unknown total the left text is
     "Downloading" and the right one the MB so far.
   - `downloading` with mode `next`: "Close" and the same bar, labelled "For next start N%".
   - `ready` with a countdown: one 300 px button "Installing and restarting in N…" that turns red
     and reads "Cancel update (N)" on hover and focus; a click cancels. Escape and the backdrop do
     nothing here.
   - `deferred`: "Downloaded. It installs the next time the app starts." (on a managed run:
     "Downloaded. Choose Restart and update now when you are ready."), "Close" and the primary
     "Restart and update now".
   - `installing`: a disabled "Installing…"; it cannot be closed.
   - Back from a failure (`downloading` to `available`, `installing` to `ready` or `deferred`): the
     status line "The update did not finish. Try again."
   Every view except the countdown and `installing` closes on Escape and on a click on the backdrop (a
   click whose target is the dialog itself; the padding is on an inner wrapper, so a click on it
   does not count). The pill reopens it in the matching view while downloading or deferred.
7. Download: "Update now" shows `downloading` at once, sends `POST /api/update/check` so that the
   newest release is the one downloaded (the app answers from its cache within 60 s; a failed check
   does not stop the download), then `POST /api/update/download`: `available` to `downloading` (mode
   `now`) to `ready`, the verified installer kept in memory. Until the start is answered, no check
   result or state read is applied over what the click shows. The page reads `GET /api/update` every
   1 s while `downloading` or `installing` (one timer, chained after each answer, never
   overlapping, paused while the tab is hidden and resumed when it shows). Speed is an exponential
   moving average (weight 0.4) of the bytes between two reads over the time between them. The
   download reports progress into two atomics (done, total) that the body reads, so a chunk takes no
   lock. A failure goes back to `available`.
8. After a download the person started (the page saw `downloading` then `ready`, mode `now`), the
   dialog always opens and a 5 s countdown starts (one 1 s timer); at 0 the page sends
   `POST /api/update/install`. Cancel stops the countdown and the update stays `ready` (the bytes
   stay in memory for the session); "Update now" starts it again. A return to `ready` after a failed
   install does not start a countdown.
9. Install: from `ready` (the bytes in memory) or `deferred` (read from disk and verified again
   against the found update's signature first). The state is `installing`. The backend writes the
   what's-new marker, then hands the verified bytes to the plugin, which installs and restarts the
   app (Windows: the installer closes the app and relaunches it, `passive` mode; macOS:
   `AppHandle::restart`). If it fails, the marker is removed and the state goes back to where it was
   (a saved file that is gone or does not verify is deleted and the update is offered again as
   `available`); the page shows "The update did not finish. Try again."
10. Defer ("Update on next start"): from `available` the page checks first, as for "Update now";
    `POST /api/update/defer` then downloads (mode `next`) and saves; from `ready` it saves what it holds. Saving writes `pending.bin` and
    `pending.json` (`{version, notes}`) to `<app data>/update/`, each to a temp file and renamed, and
    refuses an installer over 512 MiB. The phase becomes `deferred` and the installer leaves memory.
    A failed save goes back to `available` (from `available`) or stays `ready`.
11. Next start: in `lib.rs` setup, before the window exists and only when updates are installable,
    `apply_pending` looks at the saved files. If there are none, nothing happens. With a record it
    runs a check (15 s at most). Same version found and the saved bytes verify against the found
    update's signature with the configured public key (minisign): delete the saved files, write the
    what's-new marker, install and restart. No update found (up to date), a different version, a
    missing or unreadable file or a signature that fails: delete the saved files and start normally.
    Offline, the check ending in `error` (which includes a version that is not a plain newer
    `x.y.z`), or timing out: keep the files and start normally; the page then reads the state the
    check left. Nothing about notes, address or key is logged.
12. What's new: before any install the backend writes `<app data>/update/whatsnew.json`
    (`{from, to, notes}`, the raw notes cut to 256 KiB). At start, when updates are supported, the
    marker is read and deleted; if `to` equals this version, the notes are parsed into `whatsNew`, and
    any other marker is dropped without being used. The page, on the first snapshot that has `whatsNew`, opens a separate dialog (same look):
    a green check and "Updated to v{current}", the merged notes and one primary "Close". Close,
    Escape or a click on the backdrop closes it and the page sends `POST /api/update/seen`.
13. Restart: the app restarts through `AppHandle::restart`, which starts the new process just before
    the old one exits. At startup, `bind_with_retry` in `lib.rs` retries the port bind only on
    `AddrInUse`, every 100 ms for at most 3 s, then takes the normal "port in use" failure path. Other
    errors are not retried.

The tray's "Check for updates" (0.21.0, see [background-mode.md](background-mode.md)) starts the same single-flight check from Rust (`UpdateService::check`, which shares a fetch already running and answers from the cache under 60 s) and opens the settings window, whose About page has the update pill. It is not a new kind of call, and like the pill it runs whatever `updateCheck` says.

## Outside calls

The one exception to "no external calls", and only in the desktop app's Rust backend: the update
check (`https://github.com/ATP-MiNTo/Project-Illusion/releases/latest/download/latest.json`) and the
download of the installer it names (a `releases/download` address of the same repository). They
happen only when the page asks (a check, a download, or a deferred update's next-start look-up). A
check runs while `updateCheck` is on (the 03:00 one), or when the person clicks the footer pill,
opens the update dialog on a found or downloaded update, or chooses "Update now" or "Update on next
start". The
request carries no user data, only what any HTTP client sends: the plugin's User-Agent names the
plugin and its version, and the address has no placeholder, so the app's own version and system are
not in it. The page itself never reaches GitHub, and the Node helper makes no such call.

The one other call is the hub request of a managed run (see above): loopback only (`127.0.0.1`),
only under `HOMEBASE_DESKTOP_UPDATE=1`, never again once HomeBase has accepted, made by the Rust backend and never by the
page. Install mode makes no network call at all.

## Rules and invariants

- Updates use `tauri-plugin-updater` from Rust only. The page has no Tauri IPC: no capability file,
  `security.capabilities` stays `[]`.
- Only installers whose signature verifies against the public key in the app are installed. The
  endpoint must be `https`. The notes are never trusted: they are parsed into bounded, cleaned
  strings, shown with `textContent`, and never logged, nor is the address or the key.
- Single flight, a 60 s minimum gap, a 20 s limit, and one download or install at a time (the
  `downloading` and `installing` phases are the one-in-flight gates; a save of a ready update holds a
  flag against a second save or an install). Reading the state costs nothing.
- Files: only four, in `<app data>/update/` (`pending.bin`, `pending.json`, `whatsnew.json`, and
  on Windows in install mode `install.exe`, removed by the next start). Writes
  go to a temp file and are renamed; reads are bounded (the json files to the notes limit plus 4 KiB,
  the installer to 512 MiB). The saved installer is never trusted: its signature is verified again
  with the configured public key before any install, whether from the next-start step or the page.
  Their contents are never logged.
- Updates are supported only when `plugins.updater` is complete (an `https` endpoint and a public key
  that is not `REPLACE_WITH_UPDATER_PUBLIC_KEY`) and the app runs on Windows or macOS. Otherwise the
  plugin is not registered (it would refuse to start without its config) and the routes report
  `supported: false`. A plain `pnpm desktop:build` and `cargo test` are in this mode.
- HomeBase gate: with `HOMEBASE=1` and no managed flag no download, save or install starts and the
  next-start step does nothing, whatever the page sends. On a managed run the app never installs
  itself and never applies a saved update at start; it makes a loopback hub call (none again once accepted), only
  after a save and a verify, and never from the page.
- The page keeps one timer for the next 03:00 (main window only), at most one 1 s poll timer (only while downloading or installing, or
  for the five reads after a ready update is deferred, and the tab is visible), one 3 s flash timer
  and one 1 s countdown timer; no work in the frame loop, and no DOM rebuilt per poll.
- The plugin uses the operating system's TLS (`native-tls`: SChannel, Secure Transport, OpenSSL on
  Linux) and proxy settings, with no bundled TLS library. Its minimum Rust version is 1.90.
- Versions are compared as plain `x.y.z`; a pre-release or anything else is refused.

## Tests

`check-schedule.ts` is pure and has no tests yet (they are deferred by the owner). They should cover: `nextCheckAfter` just before, exactly at and just after 03:00; `lastCheckSlotAtOrBefore` the same three; the spring-forward and fall-back days of a zone with daylight saving (the slot stays 03:00 local, a day is 23 or 25 hours long); a zone where 03:00 is skipped; month, year and leap-day rollovers; `isCheckDue` with `null`, a last check exactly at 03:00 (not due), one millisecond before it (due), one after (not due), a last check in the future (the clock moved backwards, due) and a missed night (due at start).

`cargo test` in `src-tauri`, by module (the names are the test functions):

- `update/notes.rs`: `versions_are_plain_x_y_z`, `versions_compare_by_number_not_text`,
  `keeps_installed_exclusive_and_target_inclusive_newest_first`,
  `unordered_notes_are_sorted_newest_first`, `bad_input_is_skipped_not_trusted`,
  `the_output_is_bounded`, `a_huge_text_is_read_only_in_part`.
- `update/store.rs`: `pending_round_trip_and_clear`, `an_empty_installer_is_refused`,
  `bad_or_oversized_files_read_as_nothing`, `the_marker_is_read_once_and_only_for_its_version`,
  `the_marker_notes_are_bounded`.
- `update/tauri_backend.rs`: `a_complete_entry_with_a_real_key_is_enabled`,
  `missing_placeholder_or_incomplete_is_not`, `the_unsupported_backend_does_nothing`,
  `a_valid_signature_verifies`, `changed_bytes_are_rejected` (bad base64, bad UTF-8, wrong key and
  swapped arguments are in `bad_input_is_rejected_without_a_panic`),
  `the_shipped_overlay_carries_the_owners_key`.
- `update/mod.rs` (the service, with a fake backend): `starts_idle_and_reading_never_fetches`,
  `an_available_update_carries_the_filtered_entries`, `up_to_date_and_failure_states`,
  `a_second_check_within_a_minute_uses_the_cache`, `a_failed_fetch_is_cached_too`,
  `concurrent_checks_share_one_fetch`, `a_page_that_leaves_does_not_strand_the_check`,
  `a_fetch_that_hangs_ends_as_error_after_20_seconds`,
  `download_install_and_defer_need_the_right_phase`,
  `under_homebase_an_update_is_shown_but_never_downloaded_or_installed`,
  `outside_homebase_a_supported_copy_is_installable`,
  `a_download_reports_progress_and_ends_ready_with_mode_now`, `an_unknown_total_is_null`,
  `a_failed_download_returns_to_available`,
  `a_check_while_a_download_owns_the_state_fetches_nothing`,
  `a_fetch_that_ends_after_a_download_started_leaves_it_alone`,
  `a_newer_release_replaces_an_available_ready_or_deferred_one`,
  `the_same_version_none_or_a_failure_leaves_a_downloaded_update_alone`,
  `a_downloaded_update_stays_shown_while_it_is_looked_up_again`,
  `a_failed_second_look_keeps_the_offer`, `a_fetch_that_ends_during_an_install_is_not_accepted`,
  `install_from_ready_runs_once_and_a_failure_returns_to_ready`,
  `defer_from_available_downloads_then_saves_for_the_next_start`,
  `defer_from_ready_saves_what_it_holds`,
  `defer_needs_a_folder_and_a_save_that_fails_returns_to_available`,
  `install_from_deferred_reads_and_verifies_the_saved_file`,
  `a_saved_file_that_does_not_verify_is_deleted_and_the_update_offered_again`,
  `the_marker_becomes_whats_new_after_the_restart_and_seen_clears_it`,
  `a_marker_for_another_version_or_a_bad_one_is_dropped`,
  `unsupported_reports_so_and_does_nothing`, and the start-up step:
  `at_start_a_saved_update_of_the_found_version_is_installed`,
  `at_start_the_marker_is_there_while_the_install_runs`,
  `at_start_another_version_deletes_the_saved_files`,
  `at_start_up_to_date_deletes_the_saved_files`,
  `at_start_a_bad_signature_or_unreadable_file_deletes_the_saved_files`,
  `at_start_offline_keeps_the_saved_files_and_starts_idle_or_errored`,
  `at_start_a_check_that_hangs_gives_up_after_15_seconds_and_keeps_the_files`,
  `at_start_nothing_saved_means_no_look_up_and_homebase_never_installs`.
- `update/hub.rs`: `the_hub_url_is_exactly_loopback_hub_v1`, `managed_needs_every_piece` and the
  client tests against a local listener (request shape, 202, other statuses, timeout).
- `update/store.rs` (added): `the_signature_is_saved_with_the_update_and_read_back`.
- `update/mod.rs` (managed): `managed_is_installable_and_says_so_while_plain_homebase_is_not`,
  `managed_update_now_saves_verifies_and_asks_homebase_once`,
  `managed_update_now_from_deferred_asks_homebase_with_the_saved_file`,
  `a_refusal_ends_deferred_and_a_retry_sends_a_new_request`,
  `after_an_accepted_request_no_second_request_is_sent`,
  `a_file_that_does_not_verify_is_never_offered_to_homebase`,
  `a_ready_update_that_cannot_be_saved_goes_back_to_ready_without_a_request`,
  `a_managed_run_never_applies_a_saved_update_itself`,
  `plain_homebase_still_refuses_install_with_a_saved_update`,
  `a_saved_update_that_is_not_newer_than_the_running_version_is_removed_at_start`,
  `the_start_cleanup_leaves_unreadable_records_and_unsupported_builds_alone`,
  `the_whats_new_marker_still_shows_after_the_install_and_the_files_are_cleared`.
- `install/mod.rs`: `the_flag_is_found_after_the_program_name_only`,
  `the_update_folder_follows_the_tauri_app_data_dir`,
  `a_verified_newer_update_is_handed_off_and_the_files_are_kept`,
  `a_failed_hand_off_is_exit_1_and_removes_only_the_marker`, `nothing_saved_is_76`,
  `a_version_that_is_not_newer_is_76_and_clears_the_files`,
  `a_missing_or_unreadable_file_is_76_and_clears_the_files`,
  `a_signature_that_does_not_verify_is_76_and_nothing_is_handed_off`,
  `not_run_by_homebase_or_without_a_key_fails_with_1_before_touching_anything`.
  `install/instance.rs`: `the_names_match_the_plugin`,
  `a_listening_socket_is_a_running_copy_and_a_leftover_file_is_not`. `install/windows_handoff.rs`:
  the command line and the environment allow-list tests. `install/bundle.rs`: the bundle path, the
  tar validation, extraction, swap and restore tests.
- `lib.rs`: `managed_needs_homebase_the_flag_a_valid_url_and_a_token`, `homebase_is_on_only_for_exactly_one`, `bind_retries_address_in_use_then_succeeds`,
  `bind_gives_up_after_the_limit`, `bind_does_not_retry_other_errors`.
- `guard.rs`: `update_paths_are_exact`, `update_routes_have_their_own_methods`,
  `update_posts_need_the_page_headers`, `update_routes_take_no_query_and_no_body`,
  `the_new_paths_are_exact`, `the_new_routes_are_posts_with_their_own_methods`,
  `the_new_routes_use_every_page_check_in_order`, and the general page checks `path_comes_first`,
  `host_comes_before_method`, `origin_rules`, `fetch_site_rules`, `body_is_refused_last`.
- `server.rs` (the routes, with a fake updater): `update_state_is_cached_and_reading_never_fetches`,
  `update_download_then_install_follow_the_phases`,
  `update_defer_saves_for_the_next_start_and_seen_answers_204`,
  `under_homebase_download_defer_and_install_answer_409`,
  `update_progress_is_in_the_body_while_downloading`, `update_routes_use_the_page_guards`,
  `without_an_updater_config_the_routes_say_unsupported`.

Playwright ([update-dialog.spec.ts](../../e2e/update-dialog.spec.ts), with a mocked updater): the
countdown button is red and reads "Cancel update" on hover, and a click cancels without an install
request; opening the dialog from the pill shows a release published since (an auto-opened dialog
asks nothing more); "Update now" checks again before it asks for the download.

The rest of the page, the Node stub and `release-manifest.mjs` have no automated tests yet
(TypeScript tests are deferred); `release-manifest.mjs` exports its functions so they can be tested.

## Known gaps and decisions

- Owner setup, once: run `pnpm tauri signer generate -w ~/.tauri/illusion.key`, paste the public key
  over `REPLACE_WITH_UPDATER_PUBLIC_KEY` in `src-tauri/tauri.updater.conf.json` and commit it, add
  the repository secrets `TAURI_SIGNING_PRIVATE_KEY` (the private key's text) and
  `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (empty if it has none), then push a tag `vX.Y.Z` equal to
  `VERSION`. The Desktop workflow fails at once, with a message, on a tag build whose key is still the
  placeholder or whose secret is missing. Keep the private key safe: a lost key means the installed
  apps can never update again. A manual (`workflow_dispatch`) run stays unsigned and makes no release.
- Windows install mode (`CreateProcessW`, the share-locked handle, the mutex) and the macOS bundle
  swap on a real Mac are type-checked and unit-tested for their pure parts only; they are unverified
  on real machines. The macOS single-instance check can poke a running copy with an empty
  connection, which that copy ignores.
- The first release that contains this feature cannot be reached by an update: an installed older
  app has no updater, so it is installed by hand once.
- macOS: the app is signed ad hoc, so the signature changes with every build. macOS ties its
  permission grants (Automation, System Audio Recording) to the signature, so they may need to be
  granted again after an update (see [desktop-app.md](desktop-app.md)). Developer ID signing would
  fix it. The update archive itself is verified by the updater key, not by Apple.
- A ready update lives in memory only: closing the app loses it unless "Update on next start" saved
  it. A saved update is looked for again at the next start, so it is not installed if the release
  was withdrawn or replaced by a newer one (the files are deleted and the page offers the new one).
- A saved update of one version installs only while GitHub still names that version as the latest.
- Only `darwin-aarch64` and `windows-x86_64` are in `latest.json`; an Intel Mac or Linux gets the
  quiet `error` state. A Windows install from the `.msi` is offered the NSIS installer.
- The tag's CHANGELOG entry is the release text. `notes` carries the newest 30 entries; an app more
  than 30 releases behind sees the newest 30 of its gap.
- Decision: the page, not the backend, schedules the checks, so the setting is honoured with no
  setting stored on the Rust side.
- Decision: an install failure returns to the phase it started from (`ready` or `deferred`; a saved
  file that does not verify goes to `available`). The page tells it from success because a success
  restarts the app. A return to `ready` never restarts the countdown.
- Decision: the "Check for updates" setting now controls only the automatic check, so a person who
  turned it off can still check by hand from the pill.
