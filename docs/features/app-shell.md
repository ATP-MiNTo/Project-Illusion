# App shell and menu

Status: Built. PRD: [5.1](../PRD.md#51-layout-and-menu). Spec: [10](../TECH_SPEC.md#10-front-end). Related: [pickers.md](pickers.md), [settings.md](settings.md), [wake-lock-and-fullscreen.md](wake-lock-and-fullscreen.md).

## Purpose

The full-screen view, the burger button, the panel it expands into, the object's position beside the
open panel, plus launch scripts and the [homebase.json](../../homebase.json) that lets
[HomeBase](https://github.com/ATP-MiNTo/Homebase) list, update and start the app.

## Data model

`autoHide`, `showBubble`, `bubbleAutoHide`, `bubblePosition`, `objectSpeed`, `backgroundSpeed`, `spin`, `backgroundDirection`, `cursorReactions`,
`keyboardReactions`, `soundLevel`, `soundFrequency`, `soundSensitivity`, `soundSensitivityObject`, `soundSensitivityBackground`, `cubeSpin`, `wheelSpin`, `floating`, `whiteDwarf`, `finish`, `dustDetail`, `richFps`, `gravity`, `breatheObject`,
`breatheBackground`, `rainbowObject`, `rainbowBackground`, `soundPulseObject`, `soundHueObject`, `soundPulseBackground`, `soundHueBackground`, `objectColourSpeed`, `backgroundColourSpeed`, the per-layer colours,
`size`, `quality`, `interval`, `hidden`, `updateCheck` and `screenAwake` from settings. Whether the panel is open, which view it shows
(`view`: `home`, `studio` or `app`, and in the studio `studioSection`: `shape`, `scene`, `colour`, `motion`, `effects`, `reactions` or `sound`; neither is saved, opening the menu always lands on Home), which layer the colour controls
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

The page runs as one of three views, chosen in [main.ts](../../apps/web/src/main.ts) from the address, once, with exact values: the window page (no query, as before), the wallpaper (`?mode=background`: the same scene with no burger, panel, music bubble, update dialog or fullscreen control, the cursor and keyboard ignored, driven by the app's stream) and the settings window (`?view=settings`, no scene). The panel (`createPanel`) returns its parts in `sections` so the settings window can lay them out as pages, and its Menu group has an "App mode" row and an "All settings" button when `GET /api/app` says background mode is available. See [background-mode.md](background-mode.md). From 0.23.0 `startApp` decides the first-run welcome first of all (see [welcome.md](welcome.md)) and opens it after the scene runs, and the settings window's General page gets Startup and Settings (export, import, reset) groups and its About page gets "Delete data…" and a link to the source (see [settings.md](settings.md)).

## Code map

- [app.ts](../../apps/web/src/app/app.ts): wires store, renderer, loop, panel and services; Esc and
  outside click; the scene theme (never the panel's colours); reduced-motion query.
- [panel.ts](../../apps/web/src/app/panel.ts): the burger button and the two-view panel (Home and the Customise studio, whose last section is Advanced), in PRD order.
- [looks.ts](../../apps/web/src/app/looks.ts): the saved-preset rules shared by Home and the settings window's Presets page: the list (starters while nothing is stored), applying a look as one commit, saving the current look under a unique name, deleting one (`deleteLook`, the starters too; the last delete stores an empty list), and a selector that changes only when a look field does.
- [segmented.ts](../../apps/web/src/app/segmented.ts): the segmented control (the Object | Background | Both colour selector).
- [position-picker.ts](../../apps/web/src/app/position-picker.ts): the music bubble's Position picker (0.28.0): a small rectangle for the screen with six squares, a `radiogroup` of six `radio` buttons (roving tabindex, arrows, Home and End choose).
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
   M1 to M6 were built together). The real disabled states remain: the direction button for objects that do not
   turn now, Floating for the Mobius strip, Direction for the warped grid, Ultra and Max when power
   is not mains, and the colour and sound controls described below. The interval rows are hidden
   unless quality is Auto.
2. Click the burger button: the panel expands from it (a `clip-path` transition) and the object
   moves to the centre of the uncovered part of the window with the same easing and duration
   (320 ms, `cubic-bezier(0.2, 0.8, 0.2, 1)`).
3. Esc, outside click or the close button "X" closes it, returns focus to the burger button, and the
   object moves back to the window centre. The closed panel is `inert`, so its controls cannot take
   focus.
4. The eye button (Home header, and the Shape section's heading) hides the object (eye with a slash) or reveals it (plain eye). While hidden, the Shape section keeps only its heading row and a note: the picker and Size sit in a `collapse` wrapper that folds (grid rows and opacity, `--dur`, instant with reduce
   motion) and is `inert`. The Colour selector switches to Background with Object and Both disabled (title
   "The object is hidden") and the previous selection returns on show. The Object halves of Motion and Effects get `hidden`, the Object option of their target switches is disabled and the switches move to Background, and with it the object's Colour speed slider is gone. Nothing is saved but `hidden`.
5. The menu has two views in the same `aside.panel#panel` (0.27.0; the App view moved into Customise as Advanced in 0.28.0), switched by `view` in the store; the old view gets `hidden`, the new one plays a short CSS rise (`view-in`, off with reduce motion) and the focus moves to the control that took the pressed one's place (the active nav item or "Customise…"). **Home** (340 px): the header (close, name, fullscreen; the hide-object eye is in Shape), a "Presets" grid of cards, "Random", three quick sliders and a row with a small square gear (`advanced-btn`, `aria-label` "Advanced settings", the `settings` icon; one preview of `studioSection: 'advanced'` and `view: 'studio'`; hidden in the settings window; Back returns the focus to the gear when it was used) and "Customise…" (`customise-btn`, fills the rest). **Customise** (`studio`, 600 px, clamped to the window; `.panel.is-studio`): the header holds close (left, as on Home), the title "Customise" (`studio-title`, plain heading), the back button (`back-btn`, text "Back", name "Back to presets") and "Save as new preset" (`save-look-btn`, far right; "Save" under 480 px, same `aria-label`), a side list (`nav` "Customise", `studio-nav-item` with `data-section`, `aria-current="page"` on the active one) and one pane at a time. Under 640 px the list stacks on top. **Advanced** (the last section of the studio, 0.28.0; there is no gear and no App view): the Menu group (Auto-hide menu button, App mode, Check for updates daily, All settings), the Performance group (Quality with its note, Update interval, CPU and Memory) and Notifications (hidden until available), with their group headings shown. The header's "Save as new preset" is disabled (title "This look is already saved as <name>") while the settings equal a saved preset (`currentLookId`, rechecked on the look selector and when the list reloads, with no extra storage read), closes its name field if the look becomes a match, and opens a name row under it (see below). The footer (Screen awake, update pill, version; the pill is always shown and, in a build that cannot update, a click shows the `#update-notice` line, see updates.md; in the settings window the footer sits at the bottom of the side column in two rows) and the fullscreen note stay at the bottom of the panel in both views. Opening the menu (or Escape, close, outside click and a back to Home) always leaves the studio: opening lands on Home, Customise opens on the section used last this session. Escape and an outside click close the whole menu from any view; Escape in the preset name field only cancels the name.
   The Home cards are the saved presets, or the four starters while nothing is stored (`looks.ts`, the same rule as the Presets page), read once each time the menu opens and after a delete, never from a store subscription. No "Applied" or "Surprise!" text is shown (0.28.0). A card applies its look as one commit (`ctx.commit({...look})`, like the Presets page) and then asks for the picker tiles to be drawn again; the card of the look that equals the settings has `aria-pressed="true"` and `.is-active`, recomputed only when a look field changes (`createLookVersion`, a field-by-field compare with no allocation). Names go in through `textContent`. Card thumbnails are asked for (`thumbs.requestLook`) only while Home shows with the menu open, and a card whose look has not changed keeps its drawn image (keyed by `lookKey`). "Random" is one commit of a random object, a random background (each different from the current one) and a random hue for each layer. Live card (0.28.0): `pointerenter` with a mouse or pen, or `:focus-visible` on the card button, calls `thumbs.startLookPreview(look, canvas)` (the look's background and object in its own colours, speeds, spin and direction, no effects; one preview at a time, 30 a second at most, the shared theme put on for each draw and back after, nothing allocated per frame) into a canvas laid over the still image, and the card gets `.is-live`; leave or blur stops it. Not under reduced motion (the setting or the system query) and never in the settings window. Delete (0.28.0): each card has a small x button (`look-delete`, `aria-label` "Delete <name>", shown on hover and on focus within, always in the tab order) that asks with `askConfirm` (the dialog is put inside the menu, so a click in it does not close the panel), then `deleteLook` writes the filtered list once, the starters included; deleting the last one stores `{"version":1,"looks":[]}` (the key stays, so the starters never come back, also after an update: only a missing key gives them). The thumbnail of the card is forgotten and the focus goes to the next card or "Customise…". Save as new preset (0.28.0): a header button that opens an inline name field in a row under the header (`.save-preset`, above the studio content, sticky) (`maxlength` 40; Enter or Save saves, Escape cancels and returns the focus to the button); the name is made unique, the id is made and the list is written once with `saveLooks`; it only adds a preset from the current settings and applies nothing. The status line (in the same row) says "Saved as <name>." and clears when the field is opened or cancelled, or the view changes; at 24 presets it refuses with a note, and a storage refusal says so. The Home grid shows the new card the next time Home renders. The storage format is unchanged. The quick sliders are second instances bound to the store: "Calm ↔ Lively" is one index over the same 11 `SPEEDS` that writes `objectSpeed` and `backgroundSpeed` together (preview while dragging, commit on release, the same Low cap and reduced-motion hold as the Motion sliders, shown by the object's effective speed), and "Colour" is one hue for both layers through `layerPatch('both', ...)` and `colourSettled`; moving it turns off any Rainbow on either layer (preview and commit, like the Hue slider in Customise). "Strength" (0.28.0) is the colour strength of both layers through `layerPatch('both', { strength })` (preview while dragging, commit on release, then `colourSettled`), shown by the object's strength. Quick changes are Calm ↔ Lively, Colour and Strength; Size is not one. The full controls stay in Customise.
   Studio sections: **Shape** (a heading row with "Shape" and the eye, then the object picker and Size; no about line), **Scene** (the background picker; the Direction button moved to Motion in 1.0.4), **Colour** (Colour for, presets, Hue, Strength), **Motion** (an Object | Background switch, then that layer's Motion, its direction button and, while its Breathe or Rainbow is on, Colour speed; the Object half has the Rotation button, the Background half the Direction button, 1.0.4), **Effects** (about text "Effects for the object or the background."; an Object | Background switch, then picture tiles: object Breathe, Rainbow, White dwarf, Gravity, Floating (0.28.0, moved from Motion; disabled for the Mobius strip), Swivel (1.0.4, the cube only; `#cube-spin`), Wheel (1.1.0, the triangle, square and pentagon; `#wheel-spin`), Sound pulse, Sound hue, and the Liquid and Stardust tiles (after White dwarf; at most one on) with a note while they show plain and, with Stardust, the Dust slider; background Enchant (greyed, with a note, on a background without an enchanted version; a note below High, see [rich-effects.md](rich-effects.md)), Breathe, Rainbow, Sound pulse, Sound hue; each layer's Sound sensitivity under them while a sound effect is on), **Reactions** (tiles Cursor, Keyboard, Sound level, Sound frequency, the Sound sensitivity slider and the sound status, both only while Sound level or Sound frequency is on; the status also shows a reason when sound cannot run; about text "What the picture reacts to.") and **Music bubble** (the nav item of section id `sound`; the Music bubble group: a "Show music bubble" row with the label on the left and the switch on the right, then Auto-hide, the Position picker and the status) and **Advanced**. Each pane except Shape starts with one line of text. The target switches are pane-only state: the halves are `.half.for-object` and `.half.for-background` and a `data-target` on the pane hides the other by CSS, so the settings window, which moves the halves out of the pane, shows both.
   Effect tiles: a `label.effect-tile` holds the same `input[role=switch]` and id as the switch it replaced (`#white-dwarf`, `#gravity`, `#breathe-object`, `#cursor-reactions` and so on; visually hidden over the tile, focusable), a small static SVG picture made with `createElementNS` and the name. Every disabled rule and reason is unchanged. Hover or focus try: on `pointerenter` with a mouse or pen, or `:focus-visible` on the input, and if the tile is not disabled, the tile remembers the saved value `s`, calls `ctx.preview({[key]: !s})`, gets `.is-trying` and the one shared live note (`p.try-note`, `role=status`, polite) says "Trying <name>. Click to keep it." While trying, the store subscription of that tile does not touch the checkbox, so it keeps showing `s` and the click toggles the right way. A click or change commits `!s` and ends the try without a restore. `pointerleave` (unless the input has keyboard focus) or `blur` ends it and previews `s` back, only if the scene still holds the tried value. Switching section or target, going back, closing the menu (Escape, outside click, close) and any view change also restore an open try. A touch tap just toggles. One try at a time. The sound tiles (those whose key starts with `sound`) never try, because a try would open the audio capture for a hover, and the settings window never tries (it has no scene).
6. The Motion sliders (and Home's Calm ↔ Lively) have 11 index-based steps (0 to 8x). A motion slider sets that layer's
   speed; 0 freezes it. While quality is Low, the 4x and 8x stops are greyed and cannot be chosen,
   the slider shows the held 2x and a note appears when the saved speed is above 2x.
7. The object direction button (`#spin-direction`; Motion, Object half) switches `spin` and shows the direction. Its name follows the object: "Swivel" for the cube ("Left to right" or "Right to left") and "Wheel" for the shapes ("Clockwise" or "Counter-clockwise"), also in its `aria-label` (1.1.0; "Spin direction" and "Rotation" before). It is disabled while the object's own switch (Swivel or Wheel) is off. The Direction button (Motion, Background half, 1.0.4) switches
   `backgroundDirection`; its text comes from the active background (see
   [backgrounds.md](backgrounds.md)) and it is disabled for the warped grid. The Cursor and Keyboard
   switches save `cursorReactions` and `keyboardReactions`.
   The Swivel tile (`#cube-spin`; 1.0.4 as Spin, renamed 1.1.0; shown only for the cube, right after Floating in the Object effects) and the Wheel tile (`#wheel-spin`, 1.1.0; shown only for the triangle, square and pentagon, right after Swivel) are in Effects; Effects also has the Floating tile (disabled for the Mobius strip), the White dwarf and Gravity tiles, and Breathe and Rainbow
   for each layer; Motion has the layer's Colour speed slider. Each Colour speed slider shows only while that layer's Breathe or Rainbow is on and saves only its own field. The Colour section has an Object | Background | Both selector
   (default Both) above the presets, Hue and Strength, which edit and show the selected layer (Both
   shows the object's values and edits both layers). Rules (0.10.0), all worked out in one place from
   `rainbowObject`, `rainbowBackground`, `colourLayer` and `hidden` (never saved): Both and Object are
   disabled only while the object is hidden. The swatches and Hue slider are never greyed by a
   Rainbow (0.28.0): moving Hue or picking a swatch turns off the Rainbow of the layers it edits (the
   selected layer, both layers under Both), and sets the colour. The Rainbow-off is part of the same
   preview (while dragging) and the same commit (on release), so the scene follows and one write saves
   it. Strength is unaffected. When a Rainbow switches on for the selected single
   layer, the selection moves to the other single layer if that one has no Rainbow (the object only
   while shown); Both is never chosen or left because of a Rainbow. Hiding the object still
   remembers the earlier choice and restores it on show. The direction button follows `canSpin`, so it is enabled for the cube only while
   Swivel is on, and for the wheel shapes only while Wheel is on. The Gravity switch keeps working at Medium and Low, but nothing shows there, and its
   tooltip says so.
   The panel has one fixed neutral grey look in `styles.css` and never follows the chosen colours
   or the colour animation: no code writes a colour CSS variable.
8. The fullscreen button in the header enters or leaves fullscreen.
9. With auto-hide on, 3 s without movement fades the burger button while the panel is closed; movement
   or focus restores it.
   One timer, re-armed from the last activity time, not one per event. The music bubble uses the same
   class with its own switch. The Sound section has the Music group, with its Show switch at the right of the heading and the other rows collapsing while it is off (see [music-bubble.md](music-bubble.md)).
10. `scripts/start.*` check Node 22 and pnpm, install and build only when a hash of the sources
   changed (kept in `.start-cache`) or no build exists yet, serve the build on `127.0.0.1` with a strict port, and open the
   browser. Options `--port N` and `--no-browser`. pnpm runs without a shell
   (Node runs `npm_execpath`); only without it on Windows is `pnpm.cmd` used, with fixed arguments.
11. When the desktop app is not installed, HomeBase runs the start command with `--port N --no-browser` after its own git fetch (the
    scripts never run git) and opens the app itself. Its proxy sends `Host: 127.0.0.1:N`, which Vite
    and the helper's Host check accept.

Notifications (0.8.0; in Customise > Advanced since 0.28.0, after Performance): the Notifications group has a
"Show notifications" switch at the right of the heading; "Notification reactions" and a status line
("Off", "Waiting for HomeBase" or "Connected") fold away with it (see
[notifications.md](notifications.md)). The whole group and its separator are hidden while the app
cannot reach HomeBase (`notifyAvailable` false) and shown when it can (0.16.0).
`app.ts` creates the `NotifyController`, the notice toast and the reactions.

Sound (0.7.0): the Reactions section has "Sound level" and "Sound frequency" switches after Keyboard, and
a status line under them: "Not available on this system", "Needs System Audio Recording
permission", "Needs Xcode command line tools", "Paused at Low quality", "Listening", "Starting" or
"Off". Without audio from the helper the two switches are disabled and greyed. The status "wanted" check
is `wantsSound` (Sound level, Sound frequency or any of the four colour switches below). The Object
and Background groups each have "Sound pulse" and "Sound hue" switches right after Breathe and
Rainbow (accessible names "Sound pulse object colour", "Sound hue object colour", and the same for
background colour). They are disabled and greyed, with the reason as the title, in the same cases
as the Reactions sound switches. They do not show the Colour speed slider, which stays tied to
Breathe and Rainbow. The Object group switches hide with the object.

Sound sensitivity (0.9.0): the Reactions section has a "Sound sensitivity" slider right after Sound
frequency, with stops 0.25×, 1× and 2× and the value shown as for example "1.00×". Its track runs
0 to 100 with 1x in the middle (0 to 50 is 0.25 to 1, 50 to 100 is 1 to 2); the saved value is
rounded to 0.05. Dragging previews without saving, release saves, and the arrow keys move the saved
value by 0.05 (Page Up and Down by 0.25; Home and End go to the ends). It is disabled and greyed,
with the same reason as the sound switches, when audio is not available.
Per-layer Sound sensitivity (0.10.0): the Object and Background halves of Effects each have a
"Sound sensitivity" slider under the layer's tiles (accessible names "Sound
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

The panel order is exactly that of [PRD 5.1](../PRD.md#51-layout-and-menu). The header and the
bottom (fullscreen note and footer) are shared by the two views. In the Advanced section the Menu group comes first and Performance after it, with "Enchant, Liquid and Stardust at 60 fps" under the quality slider (greyed below Max). Its "Auto-hide menu button" switch comes first, above "App mode" (in the browser build, where `updateSupported` is false, the note "The desktop app updates itself. To update this version, pull the latest code and run pnpm start." sits after it instead of the update switch), followed in the desktop app only by the "Check for updates daily" switch (see [updates.md](updates.md)). The footer (0.19.0) has the `wake-pill` switch on its left ("Screen awake", "Screen can sleep" or "Screen awake unavailable"; see [wake-lock-and-fullscreen.md](wake-lock-and-fullscreen.md)) and, on its right before the version, the `update-pill` (desktop app only): "Check for updates", "Checking…", "Up to date", "Couldn't check", "Update ready", "Downloading N%", "Updates on next start" or "Installing…". It checks by hand or opens the update dialog. The footer wraps onto two lines when both pills and the version do not fit. The update dialog and the what's-new dialog sit inside the menu element so a click in them does not close the panel. Closed panel controls are not focusable.
While the object is hidden its controls (picker, Size, the Object halves with the direction button, Swivel, Wheel and Floating) are not focusable. The view and the studio section are runtime state and are not saved. The panel header and its separator stay pinned at the top (0.10.0): `.panel` is a flex column with `overflow: hidden` and only the `div.panel-scroll` below them scrolls (the views and the bottom block, scrollbar at the panel's edge) when the window is short. The direction button is disabled for
objects that do not spin. The interval label and slider show only when quality is Auto; the saved
interval still applies in manual modes. The background stays full window when the object moves. Icon
buttons have accessible names. With reduce motion on, skip the panel transition, swap views instantly, move the object without a transition, keep the logo still, and start the object, the background and the colour stopped as in [TECH_SPEC section
10](../TECH_SPEC.md#10-front-end). The object is placed from CSS pixels; `size` changes move it
without a transition.

## Tests

Present since 0.27.0 ([looks.spec.ts](../../e2e/looks.spec.ts), [app-shell.spec.ts](../../e2e/app-shell.spec.ts)): Home shows the cards and the active one follows a click, Save as new preset in Customise (Escape cancels, Enter saves, a reload keeps it), Random and no confirmation text, deleting a starter and all presets (they stay gone after a reload), the live hover on a card, the bubble Position picker (click, arrows, reload), the hover try (note, restore, keep), a try restored on a section change and on close, the Customise list and target switch, Escape from the studio, and the two views and Home on every open, and Advanced instead of the gear (0.28.0). Planned beyond that: Playwright for the Floating, White dwarf, Gravity, Breathe, Rainbow, the colour layer selector and Colour speed controls
(shown, hidden and disabled as described), open, close by each route, control order in each view, view swap (focus moved, Home on every open, instant with reduced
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
- Decision (0.27.0): the Notifications group lives in one place (a DOM node has one place), first in the App view and since 0.28.0 in Customise > Advanced, not in the Sound section. The object direction button sits in Motion, Object half, and the background Direction button in Motion, Background half (1.0.4); the cube's Swivel and the shapes' Wheel are tiles in Effects, Object half (1.0.4, 1.1.0). None is in Scene or Shape.
- A window so narrow that the panel leaves almost no uncovered area is not designed for.
- Assumption: the header logo is not controlled by the motion sliders. It is the triangle from
  `packages/geometry`, drawn as inline SVG with a CSS spin, so it needs no second graphics context.
- Decision: the object's radius at size 1 is 30% of the window's shorter side, and it keeps a 24 px
  margin from the panel and the window edge.
- Decision: the size slider step is 0.05.
- Auto-hide does not fade the button while it has keyboard focus.
