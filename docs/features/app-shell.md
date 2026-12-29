# App shell and menu

Status: Built. PRD: [5.1](../PRD.md#51-layout-and-menu). Spec: [10](../TECH_SPEC.md#10-front-end). Related: [pickers.md](pickers.md), [settings.md](settings.md), [wake-lock-and-fullscreen.md](wake-lock-and-fullscreen.md).

## Purpose

The full-screen view, the burger button, the panel it expands into, the object's position beside the
open panel, plus launch scripts and the [homebase.json](../../homebase.json) that lets
[HomeBase](https://github.com/ATP-MiNTo/Homebase) list, update and start the app.

## Data model

`autoHide`, `showBubble`, `bubbleAutoHide`, `bubblePosition`, `objectSpeed`, `backgroundSpeed`, `spin`, `backgroundDirection`, `cursorReactions`,
`keyboardReactions`, `soundLevel`, `soundPace`, `soundFrequency`, `soundSensitivity`, `soundSensitivityObject`, `soundSensitivityBackground`, `cubeSpin`, `wheelSpin`, `floating`, `whiteDwarf`, `finish`, `dustDetail`, `reflection`, `aura`, `richFps`, `gravity`, `breatheObject`,
`breatheBackground`, `rainbowObject`, `rainbowBackground`, `soundPulseObject`, `soundHueObject`, `soundPulseBackground`, `soundHueBackground`, `objectColourSpeed`, `backgroundColourSpeed`, the per-layer colours,
`size`, `quality`, `hidden`, `updateCheck` and `screenAwake` from settings. Whether the panel is open, which view it shows
(`view`: `home` or `studio`, and the shell's `page`; neither is saved, opening the menu always lands on Home), which layer the colour controls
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

The page runs as one of these views, chosen in [main.ts](../../apps/web/src/main.ts) from the address, once, with exact values: the window page (no query), the wallpaper (`?mode=background`: the same scene with no burger, panel, music bubble, update dialog or fullscreen control, the cursor and keyboard ignored, driven by the app's stream), the screensaver (`?view=saver`), the settings window and overlay (`?view=settings`, `&overlay=1`, no scene) and the screen number label (`?view=number`). Customise, the window and the overlay are one shell, see [settings-overlay.md](settings-overlay.md). `startApp` decides the first-run welcome first of all (see [welcome.md](welcome.md)) and opens it after the scene runs.

## Code map

- [app.ts](../../apps/web/src/app/app.ts): wires store, renderer, loop, panel and services; Esc and
  outside click; the scene theme (never the panel's colours); reduced-motion query.
- [panel.ts](../../apps/web/src/app/panel.ts): the burger button and the two-view panel (Home and Customise), and the controls of every page.
- [panel-morph.ts](../../apps/web/src/app/panel-morph.ts): the card growing and shrinking between Home and Customise.
- [shell.ts](../../apps/web/src/app/shell.ts): the side list and pages (see [settings-overlay.md](settings-overlay.md)).
- [looks.ts](../../apps/web/src/app/looks.ts): the saved-preset rules shared by Home and the Presets page: the list (starters while nothing is stored), applying a look as one commit, saving the current look under a unique name, deleting one (`deleteLook`, the starters too; the last delete stores an empty list), and a selector that changes only when a look field does.
- [segmented.ts](../../apps/web/src/app/segmented.ts): the segmented control, used for every short choice (colour layer and presets, direction, position, quality and so on).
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
   turn now, Floating for the Mobius strip, Direction for the warped grid, Ultra and Very high when power
   is not mains, and the colour and sound controls described below.
2. Click the burger button: the panel expands from it (a `clip-path` transition) and the object
   moves to the centre of the uncovered part of the window with the same easing and duration
   (320 ms, `cubic-bezier(0.2, 0.8, 0.2, 1)`).
3. Esc, outside click or the close button "X" closes it, returns focus to the burger button, and the
   object moves back to the window centre. The closed panel is `inert`, so its controls cannot take
   focus.
4. The eye button at the far right of the Shape heading row (Look page) hides the object: icon eye-off and name "Hide object" while it shows, icon eye and "Show object" while hidden (one button, so focus stays). While hidden, Shape keeps only that row, with the hint "The object is hidden." after the heading: the picker and Size sit in a `collapse` wrapper that folds (grid rows and opacity, `--dur`, instant with reduce
   motion) and is `inert`. The Colour selector switches to Background with Object and Both disabled (title
   "The object is hidden") and the previous selection returns on show. The Object halves of Motion and Effects get `hidden`, the Object option of their target switches is disabled and the switches move to Background, and with it the object's Colour speed slider is gone. Nothing is saved but `hidden`.
5. The menu has two views in the same `aside.panel#panel`, switched by `view` in the store; the old view gets `hidden`, the new one plays a short CSS rise (`view-in`, off with reduce motion), the card grows or shrinks between the two sizes (below) and the focus moves to the control that took the pressed one's place (the current page's nav item, the gear or "Customise…"). **Home** (340 px): the header (close, name, fullscreen), a "Presets" grid of cards, "Random", three quick sliders and a row with a small square gear (`advanced-btn`, `aria-label` "General settings", opens Customise on General) and "Customise…" (`customise-btn`, fills the rest). **Customise** (`studio`, up to 780 px wide and the window's height; `.panel.is-studio`) is the shell of [settings-overlay.md](settings-overlay.md) with "Back" (`back-btn`, name "Back to presets") and a close button. Opening the menu (or Escape, close, outside click and a back to Home) always leaves Customise: opening lands on Home, Customise opens on the page used last this session. Escape and an outside click close the whole menu from any view; an open dialog or card menu takes Escape first, and a click in a dialog is not an outside click.
   The Home cards are the saved presets, or the four starters while nothing is stored (`looks.ts`, the same rule as the Presets page), read when the menu opens, after a delete and when another window changes the list. A card applies its preset (see [presets.md](presets.md)) and then asks for the picker tiles to be drawn again; the card of the preset that equals the settings has `aria-pressed="true"` and `.is-active`, recomputed only when a saved field changes (`createLookVersion`). Names go in through `textContent`. Card thumbnails are asked for only while Home shows with the menu open, and a card whose look has not changed keeps its drawn image (keyed by `lookKey`). "Random" is one commit of a random object, a random background (each different from the current one) and a random hue for each layer. Live card: `pointerenter` with a mouse or pen, or `:focus-visible` on the card button, plays the look in a canvas over the still image (`thumbs.startLookPreview`; one at a time, 30 a second at most, not under reduced motion); leave or blur stops it. Delete: each card has a small x button that asks with `askConfirm`, then `deleteLook` writes the filtered list once, the starters included; deleting the last one stores `{"version":1,"looks":[]}` (the key stays, so the starters never come back). The quick sliders are second instances bound to the store: "Calm ↔ Lively" is one index over the 11 `SPEEDS` that writes `objectSpeed` and `backgroundSpeed` together (preview while dragging, commit on release, the same Low cap and reduced-motion hold as the Motion sliders), and "Colour" and "Strength" are one hue and one strength for both layers; moving the hue turns off any Rainbow.
   Customise pages: **Presets** (see [presets.md](presets.md)); **Look** (Shape: the object grid, Size and the eye button on the heading row; Scene: the background grid; Colour: "Colour for", "Colour presets", Hue, Strength); **Motion** ("Settings for" Object or Background, then that layer's direction control, its Motion and, while its Breathe or Rainbow is on, Colour speed); **Effects** ("Settings for", then picture tiles: object Breathe, Rainbow, White dwarf, Liquid and Stardust (at most one on, with a note while they show plain and, with Stardust, the Dust slider), Gravity, Floating (disabled for the Mobius strip), Swivel (the cube only; `#cube-spin`), Wheel (the triangle, square and pentagon; `#wheel-spin`), Sound pulse and Sound hue; background Enchant (greyed, with a note, on a background without an enchanted version; a note below High, and under it the Reflection slider while the Fraser spiral is enchanted, see [rich-effects.md](rich-effects.md)), Breathe, Rainbow, Sound pulse, Sound hue; each layer's Sound sensitivity while a sound effect is on; then Reactions: tiles Cursor, Keyboard, Sound level, Match pace, Sound frequency, the Sound sensitivity slider while Sound level or Sound frequency is on, and the sound status while a sound effect or Match pace is on); **General**, **Background mode**, **Screensaver**, **Performance** and **Notifications** (see [settings-overlay.md](settings-overlay.md)). "Settings for" is one runtime choice shared by Motion and Effects: the halves are `.half.for-object` and `.half.for-background` and a `data-target` on the page hides the other by CSS.
   Effect tiles: a `label.effect-tile` holds an `input[role=switch]` with a fixed id (`#white-dwarf`, `#gravity`, `#breathe-object`, `#cursor-reactions` and so on; visually hidden over the tile, focusable), a small static SVG picture made with `createElementNS` and the name. Hover or focus try: on `pointerenter` with a mouse or pen, or `:focus-visible` on the input, and if the tile is not disabled, the tile remembers the saved value `s`, calls `ctx.preview({[key]: !s})`, gets `.is-trying` and the one shared live note (`p.try-note`, `role=status`, polite) says "Trying <name>. Click to keep it." While trying, the checkbox keeps showing `s`, so the click toggles the right way. A click or change commits `!s` and ends the try without a restore. `pointerleave` (unless the input has keyboard focus) or `blur` ends it and previews `s` back, only if the scene still holds the tried value. Switching page or layer, going back, closing the menu and any view change also restore an open try. A touch tap just toggles. One try at a time. The sound tiles never try, because a try would open the audio capture for a hover, and the settings window never tries (it has no scene).
   Resizing ([panel-morph.ts](../../apps/web/src/app/panel-morph.ts), 320 ms, the panel's easing): the panel takes its new size at once and a `clip-path` animation (Web Animations API) reveals it from the old rectangle, so the content is laid out once. Shrinking, the box keeps the old size as inline `width` and `height`, with the extra width in the right padding, so Home is laid out as at rest from the first frame; the styles are removed when the animation ends. An empty `div.panel-edge` draws the border on the moving edges. The object and the music bubble are placed from the resting right edge (`restingRight`). Back or Customise during a resize starts from what shows, closing collapses from what shows, and a window resize ends it at once. Nothing animates on opening or with reduce motion.
6. The Motion sliders (and Home's Calm ↔ Lively) have 11 index-based steps (0 to 8x). A motion slider sets that layer's
   speed; 0 freezes it. While quality is Low, the 4x and 8x stops are greyed and cannot be chosen,
   the slider shows the held 2x and a note appears when the saved speed is above 2x.
7. The object direction control (`#spin-direction`; Motion, Object half) chooses `spin`. Its name follows the object: "Swivel" for the cube ("Left to right" or "Right to left") and "Wheel" for the shapes ("Clockwise" or "Counter-clockwise"), It is hidden for objects that do not turn and disabled while the object's own switch (Swivel or Wheel) is off. The Direction control (Motion, Background half) chooses
   `backgroundDirection`; its two names come from the active background (see
   [backgrounds.md](backgrounds.md)) and it is disabled for the warped grid. The Cursor and Keyboard
   switches save `cursorReactions` and `keyboardReactions`. While `appMode` is background their two
   tiles are hidden, because the wallpaper ignores both (live on a mode switch; a try on one ends; saved
   values and presets stay).
   The Swivel tile (`#cube-spin`; 1.0.4 as Spin, renamed 1.1.0; shown only for the cube, right after Floating in the Object effects) and the Wheel tile (`#wheel-spin`, 1.1.0; shown only for the triangle, square and pentagon, right after Swivel) are in Effects; Effects also has the Floating tile (disabled for the Mobius strip), the Aura tile (`#aura`, after Floating; see [rich-effects.md](rich-effects.md)), the White dwarf and Gravity tiles, and Breathe and Rainbow
   for each layer; Motion has the layer's Colour speed slider. Each Colour speed slider shows only while that layer's Breathe or Rainbow is on and saves only its own field. Colour has an Object | Background | Both selector
   (default Both) above the presets, Hue and Strength, which edit and show the selected layer (Both
   shows the object's values and edits both layers). Rules (0.10.0), all worked out in one place from
   `rainbowObject`, `rainbowBackground`, `colourLayer` and `hidden` (never saved): Both and Object are
   disabled only while the object is hidden. The colour presets and Hue slider are never greyed by a
   Rainbow (0.28.0): moving Hue or picking a colour preset turns off the Rainbow of the layers it edits (the
   selected layer, both layers under Both), and sets the colour. The Rainbow-off is part of the same
   preview (while dragging) and the same commit (on release), so the scene follows and one write saves
   it. Strength is unaffected. When a Rainbow switches on for the selected single
   layer, the selection moves to the other single layer if that one has no Rainbow (the object only
   while shown); Both is never chosen or left because of a Rainbow. Hiding the object still
   remembers the earlier choice and restores it on show. The direction control follows `canSpin`, so it is enabled for the cube only while
   Swivel is on, and for the wheel shapes only while Wheel is on. The Gravity switch keeps working at Medium and Low, but nothing shows there, and its
   tooltip says so.
   The panel has one fixed neutral grey look in `styles.css` and never follows the chosen colours
   or the colour animation: no code writes a colour CSS variable.
8. The fullscreen button in the header enters or leaves fullscreen.
9. With auto-hide on, 3 s without movement fades the burger button while the panel is closed; movement
   or focus restores it.
   One timer, re-armed from the last activity time, not one per event. The music bubble uses the same
   class with its own switch. General has the Music bubble section in window mode, with the other rows collapsing while it is off (see [music-bubble.md](music-bubble.md)).
10. `scripts/start.*` check Node 22 and pnpm, install and build only when a hash of the sources
   changed (kept in `.start-cache`) or no build exists yet, serve the build on `127.0.0.1` with a strict port, and open the
   browser. Options `--port N` and `--no-browser`. pnpm runs without a shell
   (Node runs `npm_execpath`); only without it on Windows is `pnpm.cmd` used, with fixed arguments.
11. When the desktop app is not installed, HomeBase runs the start command with `--port N --no-browser` after its own git fetch (the
    scripts never run git) and opens the app itself. Its proxy sends `Host: 127.0.0.1:N`, which Vite
    and the helper's Host check accept.

Notifications: the page has "Show notifications"; "Picture reacts to notifications" and a status line
("Off", "Waiting for HomeBase" or "Connected") fold away with it (see
[notifications.md](notifications.md)). The page leaves the list while the app cannot reach HomeBase
(`notifyAvailable` false).
`app.ts` creates the `NotifyController`, the notice toast and the reactions.

Sound (0.7.0): Reactions has "Sound level", "Match pace" (1.5.0, see [match-pace.md](match-pace.md)) and "Sound frequency"
switches after Keyboard, and a status line under them: "Not available on this system", "Needs System Audio Recording
permission", "Needs Xcode command line tools", "Paused at Low quality", "Listening", "Starting" or
"Off". Without audio from the helper the three switches are disabled and greyed. The status "wanted" check
is `wantsStream` (Sound level, Match pace, Sound frequency or any of the four colour switches below). The Object
and Background groups each have "Sound pulse" and "Sound hue" switches right after Breathe and
Rainbow (accessible names "Sound pulse object colour", "Sound hue object colour", and the same for
background colour). They are disabled and greyed, with the reason as the title, in the same cases
as the Reactions sound switches. They do not show the Colour speed slider, which stays tied to
Breathe and Rainbow. The Object group switches hide with the object.

Sound sensitivity (0.9.0): Reactions has a "Sound sensitivity" slider right after Sound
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
controls are disabled and greyed with the title "Sound is paused at Low quality": Sound level, Match
pace, Sound frequency, the four per-layer switches, and the global and the two per-layer sensitivity sliders.
One subscription decides it together with the missing-helper reason (which comes first). It is
display only; saved values are untouched and show again when Low ends. `app.ts` creates
the `SoundController`, hands it to the frame loop and sets `setBeatsEnabled` from `soundFrequency`.

## Outside calls

None.

## Rules and invariants

The page order is that of [PRD 5.1](../PRD.md#51-layout-and-menu). Performance holds "Quality" (a
segmented control on one row; Ultra and Very high are disabled off mains), "Enchant, Liquid and Stardust at 60 fps"
(Very high and Ultra only) and the CPU and Memory figures. The footer has the `wake-pill` switch ("Screen
awake", "Screen can sleep" or "Screen awake unavailable"; see
[wake-lock-and-fullscreen.md](wake-lock-and-fullscreen.md)), the `update-pill` (see
[updates.md](updates.md); in a build that cannot update, a click shows the `#update-notice` line) and
the version. It stands at the bottom of Home and under the side list in Customise. The update and
what's-new dialogs sit inside the menu element so a click in them does not close the panel. Closed
panel controls are not focusable.
While the object is hidden its controls (picker, Size, the Object halves with the direction control, Swivel, Wheel and Floating) are not focusable. The view and the page are runtime state and are not saved. The panel header and its separator stay pinned at the top (0.10.0): `.panel` is a flex column with `overflow: hidden` and only the `div.panel-scroll` below them scrolls (the views and the bottom block, scrollbar at the panel's edge) when the window is short. The background stays full window when the object moves. Icon
buttons have accessible names. With reduce motion on, skip the panel transition, swap views instantly, move the object without a transition, keep the logo still, and start the object, the background and the colour stopped as in [TECH_SPEC section
10](../TECH_SPEC.md#10-front-end). The object is placed from CSS pixels; `size` changes move it
without a transition.

## Tests

Present ([looks.spec.ts](../../e2e/looks.spec.ts), [app-shell.spec.ts](../../e2e/app-shell.spec.ts)):
Home shows the cards and the active one follows a click, saving a preset (both choices, Escape, a
duplicate name, restore), Random and no confirmation text, deleting a starter and all presets, the
live hover on a card, the bubble position, a dragged segmented control, the hover try and its
restore, the page list and its order, Escape from Customise, Home on every open, and the card
growing and shrinking (also pressed quickly, closed midway, and with reduce motion). Planned beyond
that: the effect tiles' disabled states, the colour layer selector, motion sliders including the Low
hold, object position open and closed, reduced motion and auto-hide.
Planned (notifications): the group's switches and status line, the collapse going inert. Not written yet.

Planned (sound): the switches disabled with each reason, the status line, the four per-layer
sound colour switches (disabled and named), the stream opening only while needed. Not written yet.

## Known gaps and decisions

- Assumption: where the object at the chosen size does not fit the uncovered area, it is shrunk to
  fit while the panel is open. The saved size does not change.
- The object direction control sits in Motion, Object half, and the background Direction control in Motion, Background half; the cube's Swivel and the shapes' Wheel are tiles in Effects, Object half (1.0.4, 1.1.0). None is in Look.
- A window so narrow that the panel leaves almost no uncovered area is not designed for.
- Assumption: the header logo is not controlled by the motion sliders. It is the triangle from
  `packages/geometry`, drawn as inline SVG with a CSS spin, so it needs no second graphics context.
- Decision: the object's radius at size 1 is 30% of the window's shorter side, and it keeps a 24 px
  margin from the panel and the window edge.
- Decision: the size slider step is 0.05.
- Auto-hide does not fade the button while it has keyboard focus.
