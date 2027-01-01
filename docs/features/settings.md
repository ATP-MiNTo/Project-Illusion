# Settings

Status: Built. PRD: [5.7](../PRD.md#57-behaviour). Spec: [5](../TECH_SPEC.md#5-settings). Related: [app-shell.md](app-shell.md), [updates.md](updates.md).

## Purpose

Remember the owner's choices.

## Data model

The table in TECH_SPEC section 5, including `showBubble`, `bubbleAutoHide` and `bubblePosition`
(0.6.0), `notifications` and `notificationReactions` (0.8.0, both default true) and `soundSensitivity` (0.9.0, a number from 0.25 to 2, default 1), `soundSensitivityObject` and `soundSensitivityBackground` (0.10.0, the same range, default 1; a save without them loads as 1), `soundPace` (1.5.0, boolean, default false: [Match pace](match-pace.md); a save without it loads as false). `backgroundDirection` keeps its two values; for the Zollner lines (0.10.0) `reverse` means Falling, lines that slant the other way, instead of a reversed clock. `updateCheck` (0.15.0, boolean, default true: the desktop app checks for a newer release at 03:00 local time, or at start when that was missed; 0.22.0) (0.19.0: it now only controls the automatic daily check; the footer pill can always check by hand), `bgPauseFullscreen`, `bgPauseBattery` and `bgSlowCovered` (0.21.0, booleans, default true: background mode pauses for a full-screen app, pauses on battery and slows down when windows cover the desktop; a save without them loads as true), `screenAwake` (0.19.0, boolean, default true: keep the screen awake while the page shows; a save without it loads as true) `enchant` (1.2.0, boolean, default false), `finish` (1.2.0, `none`, `liquid` or `stardust`, default `none`), `dustDetail` (1.2.0, 0 to 100 in steps of 5, default 50), `reflection` (1.4.0, 0 to 100 in steps of 5, default 50; a save without it loads as 50), `richFps` (1.2.0, 30 or 60, default 30) and no longer `updateSkipped` (0.19.0: the setting and "Skip this version" were removed, and an old saved value is dropped when the settings are read). The player state (`media*`), the screen-awake status (`wake`, `wakeNote`), the fullscreen status
(`fullscreen`, `fullscreenNote`), the app mode state (`appAvailable`, `appMode`, `appFullscreenApp`, `appLocked`, `appCovered`, `appPaused`, `wallPaused`; see [background-mode.md](background-mode.md)) and the update state (`updateSupported`, `updateInstallable`,
`updateState`, `updateLatest`, `updateEntries`, `updateMessage`, `updateMode`, `updateProgress`,
`updateSpeed`, `updateFlash`, `updateCountdown`, `updateWhatsNew`, `updateDialogOpen`) are runtime
state and are never saved. Stored as one entry, `project-illusion:settings`, holding
`{ "version": 1, "settings": { ... } }`.

## Code map

- [settings.ts](../../packages/schema/src/settings.ts) and [storage.ts](../../packages/schema/src/storage.ts):
  types, zod validation, parse and serialise, pure.
- [store.ts](../../apps/web/src/store/store.ts) and [state.ts](../../apps/web/src/store/state.ts): the
  store with subscribe and selectors, and the runtime state.
- [storage.ts](../../apps/web/src/persistence/storage.ts): the only code that touches `localStorage`: `loadSettings`, `saveSettings(patch)` and `watchSettings`, and the time of the last update check (`loadUpdateCheckedAt`, `saveUpdateCheckedAt`: one number under its own key, not a setting).
- [import.ts](../../packages/schema/src/import.ts): `parseSettingsImport`, `buildSettingsExport`.
- [saver-view.ts](../../apps/web/src/app/saver-view.ts): the Screensaver page (hidden when `saverAvailable` is false; see [screensaver.md](screensaver.md)).
- [settings-data.ts](../../apps/web/src/app/settings-data.ts): the Settings group, the Startup group
  and the Delete data group; [confirm-dialog.ts](../../apps/web/src/app/confirm-dialog.ts): the small
  confirmation dialog they share. `persistence/storage.ts` also has `replaceSettings`,
  `resetSettings`, `clearAllStoredData` and the welcome marker (see [welcome.md](welcome.md)).
- [commit.ts](../../apps/web/src/app/commit.ts): `commit` (set and save the changed keys) and `preview` (set only).

## Key flows

Load at start and validate on every read. A save (0.21.0) writes only the changed keys: it reads and validates the stored value, merges the patch into it and writes the result, so the app's windows (the main window and the settings window share one stored value) never write back what another one changed. A `storage` listener in `persistence/` re-parses the stored value when another window saved and the page applies it to its store without saving it again (no loop, never in the frame loop). Sliders save on release (the `change` event at drag end),
not on every `input` event. Buttons and other controls save on click. A drag still updates the
picture live without writing storage. With reduce motion on, the session starts with all four layer
holds set (the motion and the colour of each layer) without changing the saved `objectSpeed`,
`backgroundSpeed`, `objectColourSpeed` and `backgroundColourSpeed`: the holds are runtime state and
the loop uses the effective speed.

### Pages

The settings window, the overlay and Customise show one shell with the same pages; see
[settings-overlay.md](settings-overlay.md). Every control of the menu is on a page. A stored
`interval` from before 1.3.0 is ignored (the page reads the system every 15 s).

### Window opacity

General has "Settings window opacity" in background mode only: 25 to 100% in steps of 5 (100 is
solid), with the percent, a yellow tick at 85% and, only below 85%, "Below 85%, text may be harder to
read." (`role="status"`). The value lives in `app.json` as `seeThrough` (100 minus the opacity), not
in `localStorage`. See [background-mode.md](background-mode.md).

### Import, export and reset (0.23.0)

General has a "Settings file" row (Import…, Export, Reset):

- Export builds `{"app":"illusion","version":2 or 3,"exported":"<ISO date>","settings":{...},"looks":[...]}` in the page
  (`buildSettingsExport` in [import.ts](../../packages/schema/src/import.ts)) from the stored
  settings and saves it with a `blob:` link named `illusion-settings.json`. The desktop app puts it in
  Downloads (see [desktop-app.md](desktop-app.md)); the page says "Saved to your Downloads folder."
- Import opens a file picker (`.json`), refuses a file over 128 KiB before reading it, reads it with
  `File.text()` and checks it with the strict `parseSettingsImport`: the text must be a JSON object
  with `"app":"illusion"`, `version` 1, 2 or 3 (a bigger number is "from a newer version"; 3 is written only when a preset saves
  every setting, else 2; a version 1 file imports as settings only; an `interval` key is dropped), only the keys `app`,
  `version`, `exported` (a short string), `settings` and, from version 2, `looks`, and a
  `settings` object whose keys are all known and whose values all pass their schema exactly. A
  missing key takes its default (files from older releases). Nothing is kept from a file that fails
  anywhere; unlike the stored value's check, which keeps every good field. `looks` is checked as
  strictly (at most 24 entries of exactly `id`, `name` and `look`, ids valid and unique, names clean,
  every look field valid, `every` only in version 3, unknown keys refused). A version 2 file with looks replaces the settings
  and the saved presets after the confirmation "Replace your settings and presets with this file?"; a
  version 1 file (or a version 2 file without `looks`) replaces the settings only and keeps the
  presets ("Replace your settings with this file?"). The whole value is written with
  `replaceSettings` (not merged) and the other window follows through the `storage` event. The file
  with 24 presets of every setting and 40 character names stays under the 128 KiB cap (tested). See
  [presets.md](presets.md).
- Reset asks "Reset all settings?" (Cancel, Export first, Reset) with an unticked box "Also delete my
  presets", and writes the defaults with `resetSettings`; ticked, it also removes the saved presets
  (the starters come back). The update check time and the welcome marker are not touched.
- The footer sits under the side list (see [settings-overlay.md](settings-overlay.md)); the window title is "Project Illusion settings".
- General ends with "Project Illusion" and the link `github.com/ATP-MiNTo/Project-Illusion` (a constant, `PROJECT_URL` in `shell.ts`), then Delete data. In the browser build the link is an ordinary one with `target="_blank" rel="noopener noreferrer"`; where `GET /api/app` says `desktop`, `target` and `rel` are removed and the app's navigation guard opens it in the system browser (see [desktop-app.md](desktop-app.md)).
- Delete data removes every `project-illusion:` key (`clearAllStoredData`) and the imported model
  (`removeModel`, awaited; see [your-object.md](your-object.md)) and then asks
  Its confirmation (0.28.0) is titled "Delete all your Project Illusion data?" and lists three bullet points (settings removed, the app quits, the next start is like a new install); `askConfirm` takes an optional `list`.
  the app to remove its own files and quit. It is one row: "Your data" and "Delete data…", the status under it.
- CPU and Memory on the Performance page (0.28.0): this window has no quality controller, so it runs
  its own `SystemPoller` (the same class, every 15 s) only while the Performance page is
  shown and the window is visible. It writes only `cpu` and `memory` in the store, never the quality
  decision, and stops when another page is shown or the window is hidden (`syncFigures` in
  `settings-view.ts`). No other page polls.

## Outside calls

None.

## Rules and invariants

Storage errors never stop the app. A bad field falls back alone; a saved `object` of `trident` (removed in 0.5.0) becomes `triangle`, an
non-boolean `whiteDwarf`, `gravity`, `breatheObject`, `breatheBackground`, `soundLevel`, `soundPace`, `soundFrequency`,
`soundPulseObject`, `soundHueObject`, `soundPulseBackground`, `soundHueBackground`, `cubeSpin`, `wheelSpin`,
`rainbowObject` or `rainbowBackground` becomes false, a non-boolean `notifications` or `notificationReactions` becomes true, a non-boolean `floating` or `wheelSpin` becomes true, a
`objectColourSpeed` or `backgroundColourSpeed` that is not one of `SPEEDS` becomes 1 (a valid legacy `colourSpeed` from before the split is used for both instead, and is not written again), an invalid `spin` becomes `cw`, an invalid
`backgroundDirection` becomes `forward`, and a non-boolean `cursorReactions` or `keyboardReactions`
becomes true. A non-boolean `aura` becomes true, also in a save without it. An invalid `enchant`, `finish`, `dustDetail`, `reflection` or `richFps` becomes its default. A non-boolean `updateCheck`, `screenAwake`, `bgPauseFullscreen`, `bgPauseBattery` or `bgSlowCovered` becomes true. A stored `updateSkipped` is ignored (unknown keys are dropped). A `soundSensitivity`, `soundSensitivityObject` or `soundSensitivityBackground` that is not a number from 0.25 to 2 becomes 1. A saved speed of 0 is valid; a speed that is not one of `SPEEDS` (0, 0.25 to 2 in
steps of 0.25, 4, 8) falls back to 1. The storage version stays 1, so an entry saved before 0.4.0
loads with the new fields at their defaults, and so does an entry saved before 0.5.0. Each layer
colour (`objectPreset`, `objectHue`, `objectStrength` and the three `background` ones) is checked
on its own. An entry from before 0.5.0 holds one `preset`, `hue` and `strength`: each, when valid,
is the fallback of both layers (so the old colour keeps showing on both), and they are never
written again. The old `starLook` and `colourMode` are ignored. The Low quality hold changes only the effective speed,
never the saved one. The panel view and page are runtime state and are never saved. A missing hue or
strength falls back to the old single value, then to the layer's saved preset's values. Saving another setting never writes the
reduced-motion stop over a saved speed. No writes in the frame loop. Subscribers fire only when the
slice they select changed. An ESLint rule bans `localStorage` outside `persistence/`.

## Tests

Present: Vitest in `packages/schema/src/*.test.ts` (`pnpm test`) covers the defaults, field by field
fallback, the speed set, the legacy colour and `colourSpeed` saves, the background mode switches,
the storage envelope and version, the notice guards and `cleanText`. Planned beyond that: unit for defaults, bad values (including speeds, `spin`, `backgroundDirection`, the reaction switches, a saved `trident`, `whiteDwarf`, `gravity`, the breathe and rainbow switches, `soundLevel`, `soundFrequency`, the four per-layer sound switches, `notifications`, `notificationReactions`, a save with one colour becoming two, `cubeSpin`, `wheelSpin`, `floating`, `objectColourSpeed`, `backgroundColourSpeed`, the legacy `colourSpeed`, `updateCheck` and `screenAwake`, a non-boolean
becoming true), the speed
set (4 and 8 valid, 3 invalid), speed 0 kept, an entry from 0.3.0 loading with new defaults, the Low
hold leaving the saved speed alone, reduced motion
not overwriting speeds, throwing storage. Tests are not written yet (deferred by the owner).

## Known gaps and decisions

- Tests: [import.test.ts](../../packages/schema/src/import.test.ts) covers the strict import check.
- An exported file from a newer release is refused, not partly read. Presets joined the file in
  0.24.0 as export version 2 (the stored settings keep version 1; the looks have their own key and
  version, see [presets.md](presets.md)).

The imported model is not a setting: it is one IndexedDB record that a reset and an import leave
alone ([your-object.md](your-object.md)).

Settings belong to one address, so keep the port stable. The size slider accepts any value from 0.5
to 1.5 on read, not only steps of 0.05.
