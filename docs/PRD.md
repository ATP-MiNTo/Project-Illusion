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

- Sound effects played by the app (see [plans/sound.md](plans/sound.md)). Reacting to the sound the
  computer plays is in scope, see 5.3.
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

The menu has two views in the same panel: Home and Customise. Opening the menu always lands on Home.
The view is not saved. The fullscreen note and the footer are in both.

Home (340 px wide). Header row: close button "X" on the left; logo (a small endless triangle,
spinning slowly) and "Project Illusion"; then the fullscreen button
(four rounded corner brackets). Separator line. Then:

1. "Presets": a grid of cards, each a small picture of a saved preset and its name. The saved presets, or
   the four starters while none was ever saved (see [presets.md](features/presets.md)). A click applies the preset; the card of the preset
   the settings hold now is marked. Pointing at a card with a mouse or pen, or focusing it with the keyboard,
   plays that preset live in its picture (not under reduced motion). A small x on each card (on hover and on
   focus) deletes the preset after a question, the starters too; they do not come back. "Random" (a random
   object, background and colours) sits under the grid. No confirmation text is shown on Home
2. "Quick changes": "Calm ↔ Lively" (one slider for the motion of the object and the background
   together), "Colour" (one hue for both) and "Strength"
3. "Customise…", which opens Customise, and a gear that opens it on General

Customise (up to 780 px wide and the window's height): a side list in two groups, "Picture" (Presets,
Look, Motion, Effects) and "App" (General, Background mode, Screensaver, Performance,
Notifications), and one page at a time, with "Back" (to Home) and a close button. The settings window
and the settings overlay show the same pages. A page that does not apply is not listed. Every short
choice is a segmented control whose selector can be dragged; it applies on release.

- Presets: the saved presets and "Save as new preset", which opens a dialog with a name, "Picture
  only" or "Every setting", and a list of what will be saved (see [presets.md](features/presets.md))
- Look, Shape: the object grid (six columns, your own objects after the built-in ones), Size, and on the Shape heading the eye button (hide or show the object) and right of it the import button (section 5.2)
- Look, Scene: the background grid (8, four columns)
- Look, Colour: an "Object | Background | Both" selector (default Both), 4 presets, a hue slider and a
  strength slider that edit the selected layer or both (section 5.5)
- Motion: a "Settings for" Object or Background control; the motion slider of that layer and its "Colour speed"
  slider, shown only while that layer's Breathe or Rainbow is on. The Object half also has the
  object direction control ("Swivel" for the cube, "Wheel" for the shapes) and the Background half the
  Direction control (section 5.3), each right under "Settings for", above the motion slider
- Effects: the same "Settings for" control, then picture tiles that switch on and off: Breathe,
  Rainbow, White dwarf, Liquid, Stardust, Gravity, Floating, Aura, Swivel (only while the cube is selected), Wheel (only while the triangle, square or pentagon is selected), Sound pulse and Sound hue for the object (section 5.2), Breathe,
  Rainbow, Sound pulse and Sound hue for the background (after its "Enchant" tile, greyed with a note on a background without it, section 5.3), and that layer's "Sound sensitivity" slider
  while one of its sound tiles is on (section 5.5). Pointing at a tile with a mouse or pen, or
  focusing it with the keyboard, tries it on the picture for as long as the pointer stays, with the
  note "Trying <name>. Click to keep it."; a click keeps it and leaving puts it back. A touch tap
  just toggles. The Sound tiles do not try
- Effects, Reactions: tiles for Cursor and Keyboard (both on by default), "Sound level", "Match pace" and
  "Sound frequency" (all off by default), the "Sound sensitivity" slider and a status line (section 5.3).
  In background mode the Cursor and Keyboard tiles are hidden
- General: "Settings shortcut" (desktop app; default Ctrl+Alt+I, with Record, Reset and Turn off),
  "App mode" (desktop app), "Auto-hide menu button" (default off), "Check for updates daily" (desktop
  app, default on), "Start on sign in" (desktop app), "Settings window opacity" (background mode), a
  "Settings file" row (Import…, Export, Reset), in window mode the "Music bubble" section ("Show
  music bubble", default on; "Auto-hide music bubble", default off; "Position", six choices, default
  Bottom right; a status line, section 5.8), the project link and "Delete data…". Inside the scene it
  also has "All settings", which opens the settings window
- Background mode (desktop app in background mode): the three pause and slow switches and, with two
  or more monitors, the screens (a click shows that screen's number on it) and "Span one scene across
  all screens"
- Screensaver (desktop app): the switch, "After", "Look" and "Preview"
- Performance: "Quality" (section 5.6), "Enchant, Liquid and Stardust at 60 fps" and the CPU and
  memory figures
- Notifications: "Show notifications" and "Picture reacts to notifications", listed only while the
  app can connect to HomeBase (section 5.9)

Hidden object: while the object is hidden, Shape shows only its heading row (the heading, the hint "The object is hidden." and the eye button);
the object grid and Size fold away with a short height and opacity
transition (instant with reduce motion) and cannot take focus. The Colour selector switches to Background and
its Object and Both options are disabled ("The object is hidden"); the earlier choice returns when
the object is shown. In Motion and Effects the Object option is disabled and Background shows. Nothing is saved beyond the `hidden` setting, and showing
the object restores every control as it was.

Shared bottom of the panel in all views: the fullscreen note when
shown, and a footer. The footer holds the "Screen awake" pill (a switch that shows whether the
screen is being kept awake, default on, section 5.7) and the app version. In the desktop app it also
holds an update pill, which shows the update state, checks for updates when clicked and opens the
update dialog when there is an update (section 6.2).

The view and the page are not saved. Closing the menu leaves them; opening it returns to Home.
Customise opens on the page used last in this session.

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

Six objects in picker order, then your own once imported. All have thickness, shading and shadow, never flat.

| Object | Motion |
|---|---|
| Endless (Penrose) triangle (default) | Spins like a wheel in the screen plane |
| Cube | Open box of six ring plates; light travels the edges; turns left to right when Swivel is on |
| Mobius strip | Turns freely in 3D |
| Impossible (Penrose) square, diamond orientation | Spins like a wheel |
| Impossible (Penrose) pentagon | Spins like a wheel |
| Impossible rhombus, shallow isometric frame | Fixed view |
| Your objects (imported `.glb` files) | Turns like the cube while Swivel is on |

The endless triangle, impossible square and impossible pentagon can spin clockwise (default) or
counter-clockwise. The cube turns about its vertical axis (its direction button is named "Swivel" and reads "Left to right" or "Right to left"; for the shapes the button is named "Wheel", 1.1.0), at the object's motion speed, while its "Swivel"
switch is on (default off). The three wheel shapes turn while their "Wheel" switch is on (default on, 1.1.0), and hold their angle when it is off; switching it off stops it where it is, with no jump back. A change of
direction continues from the current angle, so the shape never jumps. The direction button is
enabled exactly while the selected object turns, and disabled otherwise; the chosen direction is
kept. The direction button affects objects only; backgrounds have their own Direction button (section 5.3). Both buttons sit on the Motion page, in their layer's half.

Floating (default on): every shape object bobs softly up and down. Off, the bob eases back to rest
over about half a second and no shape jumps; on, it resumes. The Mobius strip moves on its own, so
the switch is disabled for it, with the note "The Mobius strip moves on its own".

White dwarf (default off), a switch that works on every object: the faces turn very light, still
tinted by the object's hue and strength, and a soft bluish-white halo glows behind the object.

Gravity (default off), an independent switch that works on every object. The background bends
round the object's own shape, not a circle: a triangle bends the pattern differently from a square,
and a spinning shape drags the bend round with it. The light is pulled toward the shape along the
outline and the pull fades to nothing about half an object radius out. It follows the floating
bob. Gravity runs only at High, Very high and Ultra, and is off at Medium and Low (the switch keeps its value).
The Mobius strip tumbles in 3D, so its outline changes all the time; it bends the background round
a soft disc instead.

Both effects fade in and out over about a second and a half and respect reduced motion through the
object's frozen clock. Every change is slow and smooth, under 1 Hz. The Mobius strip has no fixed
outline, so its white dwarf halo also uses a soft disc. Thumbnails never show either effect.

Finishes (default none): "Liquid" gives the shape watery, polished reflections; "Stardust" makes it
of flowing particles that now and then dissolve into a spiral and come back as the same shape (the
Mobius strip then holds a gently swaying pose instead of turning, so the flow shows). At
most one is on, on every object. Both need High or above, below which the plain shape shows. At Ultra
a "Dust" slider goes from fewer, larger to more, finer particles. Details:
[Enchant, Liquid and Stardust](features/rich-effects.md).

Your objects: the import button takes one `.glb` model at a time from this computer. It is read by
the app's own strict reader, which refuses fake, damaged, linked, compressed or oversized files
(32 MB, 200,000 triangles) and files with hidden extra data, and says why; nothing is fetched or
sent. A good file is added only on Save, under a name of your own. Up to 12 are kept, 600,000
triangles together; right-click one to rename or delete it. Only their shapes and names are kept,
shaded in the theme tones.
It works with Liquid and Stardust. Details: [Your object](features/your-object.md).

The square, pentagon and rhombus must match the line topology of the owner's drawing. The owner
attaches it to the build session. It is not stored in the repo because it carries a stock image
watermark.

### 5.3 Backgrounds

Eight backgrounds, all illusions. The illusions are drawn in code and dimmed so the object stands out (the Fraser spiral is the one
exception). Each loops seamlessly, moves with no input and reacts to the cursor, unless its motion
slider is at 0.

| Background | Idle motion | Cursor | Keyboard |
|---|---|---|---|
| Hypnotic tunnel | Rings travel inward | Moves the vanishing point | Speed burst: rings rush inward, then ease back |
| Warped grid | Slow wobble | Bulges the grid | Ripple at the key's place on the keyboard |
| Moire rings | Second ring set drifts | Offsets the second set | One ring of the second set shrinks inward, then expands back |
| Op-art waves | Waves roll | Bends the waves | Travelling crest: one stronger crest rolls across |
| Cafe wall | Neighbouring rows slide opposite ways | Shifts row offset nearby | Row nudge: one random row slides three quarters of a tile and eases back |
| Scintillating grid | Grid drifts | Brightens nearby intersections | Sparkle burst: a small cluster of intersections glows softly |
| Zollner lines | Hatching travels | Changes hatch angle nearby | Hatch flip: one band's hatching eases to the other direction and back |
| Fraser spiral | Neighbouring rings turn opposite ways | Moves the centre | Spin kick: neighbouring rings turn faster for a moment, then ease back |

Direction: one saved value, forward or reverse, shared by all backgrounds that have a direction (the warped grid and the Fraser spiral have none and always run forward). The Direction button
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
| Zollner lines | Rising | Falling (the lines slant the other way; the hatching keeps travelling) |
| Fraser spiral | No direction: button disabled | |

Sound reactions (0.7.0): three tiles in the Reactions section (Match pace since 1.5.0), all off by default and disabled
with a reason when the helper cannot capture system audio. They need the helper and use only
numbers (loudness, bass, treble), never the sound itself.

- Sound level: loudness makes the background's look stronger or weaker, smoothly, never flashing.
  It never changes the speed.
- Sound sensitivity: a slider in the Reactions section, from 0.25 to 2 with 1 in the middle (default 1), that
  scales the loudness, bass and treble before anything reacts, so quiet music can be made to react
  and loud music calmed.
- Match pace: slow music moves the object and the background below their slider speed and fast
  music above it, from 0.6x to 1.5x, eased, and 1x with no music or when the tempo is unclear. It
  changes motion only, works with or without the other sound effects, and Sound sensitivity does not
  affect it. Details: [match pace](features/match-pace.md).
- Sound frequency: a bass beat starts the background's own key reaction (the Keyboard column) in
  the middle of the screen. At most 2 beats a second. The Scintillating grid does not react to bass;
  its sparkle burst starts on treble peaks instead and keeps its 0.7 s gap.

| Background | Sound level | Sound frequency |
|---|---|---|
| Hypnotic tunnel | Ring edges glow wider and brighter | Bass beat starts the speed burst |
| Warped grid | Wobble grows by up to 120% | Bass beat ripples from the centre |
| Moire rings | Lines brighten and crossings glow | Bass beat shrinks one ring |
| Op-art waves | Waves grow taller by up to 90% | Bass beat sends a crest |
| Cafe wall | Light tiles brighten and mortar thickens | Bass beat slides one row |
| Scintillating grid | Discs brighten slowly | Treble peak starts a sparkle burst |
| Zollner lines | Hatches grow thicker and longer | Bass beat flips one band |
| Fraser spiral | Dashes tilt more and thicken | Bass beat gives the spin kick |

With Enchant, the Deep tunnel's rims glow brighter, the Stardust sea's waves grow taller and its
crests brighter, the Gravity sheet heaves more and the Black hole brightens.

A background whose motion slider is 0 is frozen and ignores sound, like key presses. Sound pauses
at Low quality and while the tab is hidden. Details: [sound](features/sound.md).

Key effects stack: a new press adds an instance and never resets or restarts a running one, and at
most 8 run at once per background. A press while all 8 are busy is dropped.

Motion must keep each illusion working.

The Fraser spiral is truly concentric circles of separate tilted arc dashes, alternately black and
white, on a flat middle tone, that read as a spiral. It has no checker underlay and no carrier
ring. The dashes stay pure black and white; only the middle tone follows the colour theme, so this
background is not dimmed. Exact shape and motion: [backgrounds](features/backgrounds.md).

Enchant (an effect of the background, default off): Hypnotic tunnel, Warped grid, Op-art waves and
Fraser spiral are drawn in depth with their own glow, as Deep tunnel, Gravity sheet, Stardust sea and
the Black hole. They react to the cursor, keys, sound and Direction like the plain ones. It is greyed on the other backgrounds, and
below High the plain background shows; the choice is kept. It runs at 30 fps, with an "Enchant,
Liquid and Stardust at 60 fps" switch at Very high and Ultra.

The Black hole is a ring of light round a black centre over dark water, in three steps of richness at
High, Very high and Ultra. Drops of water rise into the ring, a silent wave bends space, the shape's
light is pulled towards the ring and the cursor leaves ripples on the water. A key or a beat sends a
space ripple. The shape is mirrored on the water; a "Reflection" slider (0 to 100, step 5, default 50)
sets how strongly. It shows with the Fraser spiral and Enchant on, and is greyed below High. The
shape also sheds an aura into the hole, which follows its turn and float; an "Aura" switch (default
on) in Object effects turns it off.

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
- The object and the background have their own colour: a preset, a hue (0 to 360) and a strength
  (grey to vivid) each. They start the same (Midnight). Saves from before 0.5.0 carry one colour,
  which becomes the starting value of both.
- In the Colour section an "Object | Background | Both" selector (not saved, starts on Both) chooses the layer.
  The presets, the Hue slider and the Strength slider edit that layer and show its values, and a
  preset button shows as pressed while the layer's hue and strength equal its values. With Both,
  any change sets the same preset, hue or strength on both layers, the controls show the object's
  values, and a preset shows as pressed only when both layers equal it. Sliders apply live.
  The Fraser spiral takes the background colour on its middle tone only, which is mid grey (`#999`)
  at strength 0.
- A preset moves both sliders of the selected layer to its values. Graphite starts grey.
- Contrast stays readable at every setting.
- The panel never follows the chosen colours. All of its chrome (buttons, sliders, accent, switches,
  segmented controls, header and footer) has one fixed neutral grey look that nothing animates,
  not even Breathe or Rainbow. Only the scenes and the thumbnails show the real colours. Object
  thumbnails use the object colour and background thumbnails the background colour.
- The presets, hue and strength are the base colour. Breathe and Rainbow (Effects) and Colour speed (Motion),
  move each layer's colour away from it. Every one keeps each colour's lightness, so contrast holds.
- Breathe (object and background, default off): eases the layer's strength between 45% and 100% of
  its value along a smooth sine, one cycle in 8 s at 1x. The two layers breathe together, each only
  if its own switch is on.
- Rainbow (object and background, default off): the hue turns once round the colour wheel in 60 s
  at 1x. On the object it also flows along the shape: along the route of the travelling light
  where the shape has one, otherwise around its centre, and along the Mobius strip. On the
  background each element (ring, band, row, cell or line) takes its own hue, and the pattern moves
  with the time. The Fraser spiral changes its middle tone only; its dashes stay black and white. A
  grey theme is lifted to a mild colour so the rainbow still shows.
- Sound pulse and Sound hue (object and background, default off; they need the helper's audio and
  are disabled with the reason without it). Sound pulse makes the layer's strength follow the
  loudness of the sound the computer plays (17.5% at silence, 100% at full loudness); with Breathe
  also on, the two multiply. Sound hue shifts the layer's hue by up to 60 degrees either way,
  turning up with more treble than bass and down with more bass, never faster than 60 degrees a
  second. A
  Rainbow layer keeps its own hue and ignores Sound hue. Neither is affected by the Colour speed,
  and neither shows the Colour speed slider. With no sound (not available, Low quality, tab hidden,
  reduced motion) the layer eases back to its base colour.
- Colour speed: one slider for the object and one for the background, each with the same eleven
  steps as the motion sliders, default 1x, shown in its own group only while that layer's Breathe
  or Rainbow is on. Each speed moves only its own layer's Breathe and hue. 0 freezes the colour
  where it is. The
  hue never moves faster than 60 degrees a second, and Breathe never runs faster than 4x. While
  quality is Low, speeds above 2x are held at 2x, like the motion sliders. Reduced motion holds the
  colour at the base colour.

### 5.6 Quality

- A segmented control: `Auto`, `Ultra`, `Very high`, `High`, `Medium`, `Low`. Default Auto; inside the
  scene a line says which level Auto is running.
- Choosing Very high or Ultra turns "Enchant, Liquid and Stardust at 60 fps" on; High and below run them
  at 30 and the switch is off.
- The system reading is taken every 15 s.
- Very high is sharper and has no frame cap: it supersamples backgrounds (4 samples per pixel), draws the
  object through a 4 sample layer, uses finer shadows and Mobius strip, and dithers, but has no
  motion blur, glow or Display P3. It is allowed only on mains power: on battery or unknown
  power it is greyed out. A machine with no battery counts as mains.
  If Very high is chosen and power is battery or unknown, it runs High, shows why, and returns to Very high when
  mains is confirmed. Unplugging while on Very high does the same.
- Ultra is a manual level above Very high: all of Very high, plus motion blur on fast backgrounds, an 8 sample
  object with a soft glow, a finer Mobius strip and Display P3 where available. It is never picked by Auto and, like Very high, is allowed only on mains power (greyed out
  together with Very high; on battery or unknown power it runs High and shows why).
- Auto follows system CPU use, memory use and the app's own frame timing.

Details: [TECH_SPEC.md section 6](TECH_SPEC.md#6-quality-logic).

### 5.7 Behaviour

- The screen stays awake while the page is visible and the "Screen awake" setting is on (default
  on). Where the desktop app's web view cannot hold a wake lock (macOS), the app keeps the display
  awake itself, the pill still reads "Screen awake" and its tooltip says "kept by the app". With the
  setting off the page holds no lock and the pill reads "Screen can sleep".
- Fullscreen from the icon button in the panel header.
- In the desktop app the settings shortcut opens the menu as a floating window over the desktop; it
  is dragged by its header and Escape or its close button shuts it.
- Keyboard reactions need window focus; cursor reactions need the pointer over the page. Both can
  be switched off in the panel (Customise, Effects). Input must be designed so more sources can be
  added. Sound is such a source: beats arrive through the same queue (section 5.3).
- Sound capture starts only while a sound effect or Match pace is on, the tab is visible and quality is not Low,
  and stops within 2 s when none applies.
- With auto-hide on, the button fades after 3 s without movement and returns on movement or focus.
- The music bubble is described in section 5.8.
- Settings are remembered. Sliders save on release, not during the drag; buttons save on click.
- The colour layer chosen under Colour is not remembered; the panel starts on Both. A save from
  before 0.5.0 that holds one colour fills both the object and the background colour.
- With the system "reduce motion" setting on, the object, the background and the colour start
  stopped for that session, and the colour starts at the base colour. Saved speeds are not
  overwritten until the user moves a slider and releases it. The object moves for the panel without
  a transition. White dwarf and Gravity switch on and off as slow fades, and Gravity holds still
  with the object under reduced motion.

### 5.8 Music bubble

A small dark, slightly translucent pill that controls the music playing on the computer: the song
title on one line (cut with an ellipsis, the artist after an en dash only when it fits), then a
skip-back button, a white play or pause circle and a skip-forward button. With no known title it
shrinks to the three buttons. It is hidden when the system is not supported or nothing is playing.
It sits at the chosen position (default bottom right; top left sits beside the menu button) and,
like the object, moves with the panel: while the panel is open, left positions sit at the left edge
of the free area and centre positions are centred in it. It can fade after 3 s without pointer movement or a key press, separately from the menu button.

- Previous restarts the song when it is more than 3 s in; pressed again within 5 s it goes to the
  previous song; within the first 3 s it goes to the previous song at once.
- Next skips, and starts playing if the player was paused.
- Works with Spotify and Music on macOS (the desktop app also with YouTube Music in Google Chrome) and with any player that uses the Windows media controls
  (Spotify, the Windows media player, browser tabs). Elsewhere it stays hidden.
- It reads and controls the player through the local helper only; it never sees the audio.

### 5.9 Notifications

When HomeBase forwards a message from an app it runs, such as PRDashboards, (pull request opened or merged, ticket moved, CI
failed) while the app runs, a small dark pill appears in the top right corner for 8 s with the kind
of message, its title and, when there is one, its body, then fades. Several messages show one after
the other (up to 5 wait). It can be dismissed by click, Enter, Escape or its close button. A failed
CI run has a red accent and a merged pull request a green one. Each message also gives the
background a short reaction (a few presses at fixed points). Two switches on the Notifications page, "Show
notifications" and "Picture reacts to notifications", turn them off. Messages more than 10 minutes old when
they arrive are never shown. Run without HomeBase (no token), the Notifications page
is not listed until the app can connect. See [notifications.md](features/notifications.md).

## 6. Non-Functional Requirements

### 6.1 Performance

- 60 fps at 1080p and 1440p on an integrated GPU at High. Enchant and the finishes are held at 30 fps.
- Memory stays flat over 8 hours.

### 6.2 Security and privacy

- Local only. No data collection. No external calls, except that the desktop app may look for a newer release of itself on this project's GitHub releases: at 03:00 local time each day (or at start, when the app was not running then) while "Check for updates daily" is on, and when the person clicks the update pill, opens the update dialog or asks for the download. A release is downloaded only when the person asks for it, and is installed only when the person asks or at the next start, and only if it is signed with the app's updater key.
- The system helper is reachable only from the same computer and only from this page. It reads
  CPU, memory, power and the current player's title, artist and position, and it measures the
  loudness, bass and treble of the system audio. Its only actions are to play, pause, skip or
  restart the current media player. It can do nothing else. The sound is analysed in memory and only
  three numbers leave the helper, to this page; the sound is never recorded, stored or sent
  anywhere, and the numbers are never logged. Every media and audio request is checked as in
  [TECH_SPEC section 8](TECH_SPEC.md#8-security). macOS asks once for System Audio Recording
  permission.
- HomeBase can send messages to the app. They arrive only through a signed local request that the
  helper verifies (token, signature, timestamp) before anything else, are cleaned and cut short, and
  are shown as text only. See [TECH_SPEC section 8](TECH_SPEC.md#8-security).

### 6.3 Reliability

- A missing helper, refused wake lock or refused fullscreen never breaks the page.
- Recover from a lost graphics context.

### 6.4 Accessibility and safety

- The menu works by keyboard.
- Nothing flashes more than three times per second, including at 2x speed. The one flashing key
  effect keeps a fixed gap in real time between starts, so the rule holds at every speed. The idle
  motion of the high-contrast backgrounds at 4x and 8x needs the manual flash check. Sound beats start at most twice a second, and the Scintillating grid's sparkle keeps its 0.7 s gap
  in real time. Colour
  animation changes only hue and saturation, slowly: the hue turns at most 60 degrees a second and
  Breathe is capped at one cycle in 2 s. White dwarf and Gravity never flash: their changes are
  smooth and under 1 Hz. The Ultra glow eases over about 0.6 s, so it never flashes. The glitch on the
  word "Ultra" is a soft colour and 1.5 px lift wave that passes through the letters from left to
  right (a full pass every 3.6 s, each colour change over about 0.3 s), with no change of
  brightness, and it is off with reduced motion.

## 7. Risks and Open Items

| Risk | Response |
|---|---|
| Realistic shadows or depth expose an impossible join | Build the triangle first and get the owner's approval |
| Animated backgrounds cost too much | Measure each; quality levels reduce detail |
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
| M6 | System helper, quality levels, hardening | Readings and Very high gating work on both systems; no oscillation; 8 hour run passes |
| 0.6.0 | Music bubble and media control through the helper | Title and the three buttons work with Spotify and Music on macOS and with Spotify and a browser tab on Windows; every zero-trust check refuses as specified |

## 9. Success Criteria

- The owner leaves it running on the second monitor for a working day without it stuttering,
  sleeping or getting in the way.
- Every illusion reads as intended.

## 10. Decisions Log

| Decision | Choice |
|---|---|
| Meaning of "illusion" | Optical illusions |
| Triangle motion | Wheel spin in the screen plane |
| Other view-dependent shapes | Float; the cube turns only when its Swivel switch is on (0.5.0, named Spin before 1.1.0). The trident was removed in 0.5.0 |
| Penrose stairs | Removed |
| Backgrounds | All animated: eight illusions, four of them with an Enchant effect (1.2.0, four from 1.4.0) |
| Stopping motion | A motion slider each for object and background; 0 stops that layer. No pause button |
| Direction (object) | One two-way control, clockwise or counter-clockwise, for the shapes that turn (three with Wheel on, and the cube with Swivel on) |
| Panel order | Home: Presets, Quick changes, Customise. Customise: Presets, Look, Motion, Effects, General, Background mode, Screensaver, Performance, Notifications |
| Object while the panel is open | Moves to the centre of the uncovered area |
| Fraser spiral | Concentric rings of tilted black and white dashes on a flat middle tone, not dimmed |
| Cafe wall motion | Neighbouring rows slide opposite ways |
| Colour | The object and the background each have a preset, hue and strength, chosen by a selector under Colour. Breathe and Rainbow tiles per layer (Effects) and a Colour speed per layer (Motion) are in Customise. The panel stays a fixed neutral grey (0.5.0) |
| Object effects | Two independent switches: White dwarf, and Gravity, which bends the background round the object's own shape at High and above. The Sun look was dropped (0.5.0) |
| Stack | Vite, TypeScript, Three.js, no React |
| Platforms | Desktop, macOS and Windows |
| Resource readings | Local helper, since a web page cannot read them |
| Media control | Through the same helper, with zero-trust request checks, a fixed list of six actions and no other power (0.6.0) |
| Frame timing in Auto | Reacts within seconds, without waiting for the next 15 s reading |
| Sound reactions | The helper meters the system audio (numbers only) for the background and colour reactions (0.7.0); sound effects played by the app stay out |
| Notifications | HomeBase pushes signed messages from apps it runs, such as PRDashboards, to the helper, which relays cleaned text to the page as a toast and a short background reaction (0.8.0) |
| Versioning | Bump on every merge; a major bump only on the owner's word |
