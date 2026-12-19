# App shell and menu

Status: Built. PRD: [5.1](../PRD.md#51-layout-and-menu). Spec: [10](../TECH_SPEC.md#10-front-end). Related: [pickers.md](pickers.md), [settings.md](settings.md), [wake-lock-and-fullscreen.md](wake-lock-and-fullscreen.md).

## Purpose

The full-screen view, the burger button, the panel it expands into, the object's position beside the
open panel, plus launch scripts and the [homebase.json](../../homebase.json) that lets
[HomeBase](https://github.com/ATP-MiNTo/Homebase) list, update and start the app.

## Data model

`autoHide`, `showBubble`, `bubbleAutoHide`, `bubblePosition`, `objectSpeed`, `backgroundSpeed`, `spin`, `backgroundDirection`, `cursorReactions`,
`keyboardReactions`, `soundLevel`, `soundFrequency`, `soundSensitivity`, `soundSensitivityObject`, `soundSensitivityBackground`, `cubeSpin`, `floating`, `whiteDwarf`, `gravity`, `breatheObject`,
`breatheBackground`, `rainbowObject`, `rainbowBackground`, `soundPulseObject`, `soundHueObject`, `soundPulseBackground`, `soundHueBackground`, `objectColourSpeed`, `backgroundColourSpeed`, the per-layer colours,
`size`, `quality`, `interval`, `hidden`, `updateCheck` and `screenAwake` from settings. Whether the panel is open, which page it shows
(`page`: `shapes` or `motion`, not saved, `shapes` on every load), which layer the colour controls
edit (`colourLayer`: `object`, `background` or `both`, not saved, `both` on every load), and the reduced-motion holds on
each layer (`objectHeld`, `backgroundHeld`, `objectColourHeld`, `backgroundColourHeld`), are runtime state in
[state.ts](../../apps/web/src/store/state.ts), as are `soundAvailable`, `soundReason` and
`soundListening` (see [sound.md](sound.md)), and `notifyAvailable` and `notifyConnected` (see
[notifications.md](notifications.md)); `notifications` and `notificationReactions` are settings. The
quality (`level`, `maxAllowed`, `power`), wake and update fields in the same file are runtime too (see
[quality.md](quality.md), [wake-lock-and-fullscreen.md](wake-lock-and-fullscreen.md) and [updates.md](updates.md)).

[homebase.json](../../homebase.json) at the repo root is the manifest HomeBase reads (protocol 1):
id `illusion` (HomeBase opens the app at `http://illusion.localhost:4300`), name, branch `main`,
start commands `sh scripts/start.sh` and `cmd /c scripts\start.cmd`, the `desktop` block (the installed
desktop app's path on Windows, macOS and Linux, which HomeBase 0.14.0 or later starts first, see
[desktop-app.md](desktop-app.md)), health path `/`, `requires` Node 22 or later and
pnpm 10 or later, and the `notifications` block described in [notifications.md](notifications.md). Never
change the id: the address, and with it the saved settings, changes with it.

The page runs as one of three views, chosen in [main.ts](../../apps/web/src/main.ts) from the address, once, with exact values: the window page (no query, as before), the wallpaper (`?mode=background`: the same scene with no burger, panel, music bubble, update dialog or fullscreen control, the cursor and keyboard ignored, driven by the app's stream) and the settings window (`?view=settings`, no scene). The panel (`createPanel`) returns its parts in `sections` so the settings window can lay them out as pages, and its Menu group has an "App mode" row and an "All settings" button when `GET /api/app` says background mode is available. See [background-mode.md](background-mode.md). From 0.23.0 `startApp` decides the first-run welcome first of all (see [welcome.md](welcome.md)) and opens it after the scene runs, and the settings window's General page gets Startup and Settings (export, import, reset) groups and its About page gets "Show the welcome again" and "Delete data…" (see [settings.md](settings.md)).

## Code map

- [app.ts](../../apps/web/src/app/app.ts): wires store, renderer, loop, panel and services; Esc and
  outside click; the scene theme (never the panel's colours); reduced-motion query.
- [panel.ts](../../apps/web/src/app/panel.ts): the burger button and the two-page panel, in PRD order.
- [segmented.ts](../../apps/web/src/app/segmented.ts): the segmented control (the Object | Background | Both colour selector, and the music bubble's Position grid).
- [sliders.ts](../../apps/web/src/app/sliders.ts), [dom.ts](../../apps/web/src/app/dom.ts): native
  range sliders with stops, DOM and icon helpers. No `innerHTML`.
- [layout.ts](../../apps/web/src/app/layout.ts): where the object goes, closed and open.
- [placement.ts](../../apps/web/src/viewport/placement.ts): the object's move, with the panel's easing.
- [auto-hide.ts](../../apps/web/src/app/auto-hide.ts) (one class for the menu button and the music
  bubble), [music-bubble.ts](../../apps/web/src/app/music-bubble.ts), [styles.css](../../apps/web/src/app/styles.css).
- Launch: [start.mjs](../../scripts/start.mjs) with [start.sh](../../scripts/start.sh),
  [start.command](../../scripts/start.command) and [start.cmd](../../scripts/start.cmd).

## Key flows

1. The whole panel is live. Every row works; there are no disabled placeholder rows (owner decision:
   M1 to M6 were built together). The real disabled states remain: Rotation for objects that do not
   spin now, Floating for the Mobius strip, Direction for the warped grid, Ultra and Max when power
   is not mains, and the colour and sound controls described below. The interval rows are hidden
   unless quality is Auto.
2. Click the burger button: the panel expands from it (a `clip-path` transition) and the object
   moves to the centre of the uncovered part of the window with the same easing and duration
   (320 ms, `cubic-bezier(0.2, 0.8, 0.2, 1)`).
3. Esc, outside click or the close button "X" closes it, returns focus to the burger button, and the
   object moves back to the window centre. The closed panel is `inert`, so its controls cannot take
   focus.
4. The eye button on the "Object" row hides the object (eye with a slash) or reveals it (plain eye). While hidden, page 1 keeps only the heading row: the picker and Size
   slider sit in a `collapse` wrapper that folds (grid rows and opacity, `--dur`, instant with reduce
   motion) and is `inert`. The Colour selector switches to Background with Object and Both disabled (title
   "The object is hidden") and the previous selection returns on show. Page 2's Object group and its
   separator get `hidden`, and with it the object's Colour speed slider. Focus stays on
   the eye button. Nothing is saved but `hidden`.
5. The chevron button in the page row swaps the page. The old page gets `hidden`, the other page is
   shown and plays a short CSS slide in (transform and opacity only), and the same button turns half
   a turn (CSS transition, `--dur` and `--ease`) with its name changing between "Show motion and
   effects" and "Show shapes and colour". Focus stays on the button. The page is kept when the
   panel closes and reopens, and the object picker is laid out again when page 1 becomes visible.
6. Page 2 motion sliders have 11 index-based steps (0 to 8x). A motion slider sets that layer's
   speed; 0 freezes it. While quality is Low, the 4x and 8x stops are greyed and cannot be chosen,
   the slider shows the held 2x and a note appears when the saved speed is above 2x.
7. The Rotation button switches `spin` and shows the direction. The Direction button switches
   `backgroundDirection`; its text comes from the active background (see
   [backgrounds.md](backgrounds.md)) and it is disabled for the warped grid. The Cursor and Keyboard
   switches save `cursorReactions` and `keyboardReactions`.
   Page 2's Object group also has the Spin switch (shown only for the cube), the Floating switch
   (disabled for the Mobius strip), the White dwarf and Gravity switches, and Breathe and Rainbow
   for the object colour, followed by the object's Colour speed slider; its Background group has Breathe and Rainbow for the background colour, followed by the background's Colour speed slider. Each slider shows only while that layer's Breathe or Rainbow is on and saves only its own field. Page 1's Colour group sits under
   the background picker, in the Background section, and has an Object | Background | Both selector
   (default Both) above the presets, Hue and Strength, which edit and show the selected layer (Both
   shows the object's values and edits both layers). Rules (0.10.0), all worked out in one place from
   `rainbowObject`, `rainbowBackground`, `colourLayer` and `hidden` (never saved): Both and Object are
   disabled only while the object is hidden. When the selected single layer has Rainbow on, its
   swatches and Hue slider are greyed and not interactive, with the title "Rainbow is on for the
   object", "for the background" or "for both" (Strength stays enabled, since it still scales the
   rainbow's saturation). With Both selected and any Rainbow on, only the Hue slider is greyed (same
   title); the swatches and Strength stay usable. When a Rainbow switches on for the selected single
   layer, the selection moves to the other single layer if that one has no Rainbow (the object only
   while shown); Both is never chosen or left because of a Rainbow. Hiding the object still
   remembers the earlier choice and restores it on show. The Rotation button follows `canSpin`, so it is enabled for the cube only while
   Spin is on. The Gravity switch keeps working at Medium and Low, but nothing shows there, and its
   tooltip says so.
   The panel has one fixed neutral grey look in `styles.css` and never follows the chosen colours
   or the colour animation: no code writes a colour CSS variable.
8. The fullscreen button in the header enters or leaves fullscreen.
9. With auto-hide on, 3 s without movement fades the burger button while the panel is closed; movement
   or focus restores it.
   One timer, re-armed from the last activity time, not one per event. The music bubble uses the same
   class with its own switch. Page 2 has a Music group after Reactions, before Performance and Menu, with its Show switch at the right of the heading and the other rows collapsing while it is off (see [music-bubble.md](music-bubble.md)).
10. `scripts/start.*` check Node 22 and pnpm, install and build only when a hash of the sources
   changed (kept in `.start-cache`) or no build exists yet, serve the build on `127.0.0.1` with a strict port, and open the
   browser. Options `--port N` and `--no-browser`. pnpm runs without a shell
   (Node runs `npm_execpath`); only without it on Windows is `pnpm.cmd` used, with fixed arguments.
11. When the desktop app is not installed, HomeBase runs the start command with `--port N --no-browser` after its own git fetch (the
    scripts never run git) and opens the app itself. Its proxy sends `Host: 127.0.0.1:N`, which Vite
    and the helper's Host check accept.

Notifications (0.8.0): page 2 has a Notifications group after Music, before Performance, with a
"Show notifications" switch at the right of the heading; "Notification reactions" and a status line
("Off", "Waiting for HomeBase" or "Connected") fold away with it (see
[notifications.md](notifications.md)). The whole group and its separator are hidden while the app
cannot reach HomeBase (`notifyAvailable` false) and shown when it can (0.16.0).
`app.ts` creates the `NotifyController`, the notice toast and the reactions.

Sound (0.7.0): page 2 Reactions has "Sound level" and "Sound frequency" switches after Keyboard, and
a status line under them: "Not available on this system", "Needs System Audio Recording
permission", "Needs Xcode command line tools", "Paused at Low quality", "Listening", "Starting" or
"Off". Without audio from the helper the two switches are disabled and greyed. The status "wanted" check
is `wantsSound` (Sound level, Sound frequency or any of the four colour switches below). The Object
and Background groups each have "Sound pulse" and "Sound hue" switches right after Breathe and
Rainbow (accessible names "Sound pulse object colour", "Sound hue object colour", and the same for
background colour). They are disabled and greyed, with the reason as the title, in the same cases
as the Reactions sound switches. They do not show the Colour speed slider, which stays tied to
Breathe and Rainbow. The Object group switches hide with the object.

Sound sensitivity (0.9.0): page 2 Reactions has a "Sound sensitivity" slider right after Sound
frequency, with stops 0.25×, 1× and 2× and the value shown as for example "1.00×". Its track runs
0 to 100 with 1x in the middle (0 to 50 is 0.25 to 1, 50 to 100 is 1 to 2); the saved value is
rounded to 0.05. Dragging previews without saving, release saves, and the arrow keys move the saved
value by 0.05 (Page Up and Down by 0.25; Home and End go to the ends). It is disabled and greyed,
with the same reason as the sound switches, when audio is not available.
Per-layer Sound sensitivity (0.10.0): the Object and Background groups on page 2 each have a
"Sound sensitivity" slider right after the layer's Sound hue switch (accessible names "Sound
sensitivity object colour" and "Sound sensitivity background colour"), shown only while that layer's
Sound pulse or Sound hue is on. It shares the track, step, keys and text of the global slider
through one helper (`createSensitivity`) and saves `soundSensitivityObject` or
`soundSensitivityBackground`; see [sound.md](sound.md) for how it is applied.
Low quality (0.10.0): while the level in use is Low (manual Low or Auto choosing Low) the sound
controls are disabled and greyed with the title "Sound is paused at Low quality": Sound level, Sound
frequency, the four per-layer switches, and the global and the two per-layer sensitivity sliders.
One subscription decides it together with the missing-helper reason (which comes first). It is
display only; saved values are untouched and show again when Low ends. `app.ts` creates
the `SoundController`, hands it to the frame loop and sets `setBeatsEnabled` from `soundFrequency`.

## Outside calls

None.

## Rules and invariants

The panel order is exactly that of [PRD 5.1](../PRD.md#51-layout-and-menu). The header, page row and
bottom (fullscreen note and footer) are shared by both pages. The Menu group is the last group on page 2,
after Performance. Its "Auto-hide menu button" switch comes first, followed in the desktop app only by the "Check for updates daily" switch (see [updates.md](updates.md)). The footer (0.19.0) has the `wake-pill` switch on its left ("Screen awake", "Screen can sleep" or "Screen awake unavailable"; see [wake-lock-and-fullscreen.md](wake-lock-and-fullscreen.md)) and, on its right before the version, the `update-pill` (desktop app only): "Check for updates", "Checking…", "Up to date", "Couldn't check", "Update ready", "Downloading N%", "Updates on next start" or "Installing…". It checks by hand or opens the update dialog. The footer wraps onto two lines when both pills and the version do not fit. The update dialog and the what's-new dialog sit inside the menu element so a click in them does not close the panel. Closed panel controls are not focusable.
While the object is hidden its controls (picker, Size, page 2 Object group) are not focusable. The page is runtime state and is not saved. The panel header, its separator and the page row stay pinned at the top (0.10.0): `.panel` is a flex column with `overflow: hidden` and only the `div.panel-scroll` below them scrolls (both pages and the bottom block, scrollbar at the panel's edge) when the window is short. The Rotation button is disabled for
objects that do not spin. The interval label and slider show only when quality is Auto; the saved
interval still applies in manual modes. The background stays full window when the object moves. Icon
buttons have accessible names. With reduce motion on, skip the panel transition, swap pages instantly without
turning the chevron, move the object without a transition, keep the logo still, and start the object, the background and the colour stopped as in [TECH_SPEC section
10](../TECH_SPEC.md#10-front-end). The object is placed from CSS pixels; `size` changes move it
without a transition.

## Tests

Planned: Playwright for the Spin, Floating, White dwarf, Gravity, Breathe, Rainbow, the colour layer selector and Colour speed controls
(shown, hidden and disabled as described), open, close by each route, control order on both pages, page swap (title,
chevron name, focus kept, page kept across close and reopen, reset on reload, instant with reduced
motion), keyboard use, show and hide, motion sliders including 4x and 8x and the Low hold (greyed
stops, note, saved speed kept), rotation button enabled and disabled, direction button labels per
background and disabled on the warped grid, reaction switches, object position open and closed, reduced
motion, auto-hide. Tests are not written yet (deferred by the owner).

Planned (notifications): the group's switches and status line, the collapse going inert. Not written yet.

Planned (sound): the switches disabled with each reason, the status line, the four per-layer
sound colour switches (disabled and named), the stream opening only while needed. Not written yet.

## Known gaps and decisions

- Assumption: where the object at the chosen size does not fit the uncovered area, it is shrunk to
  fit while the panel is open. The saved size does not change.
- A window so narrow that the panel leaves almost no uncovered area is not designed for.
- Assumption: the header logo is not controlled by the motion sliders. It is the triangle from
  `packages/geometry`, drawn as inline SVG with a CSS spin, so it needs no second graphics context.
- Decision: the object's radius at size 1 is 30% of the window's shorter side, and it keeps a 24 px
  margin from the panel and the window edge.
- Decision: the size slider step is 0.05.
- Auto-hide does not fade the button while it has keyboard focus.
