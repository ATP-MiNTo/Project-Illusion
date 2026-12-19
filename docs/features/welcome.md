# First-run welcome

Status: Built. PRD: [5.7](../PRD.md#57-behaviour). Spec: [5](../TECH_SPEC.md#5-settings). Related: [settings.md](settings.md), [app-shell.md](app-shell.md), [background-mode.md](background-mode.md), [desktop-app.md](desktop-app.md), [updates.md](updates.md).

## Purpose

On the very first run, a short three-step welcome over the scene: how to run Illusion (window or
background), a starting look, and, to finish, the tray and the start at sign-in. It shows once. It
does not show after an update or at a later start, and it comes back only after the person deleted
the app's data (see [desktop-app.md](desktop-app.md)) or asks for it in the About page.

## Data model

- The marker `project-illusion:welcomed` in `localStorage`: `pending` (the welcome was shown but not
  finished) or `done:<x.y.z>` (finished or skipped, with the version that showed it). Any other
  value is read as no marker. It is not a setting and is kept apart from them; a reset of the
  settings does not touch it.
- The four looks are the starter looks of the package (`STARTER_LOOKS` in
  [looks.ts](../../packages/schema/src/looks.ts), also the starting list of the Presets page, see
  [presets.md](presets.md)): Graphite (cube and tunnel), Night calm (triangle and waves), Focus (Möbius
  and moiré) and Sunday (square and café), each with a colour preset for both layers.
  [welcome-looks.ts](../../apps/web/src/app/welcome-looks.ts) reduces each to its two shapes and two
  colours, so choosing one never touches the motion or any other setting. The welcome never writes
  the presets key: the starters are shown without being stored.
- Runtime only: the step, the chosen mode, the chosen look and the autostart tick.

## Code map

- [storage.ts](../../apps/web/src/persistence/storage.ts): `beginWelcome` (the decision, with the
  one read of storage) and `finishWelcome`.
- [welcome.ts](../../apps/web/src/app/welcome.ts): `openWelcome`, the dialog.
- [welcome-looks.ts](../../apps/web/src/app/welcome-looks.ts): the looks (from the package) and `currentLook`.
- [app.ts](../../apps/web/src/app/app.ts) calls `beginWelcome` first of all in the window view and
  `openWelcome` after the scene runs; [settings-view.ts](../../apps/web/src/app/settings-view.ts) has
  "Show the welcome again" in the About page.

## Key flows

1. The first call in `startApp` (window view only) is `beginWelcome`, before the update controller
   exists, because the update check stores a key of its own. It returns true when the marker is
   `pending`, or when the marker is missing and the page has stored no `project-illusion:` key at all
   (a new install, or after "Delete data"). In the second case it writes `pending` at once, so a quit
   in the middle shows the welcome again. It returns false when the marker says `done`, and when any
   other key exists (settings, or the update check time).
2. Step 1, "Welcome to Illusion": Window, or Background when `GET /api/app` says it is available
   (Windows and macOS). Step 2, "Pick a starting look": four looks; picking one applies it live
   through `preview` (the scene behind the dialog changes, nothing is saved). Step 3, "You're set": for
   Background, "Illusion lives in the tray" with Left click (open settings), Right click (pause,
   switch mode and more) and Ctrl+Alt+I (open settings from anywhere); for Window, where the menu is.
   When the app can, a box "Start Illusion when I sign in" (off by default).
3. Back and Next move between the steps; the dots and "Step n of 3" show where. Skip and Escape close
   the dialog: the look being tried is put back, the marker is written, nothing else changes.
4. Done: the chosen look is committed (saved), the marker `done:<version>` is written, the autostart
   route is called when the box is ticked, the dialog closes and, when the chosen mode differs from the
   running one (Background chosen), `POST /api/app/mode/background` is called last (the page reloads as
   the wallpaper).
5. About, "Show the welcome again" opens the same dialog in the settings window (the mode switch from
   there does not reload that window). Done there writes the marker again and, if Window or Background
   differs from the running mode, switches to it.

## Outside calls

`GET /api/app`, `POST /api/app/autostart/on` and `POST /api/app/mode/<mode>` of the app's own server;
nothing else.

## Rules and invariants

- Decided once per page load, before anything else can write a key; never in the frame loop. Only
  `persistence/` touches `localStorage`.
- A native `<dialog>` opened with `showModal()`, built with `el()` (no `innerHTML`), labelled by its
  heading; the focus goes to Next on open and to the heading on each step, and back to where it was on
  close. Escape is Skip and stops there. The dialog carries `data-menu`, so its key presses are not
  keyboard reactions.
- The wallpaper view never shows it. The Background choice exists only when the app says so.
- Known edge: a person who updated from before 0.23.0, never changed a setting and never had an
  update check stored has no key, and sees the welcome once.

## Tests

Not written (TypeScript tests of the app code are deferred). The strict logic it relies on lives in
the packages and is tested there; the marker rules are in `persistence/storage.ts`.

## Known gaps and decisions

- The right-click menu has no presets (an owner decision, see [presets.md](presets.md)); the text
  says "pause, switch mode and more".
- Decision: the marker has two states (`pending` and `done:<version>`) so that a welcome that was
  interrupted, after the update check had already stored its key, still comes back.
