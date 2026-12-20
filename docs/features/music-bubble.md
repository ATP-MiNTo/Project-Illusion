# Music bubble

Status: Built. PRD: [5.8](../PRD.md#58-music-bubble). Spec: [9](../TECH_SPEC.md#9-system-helper-api), [10](../TECH_SPEC.md#10-front-end). Related: [system-helper.md](system-helper.md), [app-shell.md](app-shell.md), [settings.md](settings.md).

## Purpose

A small pill on the page that shows the song now playing on the computer and controls it:
previous, play or pause, next.

## Data model

Saved settings: `showBubble` (true), `bubbleAutoHide` (false), `bubblePosition` (`topLeft`,
`topCentre`, `topRight`, `bottomLeft`, `bottomCentre`, `bottomRight`; default `bottomRight`). Runtime, never
saved, in [state.ts](../../apps/web/src/store/state.ts): `mediaAvailable`, `mediaActive`,
`mediaPlaying`, `mediaTitle`, `mediaArtist`, `mediaApp`, `mediaPosition`, `mediaDuration`,
`mediaCanSeek`. The response shape is in [TECH_SPEC 9](../TECH_SPEC.md#9-system-helper-api).

## Code map

- [media-state.ts](../../apps/web/src/media/media-state.ts): the snapshot type and field-by-field
  validation of the response.
- [media-poller.ts](../../apps/web/src/media/media-poller.ts): `GET /api/media` every 2 s (backing off after failures, see below) while the
  tab is visible and the bubble is on; never overlapping.
- [media-controller.ts](../../apps/web/src/media/media-controller.ts): the commands and the Previous
  and Next logic; one command at a time.
- [music-bubble.ts](../../apps/web/src/app/music-bubble.ts): the DOM, driven by store changes;
  `setFreeLeft(px, slide)` sets the `--free-left` CSS variable.
- [layout.ts](../../apps/web/src/app/layout.ts): `freeLeft`, the left edge of the free area, shared
  with the object's placement. [app.ts](../../apps/web/src/app/app.ts) feeds it from `updatePlacement`.
- [auto-hide.ts](../../apps/web/src/app/auto-hide.ts) (shared with the menu button),
  [panel.ts](../../apps/web/src/app/panel.ts) (the Music group), [dom.ts](../../apps/web/src/app/dom.ts)
  (play, pause and skip icons), [styles.css](../../apps/web/src/app/styles.css).

## Key flows

1. Start: with Show on, the poller asks the helper for the state; the result goes to the store.
2. The bubble shows when Show is on, the helper says `available` and `active`. It hides when any of
   them stops being true. No title known: it shrinks to the three buttons.
3. Previous: more than 3 s in and the player can seek: restart the song and remember the press time;
   a second press within 5 s goes to the previous song. At 3 s or less, an unknown position or no
   seeking: previous song.
4. Next: send `next`; if the player was paused, then send `play`.
5. Play or pause: `toggle`. After every command the page asks for a fresh state at once. Clicks
   during a command are ignored.
6. Auto-hide: with it on, the bubble fades after 3 s without pointer movement or a key press and
   returns on movement, a key press or focus inside it, or when a song starts. It does not fade while
   it has keyboard focus.
7. Position: the picker (0.28.0) is a rectangle as wide as the pane (16:9, at most 140 px high) that stands for the screen with six small squares (Top left, Top centre, Top right; Bottom left, Bottom
   centre, Bottom right) that the person picks: a `radiogroup` "Position" of six `radio` buttons (`aria-checked`, `aria-label` "Top left" and so on, roving tabindex, arrow keys move and choose, Home and End go to the ends), the chosen square filled with the accent; the label row has "Position" on the left and the media status (`role="status"`, e.g. "Playing from www.youtube.com", ellipsis when long; hidden in the settings window) on the right; `position-picker.ts`, the same in the menu and in the settings window. The bubble follows the panel like the object: while the panel is open,
   left positions sit at the left edge of the free area (panel right edge plus 24 px) and centre
   positions are centred in it; right positions do not move. Closed: top left beside the menu
   button (68 px), bottom left at 20 px, centres at the window centre. `updatePlacement` in
   `app.ts` (panel toggle, resize, size and object changes) reads the panel edge once and passes
   it to the bubble, which sets `--free-left` (0 when closed); CSS `calc` does the rest. The left
   edge glides over 320 ms with the object's easing, only on a panel toggle (the `is-sliding`
   class), never on resize or under reduced motion.
8. The title and artist read "Title – Artist" (a margin before the dash).
9. (The desktop app does the media session in-process on Windows, in one worker thread with no
   PowerShell child, and on macOS through `/usr/bin/pgrep` and `/usr/bin/osascript` with fixed
   scripts, one shared round at most every 2 s with no long-lived process, for Spotify, Music and
   YouTube Music in Google Chrome; see [desktop-app.md](desktop-app.md).) YouTube Music in Chrome
   shows as "YouTube Music" and needs Chrome's View, Developer, Allow JavaScript from Apple Events
   for the controls and the progress; without it the title is the tab's and there is no seeking
   or progress. On Windows the helper cleans the app id for the status line: the part after `!` unless it is
   "App", else the part before it; then a package publisher suffix (`_<13 characters>`), a
   Chromium app hash (`-<8 hex>`) and `.exe` are dropped. "music.youtube.com-5929F88E_vezhnr0wkvrcy!App"
   shows as "music.youtube.com".
10. In background mode (the wallpaper) the bubble is never made. The settings window's Music page shows a yellow note on the title row, "The music bubble shows only in window mode." (`role="status"`), while `appMode` is `background`; it follows the store with no polling and is empty in window mode and on other pages.
11. The Music group (the Sound section of the Customise studio, since 0.27.0) has the Show switch as a normal row below its heading (0.28.0: the text "Show music bubble" on the left, the switch on the right, in the studio and on the settings window's Music page; before, the switch sat alone with a hidden label). Below it, in a collapsing block, are the status line (first, under the Show row, since 0.28.0: "Music info is not available on this system.",
   "Nothing playing", "Playing from <app>" or "Playing" when no app name is known. While Show is off the block folds away (the same
   `collapse` as the Object picker) and is `inert`, so its controls leave the tab order.

## Outside calls

Only the local helper: `GET /api/media` and `POST /api/media/<action>`, both with the header
`X-Illusion-Client: 1`, `credentials: 'omit'` and `cache: 'no-store'`, and no body.

## Rules and invariants

No per-frame work and no allocation in the frame loop: the bubble changes only on store changes and
only when a value changed. Title, artist and app are set with `textContent` only. The poller never
runs while the tab is hidden or Show is off, and never overlaps itself. A failed reading (a network
error, a status that is not ok, or the 4 s timeout) backs the next wait off: 2 s, 4 s, 8 s, 16 s and
then 30 s at most; the first good reading puts it back to 2 s. A reading asked for after a command
still waits only for the one in flight. The bubble carries
`data-menu`, so key presses on its buttons are not keyboard reactions. Buttons are real buttons with
accessible names ("Previous", "Play" or "Pause", "Next"). Reduced motion removes the fade
and the slide transitions. Colours come from the existing CSS variables. The bubble is a group of four elements at
most; the text is one line with an ellipsis and never scrolls.

## Tests

Planned: unit tests for response validation, the Previous and Next logic and the poller's chaining
and visibility rules, and the backoff and its reset. Playwright with a fake media helper for the states, the labels, the three
buttons and their calls, positions, auto-hide, the collapsed controls and the status line. Security
tests of the helper side are in [system-helper.md](system-helper.md). Tests are not written yet
(deferred by the owner).

## Known gaps and decisions

- The bubble has not been seen playing real media: this was built on Linux, where the helper reports
  `available: false`. Verify on macOS and Windows. The desktop app's macOS media control
  ([media/macos.rs](../../src-tauri/src/media/macos.rs)) is unit tested with a fake runner but has
  not been run against Spotify, Music or YouTube Music in Chrome on a Mac. The Chrome scripts
  (the filtered tab query, `execute javascript`, the `video` and media session reads, the `.next-button` and
  `.previous-button` clicks, and whether `play()` is allowed without a user gesture) are unverified.
- On macOS the first `osascript` run for Spotify, Music or Chrome triggers the Automation prompt ("Project
  Illusion wants to control ..."). Each run is killed after 4 s, so if the prompt is not answered
  in time it may close and appear again on the next read. This is unverified on a Mac and is the
  first thing to check. If it happens, the fix is a longer timeout for the state script only.
- Decision: the artist shows after the title only when it fits; this is done with a clipped
  second line, so no measuring code runs.
- Decision: clicking the bubble while the panel is open closes the panel (the bubble is outside the
  menu).
- No seek bar, no volume, no album art, no choice of player: the helper controls one player at a
  time: the first that is playing, otherwise the first one open.
