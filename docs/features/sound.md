# Sound

Status: Built. PRD: [5.3](../PRD.md#53-backgrounds), [5.5](../PRD.md#55-colour), [6.2](../PRD.md#62-security-and-privacy). Spec: [8](../TECH_SPEC.md#8-security), [9](../TECH_SPEC.md#9-system-helper-api). Related: [match-pace.md](match-pace.md), [system-helper.md](system-helper.md), [backgrounds.md](backgrounds.md), [colour.md](colour.md), [input.md](input.md), [quality.md](quality.md).

## Purpose

Lets the backgrounds and the colour react to what the computer is playing, and feeds
[Match pace](match-pace.md). The helper listens to the
system output and sends the page four numbers (loudness, bass, mid, treble), about 60 times a second (0.11.0; it was
three numbers, 30 a second). The mid band was added for the Ultra glow; it is not a full spectrum.
Sound capture is not supported on Linux, so there the glow stays at its base strength.
The sound itself is analysed in memory and thrown away: never recorded, stored or sent.

## Data model

Saved settings: `soundLevel` and `soundFrequency` (the Reactions switches), `soundPace` (see
[match-pace.md](match-pace.md)), `soundSensitivity`
(0.25 to 2 in steps of 0.05, default 1: a gain on the three numbers), `soundSensitivityObject` and
`soundSensitivityBackground` (0.10.0, the same range, step and default: one more gain for that
layer's Sound pulse and Sound hue only) and the per-layer colour
switches `soundPulseObject`, `soundHueObject`, `soundPulseBackground` and `soundHueBackground`
(booleans, all off). Runtime store fields: `soundAvailable`, `soundReason`
(`unsupported`, `needs-permission`, `needs-swiftc` or `null`) and `soundListening`.

`GET /api/audio`: `{ "available": boolean, "reason": "unsupported" | "needs-permission" | "needs-swiftc" | null }`.
`GET /api/audio/stream`: `application/x-ndjson`, one line `{"l":0.420,"b":0.310,"m":0.200,"t":0.100}` about 60
times a second. `l` is loudness (a soft log curve from -60 dB to 0 dB), `b` is bass energy (20 to 250
Hz), `m` is mid energy (250 Hz to 4 kHz) and `t` is treble energy (4 to 12 kHz), each 0 to 1. Bass,
mid and treble are divided by a slowly falling peak (half-life about 10 s; the decay is 0.998850 a
frame at 60 frames a second), so quiet and loud music both fill the range.

`SoundLevels` (page, one preallocated object): `level`, `bass`, `mid`, `treble`, `beat`, `trebleBeat`,
`fresh`. Smoothing: attack 40 ms, release 250 ms. A beat is a value of at least 0.4 that is at least
0.25 above its running mean, with a 0.5 s pause after it, so at most 2 a second. `fresh` is true when
numbers arrived in the last 500 ms. The detector's running mean follows with a time constant of
650 ms using the time between lines (it was a fixed 0.05 a line, tuned at 30 lines a second), so
beats are the same at 60 lines a second. `mid` is smoothed like the others and drives only the
Ultra glow (`Viewport.stepBloom`): base strength 0.6 plus up to 0.5, eased with a 0.6 s time
constant, and held at the base with no fresh sound, with no sound effect on (Match pace alone), or
with reduced motion.

## Code map

- Desktop app (Rust): [audio/macos.rs](../../src-tauri/src/audio/macos.rs) (the Core Audio tap, the
  version gate, the sample mixing), [audio/windows.rs](../../src-tauri/src/audio/windows.rs),
  [audio/analyzer.rs](../../src-tauri/src/audio/analyzer.rs) and the lifecycle in
  [audio/mod.rs](../../src-tauri/src/audio/mod.rs).
- Helper: [audio/handler.ts](../../services/system-helper/src/audio/handler.ts) (routes, stream with
  backpressure), [audio/capture.ts](../../services/system-helper/src/audio/capture.ts) (the one child,
  lifetime, validation), [audio/types.ts](../../services/system-helper/src/audio/types.ts) (line
  parser, body builders), [audio/service.ts](../../services/system-helper/src/audio/service.ts),
  [audio/windows.ts](../../services/system-helper/src/audio/windows.ts),
  [audio/macos.ts](../../services/system-helper/src/audio/macos.ts) (probe, hash-named local
  compile), [line-splitter.ts](../../services/system-helper/src/line-splitter.ts), the shared guard
  [media/guard.ts](../../services/system-helper/src/media/guard.ts).
- Capture programs: [audio.ps1](../../services/system-helper/scripts/audio.ps1) (inline C#, WASAPI
  loopback) and [audio-tap.swift](../../services/system-helper/scripts/audio-tap.swift) (Core Audio
  process tap).
- Page: [sound/audio-stream.ts](../../apps/web/src/sound/audio-stream.ts),
  [sound/sound-controller.ts](../../apps/web/src/sound/sound-controller.ts),
  [sound/sound-levels.ts](../../apps/web/src/sound/sound-levels.ts); the loop reads
  `SoundController.levels` in [viewport/loop.ts](../../apps/web/src/viewport/loop.ts).

## Key flows

1. Start-up: one `GET /api/audio` sets `soundAvailable` and `soundReason`. It is asked again when the
   tab returns, only while unavailable and at most every 30 s, and after a stream that gave nothing.
2. The stream runs only when all hold: Sound level, Sound frequency, any of the four per-layer
   Sound pulse and Sound hue switches, or Match pace is on (`wantsStream`; `wantsSound` is the sound
   effects without Match pace); the tab is visible; the helper says available; the governor level in use is not Low
   (manual Low and Auto dropping to Low both count). Otherwise the fetch is aborted, which closes the
   connection, and the helper stops its child within 2 s. A failed stream retries after 2, 4, 8 s up
   to 30 s.
3. Helper: a valid stream request opens the audio session. A new valid stream ends the previous one
   (one at a time). The child starts, its lines are checked (numbers finite, clamped to 0 to 1, lines
   over 256 characters dropped, frames closer than 12 ms dropped, so at most about 80 a second forwarded) and written to the response.
   When `res.write` returns false, frames are dropped until `drain`, never queued. The stream ends
   when the request closes.
4. Sound sensitivity: each frame from the stream is multiplied by `soundSensitivity` (loudness,
   bass, mid and treble each) and passed through the soft curve to 0 to 1 (`applyGain`) before `SoundAnalyser.push`, so beats,
   the Sound level strength, Sound pulse and Sound hue all follow it, and a change applies from the next
   frame. The gain is read from the store, so nothing is allocated. The helper sends the
   unscaled numbers, and Match pace reads them unscaled. The Sound sensitivity slider (Reactions section; shown only while Sound level or Sound frequency is on, with its "Off" status line, 0.28.0) has 1x in the middle of its track (see
   [app-shell.md](app-shell.md)).
   Soft curve (0.10.0): `softCurve` in `sound-levels.ts` replaced the hard clamp at 1, which made
   loud music saturate above about 1.5x and the beats less distinct. Values up to 0.7 pass
   unchanged; above that the value is `0.7 + 0.3 x tanh((v - 0.7) / 0.3)`, which has the same value
   and slope at the knee and approaches 1 without reaching it. Negative and NaN values give 0.
   `softCurve` and its inverse `softCurveInverse` are exported, with `regain(y, gain)`, which re-applies a
   gain to a value already on the curve (`softCurve(softCurveInverse(y) x gain)`), and is an exact
   identity at gain 1.
   Per-layer sensitivity (0.10.0): `ColourFx.step` multiplies on top of the already scaled levels.
   Sound pulse uses `regain(level, layerGain)`; Sound hue uses
   `regain(treble, layerGain) - regain(bass, layerGain)`. This equals curving the raw value times
   both gains, so nothing is curved twice and a layer gain of 1 behaves as the global slider alone. Object and background each use
   their own value, so the global slider stays the master. The loop copies the two values into the
   reused `ColourSettings` object each frame, so nothing is allocated. Background colour effects
   are worked out from the same `ColourFx` uniforms, so they follow it too.
5. Frame loop: `SoundController.step` fills `levels`. Sound level gives each background the smoothed
   loudness (0 when off). Sound frequency pushes a beat into the input queue (see Rules).
6. Windows: `audio.ps1` compiles inline C# with `Add-Type` and captures the default playback device
   by WASAPI shared-mode loopback (COM interop: `IMMDeviceEnumerator`, `IAudioClient` with
   `AUDCLNT_STREAMFLAGS_LOOPBACK`, `IAudioCaptureClient`), float32 or int16 including
   `WAVE_FORMAT_EXTENSIBLE`, mixes to mono, and every 16 ms (a 1 ms timer period is requested with `timeBeginPeriod` and given back at the end,
   so frames are not rounded to the 15.6 ms tick; the loop sleeps until the next frame, about 60 wakeups a second) analyses with biquad filters: bass is a 20
   Hz high-pass then a 4th-order 250 Hz low-pass, mid a 20 Hz high-pass, a 4th-order 250 Hz
   high-pass, then a 4th-order 4 kHz low-pass, treble a 4th-order 4 kHz high-pass then a 12 kHz
   low-pass. Filters are cheaper than an FFT and robust. If the capture fails (for example the device is
   removed), it waits 1 s and opens the new default device.
7. macOS 14.2 or later: the helper checks `os.release()` and `xcode-select -p` (so that
   `/usr/bin/swiftc` never opens the installer dialog). On the first stream it hashes
   `audio-tap.swift` (SHA-256, first 16 hex), writes that copy and compiles it with
   `/usr/bin/swiftc -O -o <bin> <copy>` (120 s timeout) into
   `.start-cache/audio-tap/<hash>/audio-tap`, folder mode 0700, binary renamed into place after the
   build. It runs the binary only from the folder of the current hash, and only if the folder and
   file are owned by this user, are not links and are not group or world writable. The program uses a
   Core Audio process tap (`CATapDescription` stereo global tap) in a private aggregate device and the
   same analysis. macOS asks once for System Audio Recording permission.
   In the desktop app on macOS the same tap runs in-process (see
   [desktop-app.md](desktop-app.md)): no `xcode-select`, no `swiftc`, no Swift program, no child.
   `audio/macos.rs` reads `kern.osrelease` (Darwin 23.2 or later, else `unsupported`), then on the
   first stream creates the same private unmuted stereo global tap and private aggregate device
   through the `objc2-core-audio` bindings, reads the tap format (32-bit float linear PCM, sample
   rate from 8 kHz to 384 kHz, else `unsupported`) and feeds the shared Rust analyser at that rate
   from an IO block on Core Audio's real-time thread (`try_lock`, a busy lock drops one buffer,
   no allocation). A thread takes a frame every 16 ms and tears down the IO proc, the aggregate
   device and the tap on every path. A refused tap, aggregate device or start is `needs-permission`.
   `needs-swiftc` is never reported by the desktop app; the page still knows it for the Node helper.
8. Other systems report `{"available":false,"reason":"unsupported"}` and the stream ends at once.

## Outside calls

In the desktop app the capture is in-process: on Windows a thread on WASAPI shared-mode loopback
(default playback device), on macOS a thread on a Core Audio process tap, the same filters and
16 ms frames, no PowerShell, no Swift and no child (see [desktop-app.md](desktop-app.md)). The
rest of this section describes the Node helper.

The page calls only `GET /api/audio` and `GET /api/audio/stream`, with `X-Illusion-Client: 1`,
`credentials: 'omit'` and `cache: 'no-store'`. The helper runs Windows PowerShell 5.1 by absolute
path (Windows) or
`/usr/bin/xcode-select -p`, `/usr/bin/swiftc` and the compiled program (macOS), all by absolute path,
without a shell, with fixed arguments. No network.

## Rules and invariants

Loudness changes strength, never speed. Sound level may only make a background's look stronger or
weaker: it never changes the pattern clock, phase, scroll or drift. It may scale how far a pattern
bends (grid wobble, wave height, sheet heave). At silence the picture is the same as with Sound level
off. What each background does is in [backgrounds.md](backgrounds.md).

The enchanted versions follow the same settings and beats: Deep tunnel's rims glow brighter, Stardust
sea's waves grow taller and its crests brighter, Gravity sheet heaves more, and a bass beat starts
their key effect (see [rich-effects.md](rich-effects.md)). The Black hole brightens with Sound level,
and a bass beat sends a space ripple.

- Zero trust: the audio paths get exactly the checks of a media state `GET` (path allow-list,
  single Host, `GET` only, `OPTIONS` 405, no query, `X-Illusion-Client: 1`, `Origin` when present
  must be this page, `Sec-Fetch-Site` `same-origin` or `none`, no body), no `Access-Control-*`
  header, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `X-Accel-Buffering: no`.
  A failed check starts no process.
- At most one stream and one child. The child stops within 2 s after the last stream closes and when
  the server closes or the process exits, and restarts at most once every 30 s after a crash.
  Its stdin accepts no commands; it is only used to see that the helper is gone. Audio values are
  never logged, stored or sent beyond the page.
- Sound level (the shader changes the strength of the look, always from the eased loudness, so
  nothing jumps) and Sound frequency never run at background speed 0: a frozen
  background ignores sound, like key presses. Reduced motion holds the colour, so sound does not move
  it.
- Sound frequency: a bass beat (the scintillating grid: a treble peak) calls
  `DomInputSource.pushBeat(x, y)` with a point 0.3 to 0.7 from the centre. It writes into the key
  queue, gated by `soundFrequency` and not by `keyboardReactions`, and shares its cap of 8 pending
  and 8 running instances. At most 2 beats a second, and the scintillating grid keeps its 0.7 s
  real-time gap, so nothing flashes more than 3 times a second.
- The loop stays awake for sound colour only while a layer's Sound pulse or Sound hue switch is on,
  that layer is not held (a hidden object does not listen), the stream is listening and numbers are fresh. When the audio stops
  (`fresh` false) the colour eases back to the base, then the loop idles again. Nothing allocates per frame; parsing allocates per network line,
  outside the frame loop. No storage write in the loop.
- At Low quality (manual Low or Auto choosing Low) the stream is stopped, and the panel greys out
  every sound control (Sound level, Match pace, Sound frequency, the four per-layer switches and the three
  Sound sensitivity sliders) with the title "Sound is paused at Low quality". This is display
  only: nothing saved is changed, and the controls come back as they were when Low ends. A missing
  helper takes precedence and shows its own reason. See [app-shell.md](app-shell.md).
- Colour: see [colour.md](colour.md). With no audio the sound colour switches rest at the base colour.

## Tests

Planned (not written yet, deferred by the owner): guard tests for `/api/audio` and
`/api/audio/stream` (wrong Host, missing header, foreign `Origin`, `Sec-Fetch-Site: cross-site`,
`OPTIONS`, query, body, wrong method, unknown sub-path, no `Access-Control-*`), the line parser
(non-numbers, NaN, huge values, long lines), the stream limit (a second stream ends the first),
backpressure (frames dropped, never queued), child lifetime with a fake child (start on open, stop
within 2 s, restart gap, server close), the macOS hash folder and ownership checks, the analyser
(attack and release, freshness) and the beat detector (rate at most 2 a second), Low pausing the
stream, hidden tab pausing it, backoff 2, 4, 8 to 30 s, the sound switches disabled with each reason,
and Playwright with a fake audio helper for the reactions and the per-layer sound colour switches.

Written: [sound-level.spec.ts](../../e2e/sound-level.spec.ts) fakes a loud stream on every plain and
enchanted background. It reads the uniforms sent to WebGL and checks that the loudness arrives and
the pattern clock keeps its speed.

## Known gaps and decisions

- The desktop app's macOS tap (`audio/macos.rs`) has been run on a Mac: the capture was confirmed
  silent because the IO proc id was passed to Core Audio with the wrong layout (a doubled
  `Option`), so the audio callback was never attached; 0.14.1 fixes that. If the default output changes during a stream, it keeps the old tap; the Windows meter re-opens
  only when its capture fails, such as when the device is removed: a known gap.
- Not run on Windows yet (the build session had Linux only). The PowerShell C# and the
  Swift are reviewed against the Core Audio APIs but not compiled; the owner must try them.
- macOS 14.2 is the first version with process taps. If the permission is denied the tap may deliver
  silence instead of an error, so the status can say Listening while nothing reacts.
- Decision: the capture programs are shipped as source and compiled on the user's machine, so no
  binary of unknown origin is ever run.
- Decision: no FFT. Two band filters per band are cheap and enough for bass, mid and treble.
- The 0.11.0 mid band and 60 a second rate in `audio.ps1` and `audio-tap.swift` could not be
  compiled or run in the build session (Linux only); the owner must try them on Windows and macOS.
