# Input

Status: Built. PRD: [5.7](../PRD.md#57-behaviour). Spec: [10](../TECH_SPEC.md#10-front-end). Related: [backgrounds.md](backgrounds.md).

## Purpose

One normalised view of cursor and keyboard that can take more sources later.

## Data model

`{ x, y, present, keyCount, keyX(i), keyY(i), clearKeys(), pushBeat(x, y), pushNotice(x, y) }`, with positions from 0 to 1 from the
top-left. `keyX(i)` and `keyY(i)` are where pending press `i` sits on a physical keyboard layout.
At most 8 presses are pending, kept in one preallocated `Float32Array`, so a press allocates
nothing.

Key layout: [key-layout.ts](../../apps/web/src/input/key-layout.ts) maps `KeyboardEvent.code`
(the physical key, so it does not depend on the keyboard language) to a point on a staggered
keyboard of 15 key units across and 5 rows: digits, QWERTY, home, bottom letters and the space bar.
Row centres are at y 0.1, 0.3, 0.5, 0.7 and 0.9; x is the key's centre over the 15 units. It is
built once. Numpad, arrows and function keys are not mapped: they get a random point from 0.1 to
0.9 on both axes.

## Code map

[input-source.ts](../../apps/web/src/input/input-source.ts): the `InputSource` interface, the DOM
source and a null source for thumbnails.
[key-layout.ts](../../apps/web/src/input/key-layout.ts): the key code to layout position table.

## Key flows

Page events update the source; backgrounds read it each frame and start one effect per pending
press. The frame loop clears the pending presses after every tick that does not return early on the
frame cap, including a tick that skips drawing because both speeds are 0. A background at speed 0
is not updated, so it does not react, and presses sent meanwhile are dropped rather than played
later. Pending presses are also cleared when the window loses focus.

Sound beats (0.7.0): the frame loop calls `pushBeat(x, y)` when a bass beat (or, for the scintillating
grid, a treble peak) arrives while the background runs at a speed above 0 with fresh audio, and Sound
frequency is on. The point is the centre jittered to 0.3 to
0.7 on both axes. It writes into the same preallocated queue as a key press and is cleared the same
way. It is gated by `setBeatsEnabled` (the `soundFrequency` setting), not by the Keyboard switch.

Notice reactions (0.8.0): `pushNotice(x, y)` writes into the same queue for a notice from HomeBase
(see [notifications.md](notifications.md)). It is not gated by `soundFrequency` or the Keyboard
switch; the caller checks `notificationReactions`. The frame loop's `markDirty` keeps the press from
being dropped while the scene is idle. A null source ignores it.

## Outside calls

None.

## Rules and invariants

Key content is never stored or sent: only a layout position is kept for each press, and the key
code is dropped as soon as it is mapped. At most 8 presses are pending; more are dropped. They are
cleared on window blur and whenever the background does not update. Ignore menu keys (Tab, Escape,
Enter, modifiers), modified shortcuts, key repeat, and keys pressed inside the menu (its dialogs
included; the shortcut recorder takes every key while it listens, see
[settings-overlay.md](settings-overlay.md)). The space bar
reacts, because a space inside the menu is already ignored. Cursor presence ends when the pointer
leaves the page or the window loses focus. With the Cursor switch off (`cursorReactions` false)
`present` stays false and pointer moves are ignored, so cursor effects ease out as if the pointer had
left. The enchanted Fraser spiral also reads the pointer as it is, to leave ripples on its water
([rich-effects.md](rich-effects.md)). With the Keyboard switch off (`keyboardReactions` false) presses are not queued and the
pending ones are cleared when it is turned off. The app sets both through
`setCursorEnabled`, `setKeyboardEnabled` and `setBeatsEnabled` (Sound frequency) from store subscriptions;
backgrounds are unchanged. The wallpaper (background mode, see [background-mode.md](background-mode.md)) passes false to the first two whatever is saved (a runtime override, never saved), so it ignores the cursor and the keyboard; the sound reactions stay. In that mode the menu also hides the Cursor and Keyboard tiles ([app-shell.md](app-shell.md)).

`pushBeat` shares the cap of 8 pending entries and drops extras. The detector allows at most 2 beats
a second. A null source ignores it. `pushNotice` shares the cap of 8 pending entries.

## Tests

Planned: unit for normalisation, ignored keys, the layout table (every code maps inside 0 to 1, rows
and neighbours in order, unknown codes get a point in range), pending cap of 8, no allocation per
press, cleared on blur, no reaction or replay while stopped (including with both speeds at 0), and the two switches (no
presence with the cursor off, nothing queued and pending cleared with the keyboard off).
Tests are not written yet (deferred by the owner).

## Known gaps and decisions

No input from other applications. A later helper may add it.
