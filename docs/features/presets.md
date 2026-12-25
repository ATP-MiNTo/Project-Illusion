# Presets

Status: Built. PRD: [5.7](../PRD.md#57-behaviour). Spec: [5](../TECH_SPEC.md#5-settings). Related: [settings.md](settings.md), [welcome.md](welcome.md), [background-mode.md](background-mode.md), [desktop-app.md](desktop-app.md), [colour.md](colour.md), [pickers.md](pickers.md).

## Purpose

A preset is a saved look: the two shapes, the two colours, the motion, the colour animation, the
reactions and sound effects, the shape effects and the size, kept under a name. The person saves the
current look, applies a saved one with a click, in the settings window and in the menu. In the UI the word is
"Presets"; in the code a saved look is a `Look` (the word "preset" already means a colour preset such
as `objectPreset`).

## Data model

- The look fields (`LOOK_KEYS`, 36 of the settings): `object`, `background`, `objectPreset`,
  `objectHue`, `objectStrength`, `backgroundPreset`, `backgroundHue`, `backgroundStrength`,
  `objectSpeed`, `backgroundSpeed`, `spin`, `cubeSpin`, `wheelSpin`, `floating`, `whiteDwarf`, `enchant`, `finish`, `dustDetail`, `gravity`,
  `breatheObject`, `breatheBackground`, `rainbowObject`, `rainbowBackground`, `objectColourSpeed`,
  `backgroundColourSpeed`, `backgroundDirection`, `cursorReactions`, `keyboardReactions`,
  `soundLevel`, `soundFrequency`, `soundPulseObject`, `soundHueObject`, `soundPulseBackground`,
  `soundHueBackground`, `hidden` and `size`. Everything else is global and a preset never changes it:
  quality, the update interval, the sound sensitivities, notices and their reactions, the update
  check, screen awake, the Background mode rules, auto hide and the music bubble.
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
  fields all equal it (`activeLookId`), or none.
- Runtime only: the Presets page's rename field and open menu.

## Code map

- [looks.ts](../../packages/schema/src/looks.ts): `LOOK_KEYS`, `Look`, `lookOf`, `lookEquals`,
  `lookKey`, `activeLookId`, `makeLookId`, `uniqueLookName`, `parseLooksStored`, `parseLooksStrict`,
  `serialiseLooks`, `STARTER_LOOKS`, `starterLooks`.
- [import.ts](../../packages/schema/src/import.ts): export version 2 with the looks.
- [storage.ts](../../apps/web/src/persistence/storage.ts): `loadLooks`, `saveLooks`, `watchLooks`,
  `removeLooks`.
- [presets-view.ts](../../apps/web/src/app/presets-view.ts): the Presets page.
- [thumbnails.ts](../../apps/web/src/viewport/thumbnails.ts) (`requestLook`, `forgetLook`) and
  [settings-thumbs.ts](../../apps/web/src/app/settings-thumbs.ts) (`LookThumbSource`): the tiles.
- [settings-view.ts](../../apps/web/src/app/settings-view.ts): the page in the sidebar, after Look.
- [settings-data.ts](../../apps/web/src/app/settings-data.ts) and
  [confirm-dialog.ts](../../apps/web/src/app/confirm-dialog.ts): export, import, reset and the tick box.

## Key flows

1. Home (0.27.0): the window-mode menu's Home view shows the same presets (the starters while nothing is stored) as a grid of cards, read once per menu open and after a delete. A card applies the look as one commit and the active card has `aria-pressed`. Pointing at a card (mouse or pen) or focusing it with the keyboard plays the preset live in its picture (0.28.0; `Thumbnails.startLookPreview`, not under reduced motion). Each card has a small delete button (`aria-label` "Delete <name>") that asks first and deletes through `deleteLook` in `app/looks.ts`, the starters included; deleting the last one writes an empty list and the key stays, so the starters never come back (only a missing key gives them, which only a reset or "Delete data" causes), also after an update. Saving moved to the Customise studio (0.28.0): "Save as new preset", a button at the right of the Customise header, asks for a name inline in a row under it and saves the current settings through the same rules as below (`app/looks.ts`: the list, unique name and id, the 24 limit); it is disabled while the current settings equal a saved preset and enabled as soon as they differ; it only adds a preset and applies nothing, and says "Saved as <name>.". Home never renames, updates or duplicates (those stay here). "Random" is one commit of a random object, background and hues, and is not saved as a preset. Home shows no "Applied" or "Surprise!" text.
   Cards show a look's rainbow layers in rainbow, and the delete confirmation reads "The current look will stay as-is, and the preset will be permanently removed." (0.28.0)
   The Presets page (settings window; first in the nav, above Look, 0.28.0) shows "Your presets" (the grid of cards) first and "Save current look
   as" below it (a name field and Save on one row, disabled while the name is empty or 24 are saved, with "n of 24
   presets"). A card is a tile, the name and a "…" button. The active card has a
   check and `aria-current`; it follows the settings live (a slider, a tray command, another window).
2. Click a card, or "Apply" in its menu: the look fields are committed in one `commit` (one save, one
   `storage` event). The global settings are untouched.
3. Save: the name is cleaned and cut to 40 characters; a name another preset has (case ignored) gets
   " (2)", " (3)" and so on. The id is the name as lowercase letters, digits and hyphens, made unique.
   The entry holds the current look. The list is written; only then does the page show it.
4. The "…" menu: Apply, Rename (the name becomes a field; Enter saves, Escape or leaving cancels),
   Update from current look (disabled while it already equals it), Duplicate (disabled at 24; the
   copy follows the original) and Delete (asks first; the current look stays; the saved list is read again just before the delete is written, so a preset saved in the other window is kept). The menu closes on
   Escape, an outside click or a choice; arrows move through it.
5. Tiles: a `look` tile is drawn through the settings window's lazy renderer, one tile per frame
   from the queue, with the look's background and object on one scene in the look's own colours (the
   shared theme is set for the draw and put back at once). It reuses the two shape tiles' instances,
   so no new shader program is built. A tile is keyed by the look's id and its fields (`lookKey`), so
   an edit redraws and an unchanged tile stays. The renderer is given back when the window is hidden.
6. Reset (General page) has an unticked "Also delete my presets" box; ticked, it removes the key and
   the starters come back. Delete data removes the key with every other.
7. Export writes version 2 with the looks; import accepts version 1 (settings only, presets kept)
   and version 2 (settings and presets replaced after the confirmation "Replace your settings and
   presets with this file?"). See [settings.md](settings.md).

## Outside calls

None.

## Rules and invariants

- Owner decision: presets are picked in the settings window only. There is no tray submenu and no
  page-to-app message for them, so the rule that page requests carry no body stays as it was.
- Only `persistence/` touches `localStorage`. The looks are written only by a person's action
  (save, rename, update, duplicate, delete, import), never in the frame loop and never by seeding.
- No `innerHTML`; every name goes in through `textContent`.
- Applying a look is one commit; it never changes a global setting.

## Tests

[looks.test.ts](../../packages/schema/src/looks.test.ts) (the look fields, equality, the active id,
ids and names, the starters, the stored check including a stored empty list staying empty, the strict check) and
[import.test.ts](../../packages/schema/src/import.test.ts) (versions 1 and 2, bad lists, and 24 looks
with 40 character names fitting 64 KiB). The page code (`presets-view.ts`, thumbnails) has no tests: TypeScript tests of
the app code are deferred.

## Known gaps and decisions

- The window-mode menu's Home shows the presets, applies and deletes them, and Customise saves the current one; renaming, updating and duplicating are on this page (Customise > Advanced has an "All settings" button).
- A preset has no thumbnail until the settings window shows the Presets page.
- A tile of a look with a finish shows the plain shape.
- Applying a preset does not change quality or any other global setting, by design.
- Decision (owner): no tray Presets submenu. It would need the page to send the names to the app,
  a new page-to-app message with a body, which the security rules do not allow.
