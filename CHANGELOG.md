# Changelog

All notable changes to Project Illusion are listed here, newest first.

Versioning: [semver](https://semver.org/). The version lives in the `VERSION` file at the repo
root and stays `0.x` until the owner releases `1.0.0`. Every merged change bumps `VERSION` and adds
a dated entry for that version. There is no "Unreleased" section.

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
