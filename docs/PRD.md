# Project Illusion: Product Requirements Document

Companion documents: [TECH_SPEC.md](TECH_SPEC.md), [architecture.md](architecture.md).

## 1. Overview

Project Illusion is a localhost page left open in a browser tab, usually on an external monitor, as
a living alternative to a static wallpaper. It shows one 3D optical illusion object over an optical
illusion background, loops forever, and keeps the screen awake while visible.

## 2. Goals

- A calm, moving display that can run all day.
- Illusions that stay convincing.
- Low enough resource use to run beside real work, adjusting itself when the computer is busy.
- One command to start on macOS and Windows.
- Easy to add objects, backgrounds and input sources later.

## 3. Non-Goals (v1)

- Sound (see [plans/sound.md](plans/sound.md)).
- Phones and tablets.
- Hosting, accounts or sync.
- Capturing keyboard or cursor input from other applications.
- Offline install.

## 4. User and Environment

One user, the owner. A laptop with an external monitor, on macOS or Windows. The app starts from a
terminal and opens in Chrome, Edge, Firefox or Safari (macOS). The page often has no focus.

## 5. Functional Requirements

### 5.1 Layout and menu

Full-screen background, one object centred, burger button top left. The button expands with a
transition into a larger panel. The product name is "Project Illusion".

The panel has two pages. A fixed header and a shared bottom stay in place; the middle swaps.

Fixed header and page row, in this order:

1. Header row: close button "X" on the left; logo (a small endless triangle, spinning slowly) and
   "Project Illusion"; fullscreen icon button (four rounded corner brackets) on the right
2. Separator line
3. Page row: the page title on the left and a round chevron button on the right. On the first page
   the title is "Shapes & colour" and the chevron points right ("Show motion and effects"). On the
   second page the title is "Motion & effects" and the same button turns half a turn to point left
   ("Show shapes and colour"). A click swaps the page with a short horizontal slide. With the system
   "reduce motion" setting on, the swap is instant and the button does not turn.

Page 1, "Shapes & colour":

1. "Object" heading, with the show or hide icon button on the same row: an eye with a slash hides
   the object; while it is hidden a plain eye reveals it
2. Object picker (one scrolling row)
3. Size slider (50% to 150%)
4. Colour: 4 presets, hue slider, strength slider. It sits in the Object section but applies to the
   whole app
5. Separator line
6. "Background" heading and background picker (8, in two lines)

Page 2, "Motion & effects", in four groups:

1. "Object": motion slider and the Rotation button, which switches between clockwise and
   counter-clockwise on each click
2. "Background": motion slider and the Direction button (section 5.3)
3. "Reactions": switches for Cursor and Keyboard, both on by default
4. "Performance": "Quality" label with the current quality beside it, then the quality slider;
   "Update interval" label with the current interval beside it, then the interval slider (both
   interval lines only when quality is Auto; the saved interval still applies in manual modes);
   CPU and memory figures

Shared bottom of the panel on both pages: auto-hide menu button toggle (default off), and a footer
with wake lock status and app version.

The current page is not saved. It survives closing and reopening the panel and returns to page 1 on
reload.

Until a feature's milestone (section 8), its row shows as a disabled placeholder: the object picker
(M3), the background picker (M4), size, colour, motion sliders, rotation, hide and auto-hide (M5),
and Performance with the CPU and memory figures (M6). Version 0.2.0 built M1 to M6 together, so
every row is live and none is a placeholder.

The panel closes on Esc, outside click or the close button, and scrolls if the window is short.

While the panel is open, the object moves to the centre of the part of the window that the panel
does not cover, with a transition matching the panel's, and fits inside that area. It returns to
the window centre when the panel closes. The background stays full window.

Motion sliders: the object and the background each have their own speed. The steps are 0, 0.25,
0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 4 and 8x, evenly spaced on the slider, default 1x. Fully left (0)
stops that layer completely, including its cursor and key reactions.

Key effects never run faster than 2x. At 4x and 8x the idle pattern speeds up and the key effects
stay at their 2x pace.

While quality is Low, speeds above 2x are held at 2x. The saved speed is not changed and returns
when quality leaves Low. The 4x and 8x stops are greyed and cannot be chosen, and a note under the
slider says "Held at 2x while quality is Low" while the saved speed is above 2x.

Reactions switches: Cursor off means the backgrounds see no pointer, so cursor effects ease out as
when the pointer leaves. Keyboard off means key presses are not read.

### 5.2 Objects

Seven objects in picker order. All have thickness, shading and shadow, never flat.

| Object | Motion |
|---|---|
| Endless (Penrose) triangle (default) | Spins like a wheel in the screen plane |
| Impossible cube | Fixed view, soft float, light travels the edges |
| Impossible trident | Fixed view, soft float, light runs along the prongs |
| Mobius strip | Turns freely in 3D, a ball travels the surface |
| Impossible (Penrose) square, diamond orientation | Spins like a wheel |
| Impossible (Penrose) pentagon | Spins like a wheel |
| Impossible rhombus, shallow isometric frame | Fixed view, soft float |

The endless triangle, impossible square and impossible pentagon can spin clockwise (default) or
counter-clockwise. A change of direction continues from the current angle, so the shape never
jumps. The Rotation button is disabled for the other objects, and the chosen direction is kept.
Rotation affects objects only; backgrounds have their own Direction button (section 5.3).

The square, pentagon and rhombus must match the line topology of the owner's drawing. The owner
attaches it to the build session. It is not stored in the repo because it carries a stock image
watermark.

### 5.3 Backgrounds

Eight illusions, drawn in code and dimmed so the object stands out (the Fraser spiral is the one
exception). Each loops seamlessly, moves with no input and reacts to the cursor, unless its motion
slider is at 0.

| Background | Idle motion | Cursor | Keyboard |
|---|---|---|---|
| Hypnotic tunnel | Rings travel inward | Moves the vanishing point | Speed burst: rings rush inward, then ease back |
| Warped grid | Slow wobble | Bulges the grid | Ripple at the key's place on the keyboard |
| Moire rings | Second ring set drifts | Offsets the second set | One ring of the second set shrinks inward, then expands back |
| Op-art waves | Waves roll | Bends the waves | Travelling crest: one stronger crest rolls across |
| Cafe wall | Neighbouring rows slide opposite ways | Shifts row offset nearby | Row nudge: one random row slides half a tile and eases back |
| Scintillating grid | Grid drifts | Brightens nearby intersections | Sparkle burst: a small cluster of intersections glows softly |
| Zollner lines | Hatching travels | Changes hatch angle nearby | Hatch flip: one band's hatching eases to the other direction and back |
| Fraser spiral | Neighbouring rings turn opposite ways | Moves the centre | Spin kick: neighbouring rings turn faster for a moment, then ease back |

Direction: one saved value, forward or reverse, shared by all backgrounds. The Direction button
shows the current direction in words that fit the active background, and a click switches it. A
change never jumps: the pattern carries on from where it is, the other way.

| Background | Forward | Reverse |
|---|---|---|
| Hypnotic tunnel | Inward | Outward |
| Warped grid | No direction: button disabled | |
| Moire rings | Drift forward | Drift back |
| Op-art waves | Roll forward | Roll back |
| Cafe wall | Slide | Slide swapped |
| Scintillating grid | Drift forward | Drift back |
| Zollner lines | Travel | Travel swapped |
| Fraser spiral | Turn | Turn swapped |

Key effects stack: a new press adds an instance and never resets or restarts a running one, and at
most 8 run at once per background. A press while all 8 are busy is dropped.

Motion must keep each illusion working.

The Fraser spiral is truly concentric circles of separate tilted arc dashes, alternately black and
white, on a flat middle tone, that read as a spiral. It has no checker underlay and no carrier
ring. The dashes stay pure black and white; only the middle tone follows the colour theme, so this
background is not dimmed. Exact shape and motion: [backgrounds](features/backgrounds.md).

### 5.4 Pickers

- Thumbnails are static 3D renders until hovered or focused.
- On hover: a short moving preview, the tile grows slightly and neighbours shrink to match. This is
  a quiet easter egg, so keep it subtle.
- Selection and keyboard focus are visible.
- Object row only: new objects go at the end; an arrow shows on a side only when objects are hidden
  there; it scrolls by arrow, cursor drag, trackpad or wheel; a drag never selects; focus and
  selection scroll into view; the hover effect is not clipped.

### 5.5 Colour

- Presets: Midnight, Ember, Lagoon, Graphite.
- Hue (0 to 360) and strength (grey to vivid) sliders apply live to object, background and accent.
  The Fraser spiral takes them on its middle tone only, which is mid grey (`#999`) at strength 0.
- A preset moves both sliders to its values. Graphite starts grey.
- Contrast stays readable at every setting.

### 5.6 Quality

- Slider with a dot thumb and stops `Auto`, `Max`, `High`, `Medium`, `Low`. Default Auto, shown as
  for example `Auto (High)`.
- Update interval slider with a dot thumb and stops `5`, `15`, `25`, `50`, `100` seconds, default
  15. Hidden unless quality is Auto. The saved interval still sets the helper poll in manual modes.
- Max is sharper and has no frame cap. It is allowed only on mains power: on battery or unknown
  power it is greyed out and the slider passes over it. A machine with no battery counts as mains.
  If Max is chosen and power is battery or unknown, it runs High, shows why, and returns to Max when
  mains is confirmed. Unplugging while on Max does the same.
- Auto follows system CPU use, memory use and the app's own frame timing.

Details: [TECH_SPEC.md section 6](TECH_SPEC.md#6-quality-logic).

### 5.7 Behaviour

- The screen stays awake while the page is visible.
- Fullscreen from the icon button in the panel header.
- Keyboard reactions need window focus; cursor reactions need the pointer over the page. Both can
  be switched off in the panel (page 2, Reactions). Input must be designed so more sources can be
  added.
- With auto-hide on, the button fades after 3 s without movement and returns on movement or focus.
- Settings are remembered. Sliders save on release, not during the drag; buttons save on click.
- The screen also stays awake while both motion sliders are at 0.
- With the system "reduce motion" setting on, the object and background start stopped for that
  session. Saved speeds are not overwritten until the user moves a slider and releases it. The
  object moves for the panel without a transition.

## 6. Non-Functional Requirements

### 6.1 Performance

- 60 fps at 1080p and 1440p on an integrated GPU at High.
- Memory stays flat over 8 hours.

### 6.2 Security and privacy

- Local only. No external calls and no data collection.
- The system helper is read-only and reachable only from the same computer.

### 6.3 Reliability

- A missing helper, refused wake lock or refused fullscreen never breaks the page.
- Recover from a lost graphics context.

### 6.4 Accessibility and safety

- The menu works by keyboard.
- Nothing flashes more than three times per second, including at 2x speed. The one flashing key
  effect keeps a fixed gap in real time between starts, so the rule holds at every speed. The idle
  motion of the high-contrast backgrounds at 4x and 8x needs the manual flash check.

## 7. Risks and Open Items

| Risk | Response |
|---|---|
| Realistic shadows or depth expose an impossible join | Build the triangle first and get the owner's approval |
| Eight animated backgrounds cost too much | Measure each; quality levels reduce detail |
| Memory and power readings differ between macOS and Windows | Test the helper on both |
| The browser or power saver releases the wake lock | Show its status and request again |

Open: the Auto limits (40, 65, 85% CPU, 90% memory) were proposed and not yet confirmed by use.

## 8. Milestones

| Milestone | Content | Done when |
|---|---|---|
| M1 | Workspace, scripts, CI, frame loop, endless triangle | The illusion holds through a full spin and the owner approves the look |
| M2 | Full menu in its fixed order with working header, transition, object recentring, fullscreen, wake lock and settings; sections not yet built are disabled placeholders | The screen stays awake past the OS sleep timeout on both systems; the object stays clear of the open panel |
| M3 | Other six objects, scrolling object row | Each illusion approved by eye; arrows and drag work |
| M4 | Eight backgrounds and input | Seamless loops and reactions; the Fraser spiral and cafe wall approved by eye |
| M5 | Motion sliders, rotation, colour, size and hide, auto-hide, hover previews | All controls persist; a slider at 0 freezes its layer; a direction change never makes the shape jump |
| M6 | System helper, quality levels, hardening | Readings and Max gating work on both systems; no oscillation; 8 hour run passes |

## 9. Success Criteria

- The owner leaves it running on the second monitor for a working day without it stuttering,
  sleeping or getting in the way.
- Every illusion reads as intended.

## 10. Decisions Log

| Decision | Choice |
|---|---|
| Meaning of "illusion" | Optical illusions |
| Triangle motion | Wheel spin in the screen plane |
| Other view-dependent shapes | Float; cube and trident do not turn |
| Penrose stairs | Removed |
| Backgrounds | All eight animated |
| Stopping motion | A motion slider each for object and background; 0 stops that layer. No pause button |
| Rotation | One button, clockwise or counter-clockwise, for the three spinning shapes |
| Panel order | Object (with colour), Background, Performance |
| Object while the panel is open | Moves to the centre of the uncovered area |
| Fraser spiral | Concentric rings of tilted black and white dashes on a flat middle tone, not dimmed |
| Cafe wall motion | Neighbouring rows slide opposite ways |
| Colour | Presets plus hue and strength sliders |
| Stack | Vite, TypeScript, Three.js, no React |
| Platforms | Desktop, macOS and Windows |
| Resource readings | Local helper, since a web page cannot read them |
| Frame timing in Auto | Reacts within seconds regardless of the interval |
| Sound | Not before 1.0 |
| Versioning | Bump on every merge; 1.0.0 only on the owner's word |
