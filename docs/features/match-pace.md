# Match pace

Status: Built. PRD: [5.3](../PRD.md#53-backgrounds). Spec: [10](../TECH_SPEC.md#10-front-end). Related: [sound.md](sound.md), [presets.md](presets.md), [settings.md](settings.md), [app-shell.md](app-shell.md), [quality.md](quality.md).

## Purpose

Slow songs move the object and the background below their slider speed, fast songs above it. It is
off by default.

## Data model

- `soundPace` (boolean, default false): the "Match pace" tile (`#sound-pace`) under Customise,
  Effects, Reactions, between Sound level and Sound frequency. It is part of a preset. The `sound`
  prefix keeps the tile out of the hover try.
- The pace is a factor from 0.6 to 1.5 on the slider speed. It is runtime only: nothing about the
  audio is stored or logged.
- Tracker state (`PaceTracker.state`): `bpm`, `confidence`, `busy` (onsets a second), `target`,
  `pace` and `listening`.

## Code map

- [tracker.ts](../../packages/pace/src/tracker.ts): `PaceTracker` and `paceFor`, pure, time passed in.
- [sound-controller.ts](../../apps/web/src/sound/sound-controller.ts): feeds and steps the tracker,
  `pace`, `wantsSound` and `wantsStream`.
- [loop.ts](../../apps/web/src/viewport/loop.ts): applies `pace` to the two motion clocks.
- [panel.ts](../../apps/web/src/app/panel.ts): the tile, its picture (a note with speed lines) and
  the sound status line.

## Key flows

1. The audio stream of [sound.md](sound.md) opens while Match pace or a sound effect is on.
2. While `soundPace` is on, each frame goes to the tracker as it came, before Sound sensitivity.
3. Onsets: rises in the log of bass, mid and treble, 50 a second, so volume mostly cancels.
4. Tempo: every half second the last 9 seconds are correlated with themselves for 50 to 200 BPM and
   added to a running average (time constant 12 seconds). The tempo is read from that average, with
   a preference for tempos near 105.
5. Half or double: the reading that best fits the averaged number of onsets a second wins. Once a
   tempo is held, moving to double it costs much more than moving to half.
6. New song: when the newest 9 seconds have a clear repeat unlike the average for 2 seconds running,
   the average starts again, and for 12 seconds no octave is favoured.
7. Pace: mostly tempo, a little busyness; 1x near 108 BPM. An unsure reading does not replace the
   held one, and low confidence pulls the pace towards 1x. It eases with a time constant of 2.2
   seconds. No frames for half a second, or two seconds of silence, give 1x.
8. The frame loop multiplies the object's and the background's motion time by the pace.
9. Turning the tile off, or the stream stopping (tile off with no sound effect on, hidden window,
   Low quality, wallpaper pause, a dropped connection), resets the tracker, so it never resumes from
   old history. The pace in use then eases to 1x with a time constant of 0.6 seconds, without a
   jump. While the tracker is on again, what is left of the old pace fades out at the same rate.

## Outside calls

None of its own. It uses the audio stream of [sound.md](sound.md).

## Rules and invariants

- Motion only: the object's movement and the background's pattern clock. Never strength, colour
  speed, colour, aura, key effects or blur.
- A layer at speed 0 stays still, so held speeds and reduced motion stay held.
- Independent of Sound level and the other sound effects: any combination works. With Match pace
  alone nothing else reacts to the sound, the Ultra glow included.
- Sound sensitivity does not affect it, and its slider does not show for Match pace alone.
- The status line, the greying and the reasons are those of the other sound tiles (Listening,
  Starting, Paused at Low quality or why sound is not available).
- It works in the main window and on the main wallpaper. Other monitors' wallpapers and the
  screensaver have no sound stream and stay at 1x, as with Sound level.
- Nothing allocates per frame. Audio values are never logged or stored.

## Tests

- [tracker.test.ts](../../packages/pace/src/tracker.test.ts): tempos, half and double, volume steps,
  silence, new songs, jitter, bad input and reset, on made-up frames.
- [match-pace.spec.ts](../../e2e/match-pace.spec.ts): the tile's place, default and saving; with a
  faked stream, a slow and a fast beat change the background's clock, off is 1x, and the stream opens
  and closes with the tile.

## Known gaps and decisions

The figures come from made-up songs and one real recording (a slow song of about 62 BPM). Other real
music may do worse.

- It takes about 6 to 20 seconds to settle on a new song. A change to exactly double the tempo with a
  similar sound takes longest, 20 to 30 seconds, and may not be picked up.
- Some songs read at half, double or a related tempo: sparse drum and bass at 174 reads as 87, some
  slow songs with busy hi-hats read as double, and syncopated grooves (funk, bossa nova) can read as
  4/3 or 2/3 of the true tempo.
- Waltzes and soft, sparse songs run a little slower than their tempo alone would ask.
- A long unclear passage drifts towards 1x (about 20 seconds near the start of the real recording).
- A busy passage of about 20 seconds or more, with hits half-way between the beats, can still double
  the pace until the next new song.
- Only one audio stream runs at a time, so two open windows of the app compete for it.
