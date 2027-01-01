# Changelog

All notable changes to Project Illusion are listed here, newest first.

Versioning: [semver](https://semver.org/). The version lives in the `VERSION` file at the repo
root. Every merged change bumps `VERSION` and adds a dated entry for that version. There is no
"Unreleased" section. A feature raises the minor number, a fix, docs or chore change the patch
number, and a breaking change (settings, stored data or the HomeBase contract no longer
compatible) the major number.

## [1.6.1] - 2027-01-01

### Fixed

- Updates: when a newer version is released after one was already found or downloaded, the app now
  offers the newest one instead of staying on the old one. It looks again at the daily check, when
  you open the update window and before "Update now" or "Update on next start" downloads.

## [1.6.0] - 2027-01-01

### Added

- Your objects: a button right of the eye under Customise, Look, Shape imports `.glb` 3D models,
  each becoming an object after the built-in ones: up to 12, with 600,000 triangles together. Each
  file is read by the app's own strict reader, which refuses fake, damaged, linked, compressed or
  oversized files (32 MB, 200,000 triangles) and files with hidden extra data, and says why. A good
  file is added only on Save, under a name suggested from the file name. Right-click a model's tile
  (or press the Menu key or Shift+F10) to rename or delete it. Only the shapes and names are kept,
  on this computer; nothing is fetched or sent. Liquid and Stardust work on them.

### Fixed

- Tests: the browser checks that timed out on a slow CI machine use a fixed quality, a smaller
  window and longer limits.

## [1.5.1] - 2026-12-29

### Fixed

- Windows, background mode: pressing Alt+Tab no longer slows the wallpaper down while part of the
  desktop is still visible. Start, Search, Task View and the other Windows panels do not slow it
  either. It now slows only when windows hide the whole desktop of the main screen, one window or
  several together.

### Changed

- "Slow down when windows cover the desktop" is now gradual. The desktop must stay covered for 2
  seconds, so quickly opening and closing an app changes nothing; the frame rate then eases down
  over 2 seconds and comes back over 1 second.

## [1.5.0] - 2026-12-29

### Added

- Match pace, a new tile under Customise, Effects, Reactions, off by default. Slow music moves the
  object and the background below their slider speed and fast music above it, from 0.6x to 1.5x. It
  works on its own or with any other sound effect, and presets save it.

### Changed

- In background mode, Customise, Effects, Reactions no longer shows the Cursor and Keyboard tiles,
  as the wallpaper ignores both. Saved values and presets are unchanged.

## [1.4.2] - 2026-12-29

### Fixed

- Turning the volume up or down no longer changes how fast the background moves.

### Changed

- Sound level now changes only the strength of each look. The Hypnotic tunnel's ring edges glow, Moire
  rings brighten at the crossings, the Cafe wall gets brighter tiles and thicker mortar, Zollner
  hatches grow and the Fraser dashes tilt more and thicken.
- With Enchant, the Deep tunnel's rims glow, the Stardust sea's waves grow taller and brighter and the
  Black hole brightens more. The Warped grid, Op-art waves, Scintillating grid and Gravity sheet are
  as before.
- The menu now grows and shrinks smoothly between Home and Customise.

## [1.4.1] - 2026-12-28

### Fixed

- The eye button that hides the object is back beside the Shape heading. The new menu in 1.3.0 had
  removed it by mistake. It replaces the "Hide the object" switch.

### Changed

- On the Motion page the direction control sits right under "Settings for", above the motion slider,
  for both the object and the background.
- In the "Settings file" row "Import…" now comes before "Export".
- The rows on Motion and Effects no longer move when "Settings for" changes between Object and
  Background.

## [1.4.0] - 2026-12-28

### Added

- Enchant for the Fraser spiral: a black hole over dark water, with drops that rise into the ring, a
  space ripple, the shape's aura (trailing behind it as it turns, lagging behind its float,
  circling the cube as it swivels and evaporating all round while it stands), ripples behind the
  cursor and the shape mirrored on the water.
- An "Aura" switch in Object effects, on by default.
- A "Reflection" slider for how strongly the black hole mirrors the shape.

### Changed

- The quality level "Max" is now called "Very high". Saved settings keep working.
- A saved look with the Fraser spiral and Enchant on now shows the black hole at High and above.

## [1.3.1] - 2026-12-28

### Changed

- The Screens section is hidden when only one monitor is connected.
- A line separates the Music bubble section from the settings above it.

### Fixed

- The picture no longer flashes black when the quality level changes or the window is resized.

## [1.3.0] - 2026-12-28

### Added

- A floating settings overlay in the desktop app, opened by a shortcut (Ctrl+Alt+I) that can be
  recorded, reset or turned off.
- One menu with the same pages in Customise, the settings window and the overlay.
- Presets can save every setting; a dialog lists what will be saved.
- A screen's number is shown on that screen when it is picked under Background mode.
- The screen stays awake in background mode while "Screen awake" is on.

### Changed

- Short choices are segmented controls that can be dragged; the object picker is a grid.
- Choosing Max or Ultra turns 60 fps for Enchant, Liquid and Stardust on; High and below use 30.
- The system is read every 15 s.

### Removed

- The update interval setting and the "Start in" and "Start hidden" options.

## [1.2.1] - 2026-12-25

### Fixed

- The "Cancel update" countdown button in the update dialog turns red on hover again.

## [1.2.0] - 2026-12-25

### Added

- "Enchant", a background effect in Effects: Hypnotic tunnel, Warped grid and Op-art waves are drawn
  in depth with their own glow (Deep tunnel, Gravity sheet and Stardust sea). They answer to the
  cursor, keys, sound and Direction, and the object sits over them.
- Two finishes for every shape, in Effects: Liquid (watery reflections) and Stardust (the shape made
  of flowing particles that now and then dissolves and re-forms). One at a time.
- A "Dust" slider for Stardust at Ultra: fewer, larger particles to more, finer ones.
- "Enchant, Liquid and Stardust at 60 fps" in Performance, for Max and Ultra. Off by default.

### Changed

- The Mobius strip no longer has a ball.
- Enchant and the finishes run at 30 fps. High draws a lighter version; Medium and Low show the plain
  background and shape, and your choice is kept.
- Frames of a covered wallpaper no longer count against Auto quality.
- The saved settings and presets gain `enchant`, `finish` and `dustDetail`; settings also gain
  `richFps`. Older saves and files load unchanged.

## [1.1.0] - 2026-12-20

### Added

- Wheel: a new Effects tile (Object, right after Swivel) turns the wheel shapes (triangle, square,
  pentagon) on or off, like the cube's. On by default, so nothing changes until you turn it off. It
  is the new saved setting `wheelSpin`, part of a look.
- Opacity: in the desktop app's settings window, General has a Window group with an "Opacity"
  slider (25 to 100%, in steps of 5, the percent shown) while the app is in background mode. Below
  100% the desktop shows through the window; text, tiles and buttons stay solid. It is saved in
  `app.json` as `seeThrough` (100 minus the opacity) and set with `POST /api/app/see-through/<n>`.
  The window fades to the new look when the mode changes, and follows the slider at once while it
  is dragged. A tick marks 85% on the track, and a yellow line "Below 85%, text may be harder to
  read." shows while the value is below it.

### Changed

- The cube's Spin tile is now "Swivel" (the stored setting is still `cubeSpin`).
- The object direction button is named "Swivel" for the cube and "Wheel" for the wheel shapes, and
  is off while the object's own switch is off.
- The desktop app's settings window is built clear (`transparent`) on Windows and macOS; the macOS
  build turns on Tauri's `macos-private-api` feature for it. It is opaque at 0%.

## [1.0.4] - 2026-12-20

### Changed

- Spin is a tile in Effects (Object, right after Floating), shown for the cube only.
- Rotation and the background Direction both sit on the Motion page, each in its layer's half.
- Scene keeps only the background picker.
- The object direction button is named "Spin direction" for the cube ("Left to right" or "Right to left") and "Rotation" for the shapes ("Clockwise" or "Counter-clockwise").

## [1.0.3] - 2026-12-20

### Fixed

- The Shape and Scene tiles in the settings window no longer stay empty black boxes (seen in the
  desktop app on Windows) when the window's canvases lose their pictures. The tile canvases are now
  CPU-backed, a tile is drawn again after a lost canvas or a restored graphics context, and the
  Look and Presets pages redraw their tiles when shown or when the window gets focus again. A
  renderer that failed to start is tried again on the next request.

## [1.0.2] - 2026-12-20

### Fixed

- The cube's Spin switch and the spin direction (Rotation) are back on the Motion page, in the
  Object half, right under the Motion slider. Rotation no longer sits in Scene and Spin no longer
  sits in Shape. Spin on the cube still enables Rotation ("Left to right" or "Right to left").

## [1.0.1] - 2026-12-20

### Fixed

- The desktop app's update tests use a fake release above any real version, so they pass from
  1.0.0 on. No change in behaviour.

## [1.0.0] - 2026-12-20

### Changed

- First stable release. No changes in behaviour since 0.28.0: the version leaves `0.x`, and from
  now on a breaking change raises the major number.

## [0.28.0] - 2026-12-20

### Added

- Update from the browser build: the update pill pulls the latest `main` (`POST /api/update/pull`,
  fixed `git` commands, fast-forward only, on a clean `main` checkout) and shows the result. Restart
  `pnpm start` to use it.
- An About page link to github.com/ATP-MiNTo/Project-Illusion. In the desktop app it opens in the
  system browser; it is the only outside address the app opens.
- Any preset can be deleted, the four built-in ones too, with a small x on its Home card. It asks
  first, and deleted presets never come back, also after an update.
- Preset cards on Home play live when you point at them or focus them, and show rainbow layers.
  Not with reduced motion.
- "Save as new preset" in the Customise header. It asks for a name in a row under the header,
  applies nothing and is greyed out while the look matches a saved preset.
- A new Advanced section in Customise (app mode, performance, notifications), and a gear button
  beside "Customise…" on Home that opens it.
- A Strength slider in Home's quick changes.
- The music bubble Position is picked on a screen with six squares (arrow keys, Home and End work).
- A yellow note on the settings Music page in background mode: the music bubble shows only in
  window mode.

### Changed

- "Looks" is now "Presets", "Surprise me" is "Random" and "Sound" is "Music bubble". The tray menu
  and tooltip, the settings brand and window title, the welcome, and the screensaver and settings
  messages say "Project Illusion" instead of "Illusion".
- Customise header: close on the left, the title, then "Back" and "Save as new preset".
- Floating is an effect tile in Customise > Effects (Object half). The hide-object eye sits on the
  Shape heading.
- Home's quick changes are Calm ↔ Lively, Colour and Strength; Size stays in Customise.
- Hue and Colour are never greyed by Rainbow: moving them (or picking a swatch) turns that Rainbow
  off. Home's Colour slider is hidden while both rainbows are on.
- The sound sensitivity slider shows only while Sound level or Sound frequency is on.
- Settings window: Presets come before Look in the nav; the footer sits at the bottom of the side
  column in two rows; Export and Import share one row; "Your data" is one row; the Presets page lists
  "Your presets" first; Auto-hide menu button is above App mode; the Screens picture is greyed
  out when only one screen is found.
- Picker thumbnails are sharp on a 2x screen and show a scaled-down piece of the screen.
- The delete confirmations are reworded: the preset one says the current look will stay as-is, and
  Delete data lists what happens as bullet points.
- The glitch text of the brand name is a smooth colour wave from left to right, then rests.
- The welcome has two steps in the browser build (there is no mode to choose); the desktop app
  keeps three.

### Removed

- The App view and its gear in the Home header; the settings are in Customise > Advanced.
- The "Applied" and "Surprise!" lines on Home.
- "Show the welcome again" and the version line on the About page.
- The "Always paused while the screen is locked." and "Only one screen found..." notes.

### Fixed

- Wallpaper and screensaver windows cover the whole screen: they are built without the window
  shadow, which made Windows inset the picture and leave a gap at the edges and the bottom.
- The page reads the update state at start even when no check is due, so the update pill is right
  from the start.
- Deleting a preset reads the saved list again first, so a preset saved in the other window is kept.
- The settings window's CPU and Memory figures show readings.
- The "Show music bubble" switch is a normal row with its label, not alone under the text.

## [0.27.0] - 2026-12-19

### Added

- A Looks home for the menu. Opening the menu now lands on Home: a grid of your saved looks (the
  four starters until you save one), a "Surprise me" button, "Save as a look" with an inline name
  field, and three quick sliders (Calm ↔ Lively, Colour, Size). A click on a card applies the look.
- A Customise studio, opened from Home: Shape, Scene, Colour, Motion, Effects, Reactions and Sound,
  one section at a time, with a back button. The effects and reactions are picture tiles. Pointing at
  one (or focusing it with the keyboard) tries it on the scene and a click keeps it; leaving puts it
  back. A touch tap just toggles. The Sound tiles never try.
- An App view, opened with the gear on Home: app mode, quality, update interval, notifications,
  the auto-hide and daily-check switches, All settings and the CPU and memory figures.
- Playwright checks for Home, saving a look, Surprise me, the hover try and the studio
  (`e2e/looks.spec.ts`).

### Changed

- The two menu pages and their chevron are gone, replaced by the three views. The settings window
  still shows every control, grouped as before (Look, Motion, Music, Notifications, Performance,
  General).
- The picker thumbnails are drawn when their studio section first shows, not when the menu opens.
- The Home and Presets page share one module for the look list, applying a look and saving one
  (`app/looks.ts`). The looks storage format is unchanged.
- The feature docs, the PRD and the tech spec describe the new menu.

## [0.26.1] - 2026-12-19

### Added

- A first set of Playwright acceptance checks in `e2e/` (`pnpm e2e`): start-up and the menu, the
  pickers and the Spin switch, White dwarf and Gravity on every object, the welcome, the settings
  window, the helper guard's answers, and a fake helper for the music bubble and the greyed Max on
  battery.
- A CI `e2e` job that installs Chromium, runs the checks and keeps the report only on failure.
- `PLAYWRIGHT_CHROMIUM_EXECUTABLE`, an optional variable that points the checks at an installed
  Chromium.

### Changed

- The testing, tech spec, architecture and CLAUDE.md notes say the Playwright checks exist; the
  Vitest version in the tech spec now matches `package.json` (5.1.2).

## [0.26.0] - 2026-12-19

### Added

- A screensaver mode for the desktop app on Windows and macOS. After the computer has been idle for
  1, 5, 10, 15 or 30 minutes, Illusion covers the main screen, full screen, and closes at the first
  key press or mouse move. It works in both window and background mode, and is off by default.
- A "Screensaver" page in the settings window: the on switch, how long to wait, which look to show
  (the current one or one of your presets), and a Preview button.
- It does not open over a full-screen app or a locked session, and it never keeps the computer
  awake, so your own sleep and lock settings still apply.

### Changed

- While the screensaver shows, the wallpaper and the window pause, and the other screens' wallpaper
  windows are hidden.
- `GET /api/app` and its state lines gain the screensaver fields, and the app's one small file gains
  a `saver` entry.

### Notes

- Only the main screen is covered. It is not registered as a system screensaver.
- Not tried on a real Windows or macOS machine yet.

## [0.25.0] - 2026-12-19

### Added

- Background mode now draws on every screen. The main screen keeps the wallpaper as before; each
  other screen shows the same look (the default), the look of one of your presets, or nothing. A
  preset's look is only shown there, and never changes your settings.
- A "Screens" group on the Background page of the settings window: a picture of your screens, a
  "Screen N shows" choice for each one but the main screen, and, on Windows with more than one
  screen, "Span one scene across all screens".
- The choices are kept per screen (told apart by the monitor's name and size) in the app's one small
  file, so a screen that is unplugged and plugged back in keeps its choice. Plugging in or removing
  a monitor puts the wallpaper windows right within a couple of seconds.
- New app routes: `POST /api/app/screen/<1 to 7>/same`, `/nothing` and `/look/<id>`, and
  `POST /api/app/span/on` and `/off`. `GET /api/app` lists the screens, `span` and `canSpan`.

### Changed

- The other screens' windows only draw: they open no app stream, update check, notice stream, sound
  capture or system reading, and they hide while the main wallpaper is paused, locked or covered by
  a full-screen app.
- Auto quality on the wallpaper stops at High with one or two screens drawn and at Medium with three
  or more. The quality governor takes a level to stop at (`setCap`) instead of a yes or no.
- `app.json` gains `screens` and `span` (each with its own default, so an older file keeps working).
- The background mode doc names the saved-choices functions correctly (`read_prefs` and `write_prefs`).

## [0.24.0] - 2026-12-19

### Added

- Presets: a new Presets page in the settings window (after Look). A preset is a saved look: the two
  shapes, the two colours, the motion, the colour animation, the reactions and sound effects, the
  shape effects and the size (32 settings; quality, notices, updates and the other global settings are
  never part of one). Save the current look under a name (up to 24, 40 characters, a repeated name
  gets " (2)"), click a card to apply it in one saved change, and use the "…" menu to Rename, Update
  from the current look, Duplicate or Delete. The card of the look that matches the settings shows a
  check. Each card is drawn from its own look, with its own colours.
- Four starter presets (Graphite, Night calm, Focus, Sunday), the same four looks the welcome offers.
  They are shown until the first save and are never written by themselves, so they do not hide a
  first run.
- Reset has a new unticked box, "Also delete my presets".

### Changed

- Settings export is now version 2 and includes the presets. A version 1 file (0.23.0) still
  imports, as settings only, and leaves the presets alone; a version 2 file replaces both after a
  confirmation.
- `askConfirm` can show one tick box and resolves to the answer and the box.
- The welcome's four looks now come from the schema package (`STARTER_LOOKS`), shared with the
  Presets page.
- New feature doc `presets.md`; the settings, welcome and background mode docs and the architecture
  index describe the new files and rules. Presets are picked in the settings window only; there is
  no tray submenu (an owner decision).

### Fixed

- The tray's Next object and Next background did nothing in window mode, because only the wallpaper
  opened the app stream. The main window now opens it in both modes (the settings window never does).

## [0.23.0] - 2026-12-19

### Added

- Start at sign-in (Windows and macOS): a switch in the settings window's new Startup group. The
  system's own entry is used (the Windows Run value `Project Illusion`, which the uninstaller
  removes, or a macOS LaunchAgent), and the app reads it back every time.
- Where the app starts: Last used, Window or Background, and an option to keep the window hidden when
  the system starts the app at sign-in. The tray gets "Show Illusion" in window mode.
- Settings export, import and reset (General page). Export saves `illusion-settings.json` in the
  Downloads folder, import checks the whole file strictly and asks before replacing the settings, and
  reset asks first and can export first.
- "Delete data…" in the About page: removes the settings and the app's saved data and quits, so the
  next start is like a new install.
- A box in the Windows installer's uninstaller: "Also delete my settings, presets and saved data"
  (unticked by default).
- A first-run welcome: how to run Illusion, four starting looks, and the tray and start at sign-in.
  It shows once; "Show the welcome again" is in the About page.
- New routes `POST /api/app/autostart/on` and `/off`, `/start-in/last`, `/window` and
  `/background`, `/start-hidden/on` and `/off` and `/delete-data`, and four more fields in
  `GET /api/app`. The Node helper answers 404 for the routes.

### Changed

- `app.json` also keeps `startIn` and `startHidden`; an older file with only `mode` keeps working.
- The desktop app allows one download, the settings export (a `blob:` link of its own page, saved in
  Downloads, never overwriting a file).
- New feature doc `welcome.md`; the desktop app, background mode, settings, app shell, system helper
  and testing docs and CLAUDE.md describe the new files, routes and rules.

## [0.22.1] - 2026-12-19

### Added

- Vitest unit tests for the four pure packages (`schema`, `geometry`, `quality`, `colour`), next
  to the code, with `pnpm test` and `pnpm test:coverage`.
- A 90% line coverage gate on `packages/*`, for all packages together and for each package alone.
- `pnpm test:coverage` in the CI `checks` job.

### Changed

- `pnpm check` runs the coverage gate after lint.
- The testing docs, CLAUDE.md and the quality, colour, settings and objects docs describe the
  Vitest tests that now exist.

## [0.22.0] - 2026-12-19

### Added

- The automatic update check runs at 03:00 in the computer's local time, whatever the time zone,
  and follows daylight saving changes. If the app was closed or asleep at 03:00, the check runs
  once when the app starts instead, and not again until the next 03:00.

### Changed

- Only the main window or the wallpaper runs the automatic check. The settings window reads the
  update state and runs manual checks only.
- The "Check for updates daily" setting controls the 03:00 check. The footer pill and the tray
  still check by hand.
- The time of the last answered check is kept in a second `localStorage` key beside the settings
  entry. A failed automatic check is not recorded and is not retried for 30 minutes.

## [0.21.0] - 2026-12-19

### Added

- Background mode (desktop app, Windows and macOS). The app has two modes: Window (the default,
  exactly as before) and Background, where the illusion draws behind the desktop icons as a live
  wallpaper on the primary monitor. The mode is saved in `<app data>/app.json` (a fifth small file)
  and kept across starts; Linux always runs in window mode. Switch it from the tray menu, the
  panel's new "App mode" row or the settings window.
- On Windows the wallpaper window is attached to the desktop with the `Progman` `0x052C` message
  and `SetParent`: before Windows 11 24H2 under the `WorkerW` that follows `SHELLDLL_DefView`, from
  24H2 as a child of `Progman` between the icons and the wallpaper layer. The layout is decided from
  the windows that exist, and the attach is repeated after an Explorer restart. On macOS the window
  is set to the desktop level on all Spaces, ignores the mouse, and the app drops its Dock icon.
- A tray icon (the menu bar icon on macOS) in both modes: Open settings, Pause or Resume animation,
  Next object, Next background, Check for updates, Switch to background or window mode and Quit
  Illusion. A left click opens settings. Ctrl+Alt+I also opens settings. A second launch opens
  settings in background mode.
- A settings window (`/?view=settings`) with General, Look, Motion, Background, Music,
  Notifications, Performance and About pages, built from the panel's controls, with no scene, loop,
  sound or notice stream, media or system poller. Closing it hides it. The window-mode panel gets an
  "App mode" row and an "All settings" button in its Menu group (desktop app only).
- Three settings, all on by default: `bgPauseFullscreen` (pause while a full-screen app or game
  runs), `bgPauseBattery` and `bgSlowCovered` (10 fps while windows cover the desktop). The
  wallpaper is always paused while the screen is locked and while the tray's Pause is on.
- In background mode one polling thread (every 2 s) reads the full-screen, locked and covered
  states in-process (Windows: `SHQueryUserNotificationState`, `OpenInputDesktop`, the foreground
  window; macOS: the window list and the session dictionary). No window title is read.
- Routes: `GET /api/app`, `GET /api/app/stream` (state changes and tray commands, one at a time),
  `POST /api/app/mode/window`, `POST /api/app/mode/background` (one in 2 s) and
  `POST /api/app/settings`, all through the ordered page checks. The Node helper answers
  `available: false` and 404 for the rest.
- Crates and features: Tauri's `tray-icon` feature, `tauri-plugin-global-shortcut` (Rust only, no
  capability) and the `windows` features `Win32_System_StationsAndDesktops`, `Win32_UI_Shell` and
  `Win32_UI_WindowsAndMessaging`.
- Rust tests for `app.json`, the mode switch rules, the app stream, the five routes and their
  guard checks, and the pure layout and detection decisions.

### Changed

- Saving a setting now writes only the changed keys, merged into the stored value, and a `storage`
  listener applies a change made in another window of the app without saving it again.
- In the wallpaper the cursor and keyboard reactions are off (the saved switches are unchanged),
  Auto quality never goes above High, and the music bubble, panel, update dialog and fullscreen
  control are not created.
- The frame loop has a second, lower frame cap, and the quality governor can hold Auto at High.
- The picker tiles can be drawn by a renderer that is made when first needed and released when its
  document is hidden (used by the settings window).
- Closing the last window never exits the app on its own (the tray's Quit and the window-mode
  window's close do).

## [0.20.0] - 2026-12-18

### Added

- HomeBase-managed updates (desktop app). When HomeBase starts the app with
  `HOMEBASE_DESKTOP_UPDATE=1` and a loopback hub address, "Update now" works under HomeBase: the app
  saves and verifies the update, asks HomeBase (`POST /hub/v1/self/update`, 202 means yes) to
  stop it and run `Project Illusion --install-update`, and the dialog says "HomeBase restarts the app
  to install the update." If HomeBase says no, the update stays saved and "Restart and update now"
  asks again; once HomeBase has said yes, no second request is sent. "Update on next start" is
  hidden on a managed run, because the next start does not install there.
- Install mode (`--install-update`): no window, server or network. It checks that no other copy is
  open (exit 75), verifies the saved update with the release signature now kept in `pending.json`
  (exit 76 when there is nothing to install or it does not verify), then starts the Windows
  installer (`/P /UPDATE`, from `install.exe` in the update folder) or swaps the macOS `.app` bundle
  in place, and exits 0. Any other failure exits 1.
- The state body has a `homebase` key (true on a managed run).
- Tests for the gating, the hub address and client, the managed install flow, the saved signature,
  the install decision, the single-instance names, the Windows command line and environment, the
  macOS archive checks and swap, and the start-up cleanup.

### Changed

- At start a saved update that is not newer than the running version is removed, with `install.exe`.
- Without `HOMEBASE_DESKTOP_UPDATE=1` nothing changes under HomeBase: the update is shown and the
  page says to quit HomeBase's copy.
- The `src-tauri` crate version is 0.20.0. It now depends on `dirs`, `flate2` and `tar`, and the
  `hyper` client feature.

## [0.19.0] - 2026-12-18

### Added

- A screen-awake switch in the footer: a pill with a dot ("Screen awake", "Screen can sleep" or
  "Screen awake unavailable") that turns the wake lock on and off. The new saved setting
  `screenAwake` defaults to on. The desktop app is told with `POST /api/wake/on` and
  `POST /api/wake/off` (guarded like the other page POST routes), and its macOS power assertion is
  taken only while the window shows and the page wants it.
- An update pill in the footer (desktop app only): "Check for updates" (a manual check that works
  even with the daily check off), "Checking…", "Up to date" and "Couldn't check" (3 s), "Update
  ready" with a soft pulse, "Downloading N%" with a fill, "Updates on next start" and "Installing…".
- Updates now download with progress: `POST /api/update/download` ("Update now") shows a bar with
  the percent, the megabytes and the speed, and ends in a 5 s countdown (with Cancel) that installs
  and restarts. `POST /api/update/defer` ("Update on next start") saves the verified installer to the
  app data folder; at the next start, before the window opens, the app looks the release up again
  and, if it is the same version and the saved file still verifies against the updater key, installs
  it. `POST /api/update/seen` and a "what's new" dialog ("Updated to vX") that shows the merged notes
  once after an update installed itself.
- The state body has the phases `downloading`, `ready` and `deferred` and the keys `mode`,
  `progress` and `whatsNew`. The Node helper answers the new
  update routes as unsupported (409; `seen` gives 204) and the wake routes with `{"held":false}`.
- Tests for each phase transition, the new routes and their guards, progress, the HomeBase refusal,
  the saved update at start, the what's-new marker, the file store, signature verification and the
  assertion following the page's setting.

### Changed

- The update dialog is now titled "Update to vX", has "Later", "Update on next start" and
  "Update now", and only its notes scroll, so the actions always stay in view. It opens by itself
  once for each newly found version and closes on Escape or a click on the backdrop (not during the
  countdown or an install).
- "Check for updates" is now "Check for updates daily" and controls only the automatic check.
- The `src-tauri` crate version is 0.19.0. It now depends on `base64` and `minisign-verify` directly.

### Removed

- "Skip this version" and the `updateSkipped` setting (an old saved value is dropped when the
  settings are read), and the "You have vX" line of the dialog.
- The footer text "Screen awake: on".

## [0.18.0] - 2026-12-18

### Added

- Max is now a real step between High and Ultra. It keeps no frame cap, the native pixel ratio and
  detail 3, and adds 4 samples per pixel for backgrounds, a 4 sample object layer (clamped to the
  card's limit), 512 px shadow and gravity fields, dither and a Mobius strip of 216 by 14 segments.
  Motion blur, the glow and Display P3 stay with Ultra. Auto still starts at Max on mains power.
- The thumbnail tiles are prepared in idle time after start (one tile at a time, programs compiled
  with `compileAsync`, nothing while the tab is hidden), so the first menu open has little to do.

### Changed

- A level change rebuilds the live object whenever the field size or the Mobius segments change
  (High to Max, Max to Ultra), keeps the 512 px baker across Max and Ultra, and swaps the object
  layer when the sample count changes (Max 4, Ultra 8).
- Thumbnails are drawn straight into each tile's own canvas instead of a PNG data URL and an image,
  and queued tiles are drawn only after the panel's opening transition ends.
- Gravity's silhouette is handed to the backgrounds only when Gravity starts to be needed, not on
  every level change.
- The media poller backs off after failed readings (2 s, 4 s, 8 s, up to 30 s) and returns to 2 s on
  the first good one.
- The `src-tauri` crate version is 0.18.0.

### Fixed

- One stalled frame (over 1 s: a shader compile, a long idle gap) no longer counts as overload and
  drops Auto a level.
- A return to the tab during a slow system reading no longer starts a second reading right behind it.
- The quality doc now says what the frame sampler really ignores, and its numbering is fixed.
- The updater overlay test now expects the owner's public key, which main has carried since the key
  was added (it still asserted the placeholder and failed `cargo test`).

## [0.17.0] - 2026-12-17

### Added

- HomeBase desktop mode. `homebase.json` has a `desktop` block (Windows, macOS and Linux paths of the
  installed app), so HomeBase 0.14.0 or later starts the installed desktop app and falls back to the
  `start` command when it is not installed.
- The Linux build installs as `/usr/bin/project-illusion` (`tauri.linux.conf.json`).
- `GET /api/update` has an `installable` field. The desktop app reads `HOMEBASE` and the HomeBase
  token once, before any thread starts, and removes the token from its environment.
- The desktop workflow checks the built bundles: the `.deb` path, an AppImage, an arm64-only macOS
  binary and the Windows setup. The Linux build is blocking.
- README: install steps for Windows, macOS and Linux, and a HomeBase section.

### Changed

- Started by HomeBase, the app shows that an update exists but never installs or restarts itself;
  the update dialog hides "Update and restart" and says to open the app on its own.
- Closing the window quits the app on every system, and SIGTERM or SIGINT (macOS and Linux) quits it
  cleanly.
- The `src-tauri` crate version is 0.17.0.

## [0.16.0] - 2026-12-15

### Changed

- The Notifications section of the panel is hidden when the app cannot connect to HomeBase, and
  shown again once a later check says it can. The saved setting is never changed.
- The `src-tauri` crate version is 0.16.0.

## [0.15.0] - 2026-12-15

### Added

- In-app updates in the desktop app (Windows and macOS Apple Silicon). When a newer release is
  on GitHub, a small "Update" button appears beside the version in the panel footer. It opens a
  dialog that lists every changelog entry between the installed version and the new one, with
  "Update and restart", "Skip this version" and "Later". The app downloads the installer, checks
  its signature against the updater key built into the app, installs it and restarts. The browser
  build shows nothing.
- A "Check for updates" switch (on by default, desktop app only). The page asks for a check at
  start and every 24 hours while it is open, and not at all while the switch is off. "Skip this
  version" is remembered; the button comes back for a newer version.
- Three routes on the desktop server, behind the same ordered page checks as the media routes:
  `GET /api/update` (the cached state, never a fetch), `POST /api/update/check` (one shared fetch,
  refused again for 60 s) and `POST /api/update/install` (only when an update is available). The
  Node helper answers `{"supported":false}`.
- `tauri-plugin-updater` on the Rust side only; the page gets no Tauri IPC. One request type
  leaves the machine: `latest.json` and the installer from this project's GitHub releases. Nothing
  about the user is sent.
- `src-tauri/tauri.updater.conf.json`, a build overlay with the updater settings, and a release
  job in the Desktop workflow that signs the bundles, writes `latest.json` with
  `scripts/release-manifest.mjs` and creates the GitHub release on a `v*` tag.
- Unit tests for the notes parser, the version comparison, the single-flight check, the install
  gate, the guards and the routes.

### Changed

- The `src-tauri` crate version is 0.15.0 (it had stayed at 0.14.0), and its minimum Rust version
  is 1.90, which the updater plugin needs. `pnpm version-check` now also fails unless
  `src-tauri/Cargo.toml` and the `illusion-desktop` entry in `src-tauri/Cargo.lock` equal `VERSION`.
- After an update the new copy retries binding its port every 100 ms for up to 3 s, because the
  old copy may still be exiting.
- Local `pnpm desktop:build` is unchanged and needs no signing key. Release builds pass
  `--config src-tauri/tauri.updater.conf.json`.

## [0.14.1] - 2026-12-14

### Fixed

- The macOS sound meter only sent silence because the audio callback was never attached to the
  capture; it now reacts to the sound. A compile-time check guards the layout that caused it.

## [0.14.0] - 2026-12-14

### Added

- YouTube Music in Google Chrome in the music bubble of the macOS desktop app, shown as "YouTube
  Music". The Rust backend checks `pgrep -x "Google Chrome"` (never launching Chrome), finds the
  first tab whose address starts with `https://music.youtube.com/`, and reads and controls it with
  constant AppleScript and JavaScript through `osascript`: play or pause from the `video` element,
  title and artist from the media session, position and duration, and the next and previous
  buttons. A round is now at most 3 `pgrep` and 3 `osascript` runs, still stopping at the first
  player that plays. Chrome needs View, Developer, Allow JavaScript from Apple Events for the
  controls and the progress; without it the bubble shows the tab title only, with no seeking.
- `GET /api/wake` in the desktop app and the Node helper: a guarded page route (the checks of the
  media state `GET`) that answers exactly `{"held":true|false}`. Unit tests for the route, the
  guard, `WakeHold` and the Chrome scripts, parser and round.

### Changed

- The "Ultra" glitch runs one letter at a time, U, l, t, r, a, then again, instead of on the whole
  word. Each letter has its own short burst, the word keeps one accessible name, and the cycle is
  the letter count times a step (4 s for Ultra). It stays off under reduced motion and while greyed.
- `NSAppleEventsUsageDescription` names Spotify, Music and YouTube Music in Google Chrome. The
  Node helper keeps Spotify and Music only.

### Fixed

- Screen awake on the macOS desktop app: its WKWebView refuses `navigator.wakeLock` ("Permission was
  denied"), so the app now holds an IOKit display-sleep power assertion while its window is visible
  and not minimised, and the footer reads "Screen awake: on (kept by the app)". It is released on
  minimise, hide and exit.

## [0.13.0] - 2026-12-13

### Added

- macOS support in the desktop app (Apple Silicon, `aarch64-apple-darwin`; the Intel target still
  compiles). The music bubble works with Spotify and Music: the Rust server reads and controls them
  through `/usr/bin/pgrep` and `/usr/bin/osascript` with fixed scripts, as one short round shared
  by all requests and cached for 2 s, with no long-lived process and no app launched.
- The sound meter on macOS 14.2 or later runs in the app itself, through a Core Audio process tap
  and a private aggregate device: no Swift, no `swiftc`, no child process and no file. The IO block
  never allocates and never waits; the tap is torn down on every path.
- A macOS bundle: `Info.plist` with the Automation and System Audio Recording usage descriptions,
  an entitlements file, a minimum system version of 11.0 and an ad-hoc signature.
- Unit tests for the `osascript` output parser, the player choice, the script table, the media
  single flight and cache, the Darwin 23.2 gate and the sample mixing.

### Changed

- The `Desktop` workflow's macOS job is now required (it was experimental) and checks the bundle:
  a `.dmg`, `codesign --verify --deep --strict` and both usage descriptions in the built
  `Info.plist`. The `rust` CI job also lints the macOS code from Linux with
  `cargo clippy --target aarch64-apple-darwin`.
- The shared command runner moved from `system/macos.rs` to `macos_exec.rs`.

## [0.12.1] - 2026-12-13

### Changed

- The desktop app is named `Project Illusion.exe`, with publisher and copyright `ATP-MiNTo` in the
  installers and the exe properties, and the MSI upgrade code pinned so upgrades survive a rename.

### Fixed

- Windows clones check out text files with LF line endings, so `pnpm format:check` no longer flags
  every file; `.cmd` stays CRLF.

## [0.12.0] - 2026-12-13

### Added

- A Windows desktop app (Tauri 2) in `src-tauri`: one unsigned `.exe` or `.msi` installs it with a
  Start menu entry, with no Node, pnpm or terminal. The system helper is rewritten in Rust and runs
  inside the app on `127.0.0.1:5173` (`--port N` to change it), serving the built page and every
  helper route with the same checks, limits and bodies. On Windows the system readings, the media
  session and the audio loopback meter run in-process, with no PowerShell child. A second launch
  focuses the open window. macOS and Linux build the same server with CPU, memory and power;
  media and audio report unavailable until a later release.
- `pnpm desktop:dev` and `pnpm desktop:build`, a `rust` CI job (fmt, clippy, tests) and a
  `desktop.yml` workflow that builds the bundles on a `v*` tag or by hand.
- Rust tests for the guard order, the webhook, the envelope, the hub, the audio
  lifecycle, the analyser maths, the parsers and the router.

### Changed

- `pnpm dev`, `pnpm start` and `homebase.json` are unchanged: HomeBase still starts the Node app.

## [0.11.0] - 2026-12-12

### Added

- Quality Ultra, a manual level above Max (mains power only, like Max; on battery it runs High).
  Auto never picks it. It draws the background with 4 samples per pixel, blurs fast backgrounds
  across the frame (above 2x, never with reduced motion), draws the object into a multisampled
  layer (up to 8 samples) with a soft glow round its bright parts, uses 512 px shadow and Gravity
  fields and a finer Mobius strip (288 by 20 segments), adds a fixed dither against banding and
  asks for the Display P3 colour space where the screen and browser have it. The glow is stronger
  with the mid band of the sound, eased over about 0.6 s so it never flashes.
- Linux power is read from `/sys/class/power_supply`, so Max and Ultra can run on Linux. The page
  asks for the high performance graphics card at start when the saved level is Ultra.
- The word "Ultra" in the quality slider has a small glitch effect: a burst of about 0.4 s every
  4 s, off with reduced motion and while Ultra is greyed out.
- The audio meters send a mid band (250 Hz to 4 kHz): lines are now `{"l","b","m","t"}`.

### Changed

- The Ultra object layer is sized to the object (its box plus the shadow and a 48 px glow pad),
  uses 8 bit colour and is reused, so memory is about 64 MB for a 1000 x 1000 px box at 8 samples
  instead of the whole screen. A level without glow skips the glow passes.
- The Windows audio meter sleeps until the next frame (about 60 wakeups a second, not 1000).
- The audio meters send about 60 lines a second instead of 30 (frame 16 ms; the peak decay keeps
  its 10 s half-life). On Windows the meter asks for a 1 ms timer while it runs. The beat detector's
  running mean is now time based, so beats are unchanged.
- The slider skips a greyed Ultra and Max together. The Gravity hint says High, Max and Ultra.
- The white dwarf halo no longer changes the alpha of what it draws over (no change on screen).

## [0.10.2] - 2026-12-12

### Fixed

- A single stray light pixel no longer shows just outside a bar's edge on the impossible triangle
  (and the other impossible shapes) while it turns. The tiny overlap that hides seams between faces
  now bevels sharp corners instead of extending them into a long thin spike.

## [0.10.1] - 2026-12-12

### Fixed

- White dwarf on the Mobius strip no longer shows a large bright blob: its halo is tighter and
  about half as strong, so it matches the cube's glow.
- Gravity with the spinning cube now bends the background smoothly as the cube turns, instead of
  in steps about five times a second. The field is redrawn every frame, but only while Gravity is
  on and the cube turns, and the halo field only while White dwarf is on.
- The silhouette behind the shadow, glow and Gravity field is now drawn antialiased (512 px, up to
  4 samples) before it is blurred, so its edge moves smoothly instead of a whole texel at a time
  and the background bend no longer steps as the cube turns.

### Changed

- Every sound effect is 1.5x stronger: Sound pulse dips deeper (17.5% at silence), Sound hue
  reaches 60 degrees (still at most 60 degrees a second), the pattern speed-up is 2.125x at full
  loudness, and the grid, waves and scintillating loudness terms and the key and beat reactions
  (moire pull, op-art crest, cafe wall slide, sparkle glow, grid ripple) are 1.5x. Zollner flip,
  Fraser kick and the tunnel speed burst are unchanged, because they already sit at the flash
  budget. With the idle motion at 2x and full loudness the tunnel total can exceed 3 rings a
  second, a known issue for the manual flash check.

## [0.10.0] - 2026-12-12

### Added

- A "Sound sensitivity" slider for each layer on page 2, right after its Sound hue switch (saved as
  `soundSensitivityObject` and `soundSensitivityBackground`, 0.25x to 2x, default 1x). It shows
  only while that layer's Sound pulse or Sound hue is on and scales only those two, on top of the
  global slider.
- Zollner lines now use the Direction button to tilt the lines: "Rising" runs from bottom left to
  top right and "Falling" from top left to bottom right, and a change turns the lines smoothly
  through horizontal in under a second. The hatching keeps travelling forward in both.

### Changed

- The Sound sensitivity gain now bends smoothly towards its top instead of stopping at a hard
  ceiling, so loud music above about 1.5x keeps its beats distinct.
- The menu header, its separator and the page row stay in place while the rest of the menu scrolls.
- The moire rings are a third further apart (12 px instead of 9 px), so there are a quarter fewer.
- While quality is Low, every sound control is greyed out with a note, and comes back with its
  saved value when Low ends.
- On page 1, Rainbow now greys out the colour swatches and Hue slider of its layer and moves the
  Colour for choice to the other single layer when it is free. "Both" stays available, and with
  Rainbow on only its Hue slider greys out; the swatches and Strength keep working.

### Fixed

- The spinning cube's shadow is now its real bar outline at the current angle, as at rest, instead
  of a soft ring that darkened the background seen through its hollow openings.
- With White dwarf on, an object no longer draws its dark drop shadow: the shadow fades out as the
  halo fades in, so the glow is no longer pushed off-centre with a dark crescent. The cube's halo
  is now baked from a solid box of the frame's size, so it glows across the openings like the
  Mobius strip's disc instead of being hollow. Gravity still bends round the bars.

## [0.9.0] - 2026-12-12

### Added

- A "Sound sensitivity" slider on page 2, after Sound frequency, from 0.25x to 2x with 1x in the
  middle (default 1x, saved as `soundSensitivity`). It scales the loudness, bass and treble before
  anything reacts, so Sound level, Sound frequency, Sound pulse and Sound hue all follow it.

### Changed

- Thumbnails are redrawn one tile per frame after a colour change, with the old image shown until
  the new one is ready, instead of all at once. Each tile keeps one object or background for the
  session, so shader programs are no longer rebuilt on every redraw and every hover.
- Background colour effects (Breathe, Sound pulse, Sound hue) are worked out once per frame on the
  CPU instead of for every pixel. Only a running Rainbow still shifts the hue per pixel, and it no
  longer converts to HSL there.

### Fixed

- Object thumbnails now follow a change of the background colour; they kept the old backdrop.

## [0.8.1] - 2026-12-10

### Fixed

- The start script no longer stops when pnpm wants to reinstall node_modules and no terminal can
  confirm it, so HomeBase can start the app.

## [0.8.0] - 2026-12-10

### Added

- `homebase.json` so [HomeBase](https://github.com/ATP-MiNTo/Homebase) can list, update and start the
  app (id `illusion`, opened at `http://illusion.localhost:4300`) and deliver notifications to it.
  The README and the app shell doc describe it.
- Notifications. HomeBase can post messages from the apps it runs, such as PRDashboards (`from` in `homebase.json` is `["*"]`, so any app HomeBase runs can send; HomeBase only approves it), (`pr.merged`, `pr.new`, `ticket.moved`,
  `ci.failed`) to `POST /homebase/notify` on the helper. The helper verifies them, cleans the text
  and relays it to the page over `GET /api/notify` (availability) and `GET /api/notify/stream`.
  Messages that arrive more than 10 minutes after they were created are accepted but not shown.
- A notice toast in the top right corner: the sending app, kind, title and body on one line, 8 s, then it fades;
  up to 5 wait; click, Enter, Escape or the close button dismisses it. Red accent for a failed CI run,
  green for a merged pull request. Each notice is announced by a hidden live region.
- Notice reactions: each notice presses the background's key reaction at fixed points (three for a
  merge, two for a failed CI run, one for the others, at least 550 ms apart) through the new `pushNotice` on the input
  source.
- Settings `notifications` and `notificationReactions` (both on), and a Notifications group on page 2
  after Music with a status line ("Off", "Waiting for HomeBase", "Connected").

### Changed

- Security rules: `POST /homebase/notify` is the one route that takes a body (at most 64 KiB). It is
  not a page request and has its own ordered checks: path, Host, method, query, token, no `Origin` or
  `Sec-Fetch-Site`, JSON type, bounded length, rate limit, a bounded timed read, timestamp window and
  an HMAC-SHA256 signature checked before the JSON is parsed. Page requests keep their rules, and
  `/api/notify` joins the page allow-list. The helper's `cleanText` now takes a length cap.

## [0.7.0] - 2026-12-10

### Added

- Sound reactions. The helper listens to what the computer is playing and sends the page numbers
  only (loudness, bass, treble), never the sound. Windows uses WASAPI loopback in a small inline C#
  program inside `audio.ps1`; macOS 14.2 or later uses a Core Audio process tap in `audio-tap.swift`,
  compiled locally on first use (needs the Xcode command line tools; macOS asks once for System
  Audio Recording permission). Other systems report "not available".
- Helper API: `GET /api/audio` (availability) and `GET /api/audio/stream` (about 30 lines a second).
  Both pass the same zero-trust checks as the media endpoints. The capture child runs only while the
  page holds one stream open, one at a time, and stops within 2 s after it closes.
- Page 2 Reactions: "Sound level" and "Sound frequency" switches (new saved settings `soundLevel` and
  `soundFrequency`, both off) and a status line. Sound level speeds up or intensifies each
  background; Sound frequency starts the background's key reaction on a bass beat (at most 2 a
  second; the scintillating grid sparkles on treble peaks instead).
- Sound colour as per-layer switches next to Breathe and Rainbow, for the object and for the
  background (new saved settings `soundPulseObject`, `soundHueObject`, `soundPulseBackground` and
  `soundHueBackground`, all off). "Sound pulse" makes the layer's strength follow the loudness (and
  multiplies with Breathe); "Sound hue" shifts its hue up to 40 degrees, bass warmer and treble
  cooler, at most 60 degrees a second. A Rainbow layer keeps its own hue. They ignore the Colour
  speed, are disabled without audio, and ease back to the base colour when the sound stops.
- Sound pauses while quality is at Low, while the tab is hidden and when the helper cannot capture.

### Changed

- CLAUDE.md Security section and the helper repo-map line describe the audio child and the local
  compile (approved core architecture change). The media request checks are now `checkRequest` and
  also guard the audio paths.

## [0.6.0] - 2026-12-10

### Added

- Music bubble. A small dark pill with the song title, a skip-back button, a play or pause circle and a
  skip-forward button, for the music playing on the computer (Spotify and Music on macOS, any player
  with the media controls on Windows). It is hidden when nothing is playing or the system is not
  supported. Previous restarts a song that is more than 3 s in and goes to the previous song on a
  second press within 5 s; Next starts playing if the player was paused.
- A "Music" group on page 2 with a "Show music bubble" switch at the right of the heading (off folds the rest of the group away), "Auto-hide music bubble" and a Position control
  (top left, top centre, top right, bottom left, bottom centre, bottom right, shown as a 3 by 2 grid;
  default bottom right), and a status line. New saved settings: `showBubble`, `bubbleAutoHide`, `bubblePosition`.
- The bubble moves with the panel like the object: with the panel open, left positions sit at the
  left edge of the free area and centre positions are centred in it, gliding with the panel.
- Helper media API: `GET /api/media` and `POST /api/media/<action>` (play, pause, toggle, next,
  previous, restart). Windows uses one persistent PowerShell child on `media.ps1` that starts on the
  first request and stops after 60 s without requests; macOS uses fixed `osascript` scripts, at most
  one round every 2 s. macOS asks once per app (Spotify, Music) to allow Automation.

### Changed

- The helper is no longer read-only: it can control the media player. It is zero trust: every
  media request is checked for path, Host, method, query, the `X-Illusion-Client` header, `Origin`,
  `Sec-Fetch-Site` and body, commands are rate limited, and no CORS header is ever sent. CLAUDE.md
  and the docs state the new rules.
- On Windows the app name is cleaned (for example "music.youtube.com-5929F88E_vezhnr0wkvrcy!App"
  shows as "music.youtube.com"), and the title and artist read "Title – Artist" with a space before
  the dash.
- `AutoHide` takes the condition and the element, so the menu button and the music bubble share it.

## [0.5.0] - 2026-12-10

### Added

- Hiding the object also hides its controls. Page 1 keeps only the Object heading and the eye
  button, the Colour selector switches to Background (Object disabled, earlier choice restored on
  show), and page 2 drops the Object group; Colour speed counts only visible layers.

- Page 1 colour. The Colour group moves under the background picker, and the "Colour for" selector
  gains a third option, Both, now the default: presets, Hue and Strength change the object and the
  background together and show the object's values. Both is disabled with Object while the object
  is hidden.
- Colour modes. A "Mode" control (Fixed or Breathe) under the colour sliders. Breathe eases the
  strength between 45% and 100% along a smooth sine, one cycle in 8 s at 1x.
- "Rainbow object" and "Rainbow background" switches. The hue turns once round the colour wheel in
  60 s at 1x. On the object it flows along the shape (along the travelling light, around the
  centre, or along the Mobius strip); on the background every ring, band, row, cell or line takes
  its own hue, and the Fraser spiral changes its middle tone only.
- A "Colour speed" slider for the object and another for the background, with the same eleven steps
  and Low hold as the motion sliders. Each sits in its layer's group on page 2 after Breathe and
  Rainbow, shows only while that layer's Breathe or Rainbow is on, and moves only that layer's
  colour. Reduced motion starts the colour frozen at the base colour; moving a slider releases
  only its own layer.
- The panel accent and the other interface colours follow the animated colour, refreshed at most
  four times a second. Thumbnails keep the base colour.
- A "Spin" switch for the cube. When on, the cube turns about the vertical axis like a turntable at
  the object's motion speed, and the Rotation button is enabled for it. For the cube the button reads
  "Left to right" and "Right to left" (the saved `cw` and `ccw`); the other objects keep "Clockwise"
  and "Counter-clockwise".
- A "Floating" switch. Off eases the bob back to rest in half a second; on resumes it. It is
  disabled for the Mobius strip, which moves on its own.
- A "Star look" control: White dwarf (very light faces and a soft bluish-white halo) and Sun
  close-up (adds a rippling corona, slow prominences and a faint lens flare, and at High and Max
  light rays and a gravity bend of the background). It works on every object, fades in and out
  slowly and never flashes.
- New settings `cubeSpin`, `floating`, `starLook`, `colourMode`, `rainbowObject`,
  `rainbowBackground`, `objectColourSpeed` and `backgroundColourSpeed` (a saved
  `colourSpeed` becomes the fallback of both), each validated on its own.

### Fixed

- The Fraser spiral has no direction: its Direction button is disabled and it always runs forward.
  The warped grid, which also has none, no longer runs reversed when the saved direction is reverse.

### Changed

- Every shape object now bobs, not only the cube and the rhombus. The bob is vertical only.
- The cube is now called "Cube".
- Cube rebuilt as an open 3D box of six ring plates; Spin turns it left to right or right to left. Its rest pose follows the owner's reference drawing, turned 36 degrees and tilted 24.2 degrees with a vertical squash of 0.835, and its plates are one border deep, so the outline and every line seen through the openings match the drawing.
  It is real depth-tested geometry seen from an isometric view, after the owner's reference drawing.
- The backgrounds read their colours through a shared colour helper and their position through the
  gravity bend; with the star look off the picture is unchanged.

### Removed

- The Impossible trident. A saved trident falls back to the endless triangle.

## [0.4.0] - 2026-12-10

### Added

- A second panel page, "Motion & effects", reached by a round chevron button in a page row under
  the header. The page holds the object and background motion sliders, Rotation, the new Direction
  button, Reactions switches and Performance with the CPU and memory figures. The chevron turns
  half a turn and the pages swap with a short slide; with reduced motion the swap is instant.
- A background Direction button, saved as `backgroundDirection`. Its wording suits each background
  (for example Inward and Outward for the tunnel) and the warped grid has none. A change continues
  from the current time and never jumps.
- Cursor and Keyboard switches under Reactions, saved as `cursorReactions` and `keyboardReactions`.
- Motion speeds of 4x and 8x. The slider now has 11 evenly spaced steps.
- A Low quality hold: while quality is Low, speeds above 2x run at 2x, the 4x and 8x stops are greyed
  and a note explains. The saved speed comes back when quality leaves Low.

### Changed

- The "Auto-hide menu button" switch moves from the shared bottom to page 2, as the last item after
  Performance, in a new "Menu" group. Page 1 no longer shows it; the shared bottom keeps only the
  footer and the fullscreen note. Behaviour and saving are unchanged.
- Page 1 "Shapes & colour" now holds Object, Size, Colour and the Background picker. The auto-hide
  switch and the footer stay at the bottom of both pages. The open page is kept while the panel is
  closed and reopened, and resets to page 1 on reload.
- Key effects never run faster than 2x, whatever the motion speed. The scintillating grid's gap
  between flashes is now a fixed 0.7 s of real time.
- A saved speed is now valid only if it is one of the 11 steps.

## [0.3.0] - 2026-12-06

### Added

- A key reaction on every background: speed burst (tunnel), ripple at the key's place on the
  keyboard (warped grid), one ring shrinking and returning (moire rings), a travelling crest (op-art
  waves), a row nudge (cafe wall), a sparkle burst (scintillating grid), a hatch flip (Zollner
  lines) and a spin kick (Fraser spiral).
- Key effects stack: a press adds an instance and never resets running ones, up to 8 at once per
  background; a press while all 8 are busy is dropped.
- A keyboard layout table that turns the physical key into a position. Only the position is kept.

### Changed

- `InputSource` gives a short list of pending key positions instead of a press count.
- Every pending press in a frame is handled, not one per frame. Only the scintillating grid keeps
  the 0.7 s gap between starts, because it is the one effect that flashes.
- The Fraser spiral's middle tone is no longer brightened by keys; the dashes stay black and white.
- The space bar now triggers key effects. Presses with no mapped key get a random position.

### Fixed

- Key presses sent while both speeds were 0 were kept and played when motion resumed. They are now
  dropped, and pending presses are also cleared when the window loses focus.

## [0.2.0] - 2026-12-05

### Added

- The app, milestones M1 to M6 together: Vite and TypeScript workspace, one Three.js renderer, the
  frame loop, and the full menu in its fixed order with fullscreen, wake lock and saved settings.
- Seven objects: endless triangle, impossible cube, trident, Mobius strip, square, pentagon and
  rhombus, with shading, soft shadows, wheel spin, float and a travelling light.
- Eight animated backgrounds as shaders, including the Fraser spiral and the cafe wall, with cursor
  and key reactions through one `InputSource`.
- Pickers with cached 3D thumbnails and one live hover preview; colour presets, hue and strength.
- System helper (`GET /api/system`), quality levels with an Auto governor, power-gated Max.
- Start scripts for macOS and Windows, check scripts (docs, version, paths, bundle) and CI.

### Changed

- Every panel row is live, because M1 to M6 were built together; no disabled placeholder rows.
- Feature docs describe the built code. Tests are deferred by the owner and listed as planned.
- Placeholders awaiting the owner: preset colours, the background dim amount, the square, pentagon
  and rhombus topology, and the loop periods of backgrounds without a stated period.

## [0.1.1] - 2026-12-05

### Changed

- Geometry returns plain data only; `apps/web/src/objects` builds the Three.js meshes.
- The helper poll uses the saved interval in every quality mode, including manual modes.
- Manual Max needs mains power; on battery or unknown power it runs High and shows why.
- M2 lays out the full menu; sections not yet built are disabled placeholders.
- Sliders save on release, buttons on click; storage is validated on every read.

## [0.1.0] - 2026-12-04

### Added

- Project documents: product requirements, technical specification, architecture, feature docs and
  working rules. No app code yet.
- Planned design: menu panel with Object, Background and Performance sections; separate motion
  sliders for object and background; rotation direction for the spinning shapes; object recentring
  beside the open panel; seven objects and eight animated backgrounds.
