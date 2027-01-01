# Quality

Status: Built. PRD: [5.6](../PRD.md#56-quality). Spec: [6](../TECH_SPEC.md#6-quality-logic). Related: [system-helper.md](system-helper.md), [rich-effects.md](rich-effects.md).

## Purpose

Manual levels (from 0.11.0 including Ultra; from 0.18.0 Very high is a real step between High and Ultra) or Auto, which lowers resource use when the computer is busy.

## Data model

`quality` and `richFps` (30 or 60, default 30). The level in use, power, CPU and memory are runtime state. Performance
says which level Auto is running (inside the scene only).

## Code map

- [governor.ts](../../packages/quality/src/governor.ts) and [levels.ts](../../packages/quality/src/levels.ts):
  the pure logic and the limits.
- [controller.ts](../../apps/web/src/quality/controller.ts): applies a level to the viewport, loop
  and backgrounds, and feeds the Compute Pressure state in.
- [system-poller.ts](../../apps/web/src/quality/system-poller.ts): the reading chain.
- The Quality control and the 60 fps switch are in [panel.ts](../../apps/web/src/app/panel.ts).

## Key flows

1. Frame samples and readings feed the governor.
2. A level change adjusts pixel ratio and render scale, background detail and the version of the
   background and the finish (in `controller.ts`, only when the level changes). A new canvas size or
   colour space, from a level change or a window resize, is applied at the start of the next drawn
   frame, since it clears the canvas. The frame cap is
   applied whenever it differs: while Enchant or a finish is in use it is 30 at High, 30 or 60
   (`richFps`) at Very high and Ultra, and the level's own cap at Medium and Low (`frameCapFor`). The
   governor takes its overload budget from the same function, so an enchanted background held at 30
   does not make Auto step down, and sustained misses at 30 still do.
3. Power state greys or restores Ultra and Very high. Manual Ultra and Very high are allowed only on mains. On
   battery or unknown power they run High and show why ("Ultra needs mains power. Running High on
   battery.", or "... needs confirmed mains power. Running High until it is known."), and return
   when mains is confirmed. A machine without a battery counts as mains. Auto never picks Ultra:
   its ladder is `AUTO_ORDER` (Very high, High, Medium, Low) and nothing in it changed.
4. "Quality" is a segmented control on one row: Auto, Ultra, Very high (id `max`),
   High, Medium, Low. The label was "Max" before 1.4.0; the id and saved values did not change. Ultra and Very high are disabled
   while power is not mains. Choosing Very high or Ultra from another level turns the 60 fps switch on
   (`richFps` 60), leaving them sets 30, and moving between the two keeps the choice
   (`qualityPatch`). Below them, Auto included, the switch is off and disabled, and the effects run
   at 30 even when Auto reaches Very high or a saved `richFps` is 60 (`effectiveRichFps`). "Ultra" has a glitch effect: `glitchText` builds one span per letter (`.glitch`, inside a
   `.glitch-word` with `aria-label="Ultra"`, the letters `aria-hidden`), and a soft wave of colour
   (cyan, then magenta, then cyan) and a 1.5 px lift passes through the letters from left to right,
   then rests. Every letter runs the same 3.6 s CSS animation (`--cycle`), delayed by `--i` times
   `--step` (0.14 s); the shimmer is the first 40% of the cycle. Only `transform` and `color` change,
   with no timers. Off under reduced motion (the `.reduce-motion` class and the media query).
5. While the level in use is Low, the effective motion speed of each layer is the lesser of the
   saved speed and 2x (`effectiveObjectSpeed` and `effectiveBackgroundSpeed` in the store). The
   saved speed is untouched and applies again when the level leaves Low. The motion sliders grey
   the 4x and 8x stops and show a note; see [app-shell.md](app-shell.md).
6. The page polls `/api/system` every 15 s in every mode. One reading is chained after
   the last one finishes (`setTimeout`, never overlapping), it pauses while the tab is hidden, and a
   return to the tab reads at once only when 15 s have passed since the last reading
   finished, otherwise it waits the rest, and never while a reading is still running (a return to
   the tab during a slow read adds no second read behind it). A Battery Status API event asks for a
   reading through the same chain. The settings window has no quality controller: it runs a second
   `SystemPoller` (stopped by `stop()`) only while its Performance page is shown and the window is
   visible, to fill the CPU and Memory figures; it never sets the level.
7. Sound (0.7.0): while the level in use is Low (manual Low, or Auto dropping to Low) the sound stream
   is aborted and the helper stops capturing; the status line says "Paused at Low quality" and, from 0.10.0, every sound control is greyed out
   (display only, saved values untouched). It
   resumes when the level leaves Low. See [sound.md](sound.md).

## Outside calls

`GET /api/system` once every 15 s.

## Rules and invariants

Background mode (0.21.0, see [background-mode.md](background-mode.md)): the wallpaper page calls `governor.setCap(level)` (`setCap(null)` removes it): High with one or two wallpaper windows and Medium with three or more (see [screens.md](screens.md)), so Auto never goes above that level (the ladder's Very high step is skipped, and with Medium the High step too); a manual Very high or Ultra is left alone. Before 0.25.0 this was the boolean `setCapHigh`. It is runtime only and never saved. The frame loop has a second cap that the wallpaper asks for (`setSlow`) while windows cover the desktop; it eases down to 10 fps and back (`SlowEase` in `slow-ease.ts`, timing in [background-mode.md](background-mode.md)) and the loop uses the lower of it and the level's cap. The wallpaper also stops the loop (and the sound capture) while paused. Neither changes any saved setting.

See TECH_SPEC section 6. A frame sample is sent only for a frame the loop actually drew while
something animated: a motion speed above 0 (reduced motion counts as speed 0), a colour or effect
animation (breathe, rainbow, sound colour), the star look or a background slant still settling, or
the glow easing. A redraw with nothing animating, a frame during a live thumbnail preview or a
thumbnail draw, and a frame that took longer than `MAX_SAMPLE_MS` (1000 ms in `loop.ts`) are not
sent: such a frame is a stall (a shader compile, a long idle gap, a paused window), not load, and
one of them would add its whole length to the overload time and drop Auto a step. Frames held back by the slow cap (a covered wallpaper), easing included,
are not sent either, so Auto does not drop for them; when the cap has eased away the governor is disturbed, as after a resize. The governor
also ignores samples while hidden and for 2 s after a resize, tab return or level change. A frame sample is the time between rendered frames; overload is a frame over 1.5 times the
level's budget (55 fps for Very high). Frame-driven lowering never goes below Low (the offset is capped and re-clamped when readings lower
the level), so recovery takes one calm period per step actually taken. The governor is a plain mutable class with no allocation per frame
and takes time as an argument.

## Tests

Present: Vitest in `packages/quality/src/*.test.ts` (`pnpm test`): the level table, every CPU and
memory threshold, the raise margin and readings, power rules, manual Very high and Ultra without mains
power, `setCap` (High, Medium, moving between caps, off, Ultra as no cap), compute pressure, the overload and calm timers, the failed-lift back-off and its
cap, the ignore windows after a change and a disturb, and the slow ease (`slow-ease.test.ts`).

Playwright: [quality-switch.spec.ts](../../e2e/quality-switch.spec.ts) checks that a level change and a
window resize draw over the cleared canvas before the next animation frame.

Planned: Playwright with a fake helper, and a test that samples are not sent when both speeds are 0
(the caller's rule). Not written yet (deferred by the owner).

## Known gaps and decisions

- Enchant and the finishes: `rich` in the level table is `full` (Ultra, Very high), `light` (High) or
  `classic` (plain: Medium, Low). "Enchant, Liquid and Stardust at 60 fps" sits under Quality and is greyed below Very high. See [rich-effects.md](rich-effects.md).
- CPU and memory limits are proposed values. The frame-timing recovery times are also proposed.
- Level parameters: Very high has no cap, native pixel ratio, detail 3, and (0.18.0) background samples 4,
  object samples 4 (clamped to the card's `maxSamples`), field size 512, dither and Mobius segments
  216 by 14. High 60 fps, ratio up to 2. Medium 30 fps, ratio up to 1.5, scale 0.85. Low 20 fps,
  ratio 1, scale 0.7. High, Medium and Low have samples 1, field size 256, object samples 0 (the
  object is drawn straight to the canvas), no dither and segments 144 by 10.
- Ultra (0.11.0): as Very high plus motion blur, bloom, wide gamut, object samples 8 and Mobius segments
  288 by 20. Motion blur, bloom and wide gamut are Ultra only. Frame samples are ignored in every
  manual mode. Any change of the field size or the Mobius segments (High to Very high, Very high to Ultra, and
  back) rebuilds the live object and resets its turn and bob; a change between other levels does
  not. Very high and Ultra share the 512 texel shadow baker (kept across Very high and Ultra, made when
  leaving 256 and disposed when returning to it). The object layer has a fixed sample count, so
  Very high (4) and Ultra (8) each get their own layer, swapped at the change; where the card offers
  fewer samples both count the same and the layer is kept. Bloom off skips the glow passes.
  It needs WebGL2 features that every supported browser has; Display P3 is used only where the
  screen reports `(color-gamut: p3)` and the context accepts `drawingBufferColorSpace`, otherwise
  (Firefox, Linux WebKitGTK, sRGB screens) it stays sRGB with no error. Apple GPUs often offer 4
  samples, which is then what the object layer gets. Ultra is heavy: use it on a machine on mains
  power with a capable GPU.
- Linux power (0.11.0): the helper reads it from `/sys/class/power_supply`, so Very high and Ultra can run
  on Linux (before, Linux power was always unknown and both ran High). A machine with no battery
  counts as mains.
- Ultra and Very high memory: the object target is RGBA8 and box sized (the object plus its shadow and a
  48 px glow pad), made in multiples of 64 px and reused. A 1000 x 1000 px box at 8 samples (RGBA8
  plus depth) is about 64 MB, and about 32 MB at Very high's 4 samples. Details in [star-look.md](star-look.md). `LevelParams.bloom` false skips
  the glow passes.
- High performance GPU: the renderer is made once. If the saved level at start is Ultra it asks for
  `powerPreference: 'high-performance'`, otherwise `'default'`, so laptops do not wake the discrete
  card for other levels. Switching to Ultra mid-session keeps the current context; the next launch
  uses the high performance card. Browsers on macOS with two GPUs honour the hint. Chrome and
  WebView2 on Windows generally pick the GPU per app from the Windows Graphics settings, so the
  owner may need to set the browser to "High performance" there.
- Very high is heavier than before 0.18.0 (it was High without the frame cap): it supersamples the
  background four times and draws the object through a 4 sample layer. On mains power Auto moves
  up to it once two readings in a row are low (CPU under 35% and memory under 85%); Auto starts
  at High until the first readings arrive. Auto steps down from it as before. A new Very high on a slow GPU shows as Auto dropping
  to High after sustained slow frames.
- A lift of the frame limit counts as failed when overload returns within 15 s; the wait then
  doubles, up to 16 minutes.
