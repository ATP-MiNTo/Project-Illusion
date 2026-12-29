# Presets

Status: Built. PRD: [5.7](../PRD.md#57-behaviour). Spec: [5](../TECH_SPEC.md#5-settings). Related: [settings.md](settings.md), [welcome.md](welcome.md), [background-mode.md](background-mode.md), [desktop-app.md](desktop-app.md), [colour.md](colour.md), [pickers.md](pickers.md).

## Purpose

A preset is a saved look: the two shapes, the two colours, the motion, the colour animation, the
reactions and sound effects, the shape effects and the size, kept under a name. The person saves the
current look, applies a saved one with a click, on the Presets page and on Home.
A preset can also keep every setting. In the UI the word is
"Presets"; in the code a saved look is a `Look` (the word "preset" already means a colour preset such
as `objectPreset`).

## Data model

- The look fields (`LOOK_KEYS`, 39 of the settings): `object`, `background`, `objectPreset`,
  `objectHue`, `objectStrength`, `backgroundPreset`, `backgroundHue`, `backgroundStrength`,
  `objectSpeed`, `backgroundSpeed`, `spin`, `cubeSpin`, `wheelSpin`, `floating`, `whiteDwarf`, `enchant`, `finish`, `dustDetail`, `reflection`, `aura`, `gravity`,
  `breatheObject`, `breatheBackground`, `rainbowObject`, `rainbowBackground`, `objectColourSpeed`,
  `backgroundColourSpeed`, `backgroundDirection`, `cursorReactions`, `keyboardReactions`,
  `soundLevel`, `soundPace`, `soundFrequency`, `soundPulseObject`, `soundHueObject`,
  `soundPulseBackground`, `soundHueBackground`, `hidden` and `size`. Everything else is global and a preset never changes it:
  quality, the sound sensitivities, notices and their reactions, the update
  check, screen awake, the Background mode rules, auto hide and the music bubble, unless the preset was saved with every setting.
- Every setting: a `LookEntry` may also hold `every`: `{ settings, app? }`. `settings` are the 16
  global settings (`EVERY_KEYS`); `app` is `saverOn`, `saverAfter`, `saverLook` and `seeThrough`, only
  when saved in the desktop app. App mode, the shortcut, Start on sign in and the screens are never
  saved. A stored `every` is read leniently and an imported one strictly; the storage version stays 1.
- `LookEntry`: `id` (`^[a-z0-9-]{1,40}$`, made from the name and kept for the life of the look),
  `name` (cleaned, 1 to 40 characters) and `look`. At most 24 entries.
- Stored as the one `localStorage` key `project-illusion:looks`:
  `{"version":1,"looks":[{"id","name","look":{...}}]}`. Read and validated on every read: a bad entry
  is dropped, a bad field of a look falls back to its default alone, a duplicate id and entries past
  24 are dropped. Nothing stored (or text that is not ours) reads as the four starters. An empty list
  that was stored stays empty.
- The starters: Graphite (cube and tunnel), Night calm (triangle and waves), Focus (Möbius and
  moiré) and Sunday (square and café), the default look with one colour preset for both layers. They
  are constants in the package (`STARTER_LOOKS`), shared with the welcome. They are shown until the
  person's own first save, and are never written by seeding, so they cannot hide a first run.
- The current look (`lookOf(settings)`) is not stored; the active preset is the first entry whose
  fields all equal it (`activeLookId`; with `every`, the global settings too), or none.
- Runtime only: the Presets page's rename field and open menu.

## Code map

- [looks.ts](../../packages/schema/src/looks.ts): `LOOK_KEYS`, `Look`, `lookOf`, `lookEquals`,
  `lookKey`, `activeLookId`, `makeLookId`, `uniqueLookName`, `parseLooksStored`, `parseLooksStrict`,
  `serialiseLooks`, `STARTER_LOOKS`, `starterLooks`.
- [import.ts](../../packages/schema/src/import.ts): export version 2 with the looks, 3 when one has `every`.
- [preset-dialog.ts](../../apps/web/src/app/preset-dialog.ts) and
  [preset-summary.ts](../../apps/web/src/app/preset-summary.ts): the save dialog and what it lists.
- [storage.ts](../../apps/web/src/persistence/storage.ts): `loadLooks`, `saveLooks`, `watchLooks`,
  `removeLooks`.
- [presets-view.ts](../../apps/web/src/app/presets-view.ts): the Presets page.
- [thumbnails.ts](../../apps/web/src/viewport/thumbnails.ts) (`requestLook`, `forgetLook`) and
  [settings-thumbs.ts](../../apps/web/src/app/settings-thumbs.ts) (`LookThumbSource`): the tiles.
- [shell.ts](../../apps/web/src/app/shell.ts): the page in the menu, first in the side list.
- [settings-data.ts](../../apps/web/src/app/settings-data.ts) and
  [confirm-dialog.ts](../../apps/web/src/app/confirm-dialog.ts): export, import, reset and the tick box.

## Key flows

1. Home shows the presets (the starters while nothing is stored) as cards, with apply, live hover and delete (see [app-shell.md](app-shell.md)). "Random" is not saved as a preset.
   The Presets page shows "n of 24 presets", "Save as new preset" (off at 24) and the grid. A card is a tile, the name ("Every setting" under it where it has `every`), a "…" menu and a delete button. The active card has a check and `aria-current`; it follows the settings live. "Save as new preset" opens a dialog: a name, "What to save" (Picture only or Every setting) and a summary of exactly what will be saved. Enter saves; Escape, Cancel and a click outside close it; the focus stays inside and returns. It only adds a preset.
2. Click a card, or "Apply" in its menu: the fields are committed in one `commit` (one save, one
   `storage` event). A preset of the picture leaves the global settings alone. One with `every.app`, used in the
   desktop app, also sends one `POST /api/app/apply/...`; a screensaver preset that no longer exists
   becomes "same". The app takes one a second, so only one is in flight and only the newest wanted
   values are kept: a 429 sends them again after 1.1 s (three tries at most). A picture-only preset
   does not cancel them. If they are not taken, the Presets page says "The screensaver and window
   opacity of this preset couldn't be changed.".
3. Save: the name is cleaned and cut to 40 characters; a name another preset has (case ignored) gets
   " (2)", " (3)" and so on. The id is the name as lowercase letters, digits and hyphens, made unique.
   The entry holds the current look, and with "Every setting" the global settings too. The list is written; only then does the page show it.
4. The "…" menu: Apply, Rename (the name becomes a field; Enter saves, Escape or leaving cancels),
   Update from current look (disabled while it already equals it, except for a preset that holds the app's values, which may differ there alone), Duplicate (disabled at 24; the
   copy follows the original; both keep the kind) and Delete (asks first; the current look stays; the saved list is read again just before the delete is written, so a preset saved in the other window is kept). The menu closes on
   Escape, an outside click or a choice; arrows move through it.
5. Tiles: a `look` tile is drawn through the lazy renderer (inside the scene, the scene's own), one tile per frame
   from the queue, with the look's background and object on one scene in the look's own colours (the
   shared theme is set for the draw and put back at once). It reuses the two shape tiles' instances,
   so no new shader program is built. A tile is keyed by the look's id and its fields (`lookKey`), so
   an edit redraws and an unchanged tile stays. The renderer is given back when the window is hidden.
6. Reset (General) has an unticked "Also delete my presets" box; ticked, it removes the key and
   the starters come back. Delete data removes the key with every other.
7. Export writes version 2 with the looks, or 3; import accepts version 1 (settings only, presets kept),
   and versions 2 and 3 (settings and presets replaced after the confirmation "Replace your settings and
   presets with this file?"). See [settings.md](settings.md).

## Outside calls

None.

## Rules and invariants

- Owner decision: there is no tray submenu for presets and no page-to-app message that carries them,
  so the rule that page requests carry no body stays as it was.
- Only `persistence/` touches `localStorage`. The looks are written only by a person's action
  (save, rename, update, duplicate, delete, import), never in the frame loop and never by seeding.
- No `innerHTML`; every name goes in through `textContent`.
- Applying is one commit; a preset of the picture never changes a global setting.

## Tests

[looks.test.ts](../../packages/schema/src/looks.test.ts) (the look fields, equality, the active id,
ids and names, the starters, the stored check including a stored empty list staying empty, the strict check) and
[import.test.ts](../../packages/schema/src/import.test.ts) (versions 1 and 2, bad lists, and 24 looks
with 40 character names fitting 128 KiB). Playwright: [looks.spec.ts](../../e2e/looks.spec.ts) and
[settings-overlay.spec.ts](../../e2e/settings-overlay.spec.ts).

## Known gaps and decisions

- Home applies and deletes; saving, renaming, updating and duplicating are on the Presets page.
- A tile of a look with a finish shows the plain shape.
- A preset saved with "Picture only" does not change quality or any other global setting, by design.
- Decision (owner): no tray Presets submenu. It would need the page to send the names to the app,
  a new page-to-app message with a body, which the security rules do not allow.
