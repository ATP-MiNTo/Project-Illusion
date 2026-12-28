# Settings overlay

Status: Built. PRD: [5.1](../PRD.md#51-layout-and-menu). Spec: [10](../TECH_SPEC.md#10-front-end). Related: [app-shell.md](app-shell.md), [settings.md](settings.md), [presets.md](presets.md), [screens.md](screens.md), [desktop-app.md](desktop-app.md), [background-mode.md](background-mode.md).

## Purpose

One menu, the shell, for the three places settings are changed: Customise inside the scene, the
settings window and the floating overlay the desktop app opens with its shortcut.

## Data model

No new stored settings. Runtime state is `page` (`presets`, `look`, `motion`, `effects`, `general`,
`background`, `screensaver`, `performance` or `notifications`) and `appDesktop`. The shortcut, the
screens and the screensaver values come from `GET /api/app` and live in `app.json`. A shortcut is
text: `ctrl`, `alt`, `shift` and `cmd` in that order and then one key, joined by `-`; it needs Ctrl,
Alt or Cmd, or an F-key.

## Code map

- [shell.ts](../../apps/web/src/app/shell.ts): the side list in two groups ("Picture": Presets, Look,
  Motion, Effects; "App": General, Background mode, Screensaver, Performance, Notifications), the
  header, one page at a time and the foot for the footer.
- [panel.ts](../../apps/web/src/app/panel.ts): builds the controls the shell lays out.
- [settings-view.ts](../../apps/web/src/app/settings-view.ts): the window and the overlay.
- [segmented.ts](../../apps/web/src/app/segmented.ts): the segmented control.
- [shortcut-row.ts](../../apps/web/src/app/shortcut-row.ts) and
  [shortcut.ts](../../packages/schema/src/shortcut.ts): the recorder and its pure rules.
- [number-view.ts](../../apps/web/src/app/number-view.ts): the screen number label.
- [app-client.ts](../../apps/web/src/app/app-client.ts): the app's routes.

## Key flows

1. Views, chosen once in [main.ts](../../apps/web/src/main.ts): `?view=settings` is the window,
   `?view=settings&overlay=1` the overlay, `?view=number&n=<1 to 8>` the label. Window and overlay
   open on General.
2. A page that does not apply leaves the list: Background mode outside background mode, Screensaver
   where the app has none, Notifications until HomeBase answers. An open one gives way to General.
3. General, in order: Settings shortcut (desktop app), App mode, Auto-hide menu button, Check for
   updates daily, Start on sign in (desktop app), Settings window opacity (background mode), the
   Settings file row, the Music bubble section (window mode, with a line before it), the project link and
   Delete data.
4. Overlay: a primary button press on the header, not on a control, asks the app to drag the window.
   The close button asks it to close. Escape ends a recording first, then closes an open menu or
   dialog, then the overlay. The settings window has no close button and Escape does nothing there.
5. Recorder: Record tells the app to let go of the current shortcut, then reads `KeyboardEvent.code`
   and prevents every key (Tab alone excepted). Held modifiers show as they are pressed; a key
   without Ctrl, Alt or Cmd says what to add; a refusal (409) says the shortcut is not available and
   the old one stays; a taken one says "Saved.". Escape, a lost focus, 30 s, a change of page and
   closing all end it and give the old shortcut back. Reset and Turn off change it directly.
6. A screen card on the Background mode page (the Screens section, shown only with two or more
   monitors) selects that screen and asks the app to show its number on it.
7. A segmented control follows a drag after 5 px, in both directions for a grid, snaps and applies on
   release. Click and the arrow keys work as well.

## Outside calls

`POST /api/app/overlay/close`, `/overlay/drag`, `/shortcut/set/<combo>`, `/shortcut/off`,
`/shortcut/default`, `/shortcut/record/on`, `/shortcut/record/off`, `/screen/<0 to 7>/number` and
`/apply/...` of the app's own server, each only on a person's action.

## Rules and invariants

- `textContent` only.
- The app's state is read when the menu shows, when a page that uses it opens and after a change,
  never in a timer.
- Settings changed in one window reach the others through the `storage` event.
- The number page reads nothing and starts no scene and no service.

## Tests

[settings-overlay.spec.ts](../../e2e/settings-overlay.spec.ts) with a stubbed desktop app
([desktop-stub.ts](../../e2e/desktop-stub.ts)): the page list in both modes, the Escape order, the
recorder's messages, header drag and close, the Screens section with one and two monitors, the
screen number, a preset of every setting and the
number page. [shortcut.test.ts](../../packages/schema/src/shortcut.test.ts) covers the key rules.

## Known gaps and decisions

- "All settings" stays on General inside the scene, so the settings window can still be opened from
  the menu.
- The footer (Screen awake, update pill, version) sits under the side list in all three places.
- The overlay and the number label need the desktop app; the browser build only has Customise and the
  settings window.
