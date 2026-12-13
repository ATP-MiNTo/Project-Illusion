//! System audio metering on Windows, in-process: WASAPI shared-mode loopback on the default
//! playback device (what you hear, not the microphone). One thread runs only while a page
//! stream is open. The sound is analysed in memory and thrown away: nothing is recorded, saved
//! or sent, and only four numbers leave this module. A port of the loopback code in
//! `services/system-helper/scripts/audio.ps1`.

use super::analyzer::{Analyzer, AudioFrame};
use super::{AudioSource, Availability, CaptureHandle, EndFn, FrameFn, Reason};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};
use windows::Win32::Media::Audio::{
    eConsole, eRender, IAudioCaptureClient, IAudioClient, IMMDeviceEnumerator, MMDeviceEnumerator,
    AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK, WAVEFORMATEX, WAVEFORMATEXTENSIBLE,
};
use windows::Win32::Media::{timeBeginPeriod, timeEndPeriod};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
    COINIT_MULTITHREADED,
};

/// One analysis frame every 16 ms, about 60 a second.
const FRAME: Duration = Duration::from_millis(16);
/// After the device goes away (headphones unplugged), try the new default every second.
const RETRY: Duration = Duration::from_secs(1);
/// How long `start` waits for the first open.
const OPEN_WAIT: Duration = Duration::from_secs(5);
const SILENT_FLAG: u32 = 0x2;
const MAX_SAMPLES: usize = 1 << 20;
const WAVE_FORMAT_PCM: u16 = 1;
const WAVE_FORMAT_IEEE_FLOAT: u16 = 3;
const WAVE_FORMAT_EXTENSIBLE: u16 = 0xFFFE;

pub struct WasapiLoopback;

struct Handle {
    stop: Arc<AtomicBool>,
}

impl CaptureHandle for Handle {
    /// Signals the thread, which ends within one frame. Never blocks.
    fn stop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
    }
}

impl AudioSource for WasapiLoopback {
    fn probe(&self) -> Availability {
        // A cheap answer that starts no capture. A device that cannot loopback is found out when
        // the first stream opens, and remembered for 30 s.
        Availability::OK
    }

    fn start(&self, on_frame: FrameFn, on_end: EndFn) -> Result<Box<dyn CaptureHandle>, Reason> {
        let stop = Arc::new(AtomicBool::new(false));
        let (tx, rx) = mpsc::sync_channel::<bool>(1);
        let thread_stop = Arc::clone(&stop);
        std::thread::Builder::new()
            .name("illusion-audio".into())
            .spawn(move || {
                let ran = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    run(&thread_stop, &tx, &on_frame);
                }));
                if ran.is_err() || !thread_stop.load(Ordering::SeqCst) {
                    on_end();
                }
            })
            .map_err(|_| Reason::Unsupported)?;
        match rx.recv_timeout(OPEN_WAIT) {
            Ok(true) => Ok(Box::new(Handle { stop })),
            _ => {
                stop.store(true, Ordering::SeqCst);
                Err(Reason::Unsupported)
            }
        }
    }
}

struct Capture {
    client: IAudioClient,
    reader: IAudioCaptureClient,
    channels: usize,
    float: bool,
    analyzer: Analyzer,
}

impl Drop for Capture {
    fn drop(&mut self) {
        // SAFETY: the client is valid until dropped. A failed stop changes nothing.
        let _ = unsafe { self.client.Stop() };
    }
}

/// Frees a `CoTaskMemAlloc` block on every path.
struct CoMem(*const WAVEFORMATEX);

impl Drop for CoMem {
    fn drop(&mut self) {
        // SAFETY: the pointer came from `GetMixFormat` and is freed once.
        unsafe { CoTaskMemFree(Some(self.0.cast())) };
    }
}

/// The default playback device in loopback, or `None` when that is not possible.
fn open() -> Option<Capture> {
    // SAFETY: COM calls on a thread that called `CoInitializeEx`; every pointer is checked and
    // the mix format is read by value and freed once.
    unsafe {
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
        let device = enumerator.GetDefaultAudioEndpoint(eRender, eConsole).ok()?;
        let client: IAudioClient = device.Activate(CLSCTX_ALL, None).ok()?;

        let format = client.GetMixFormat().ok()?;
        if format.is_null() {
            return None;
        }
        let guard = CoMem(format);
        let f = std::ptr::read_unaligned(format);
        let (tag, channels, rate, bits) = (
            f.wFormatTag,
            usize::from(f.nChannels),
            f.nSamplesPerSec,
            f.wBitsPerSample,
        );
        let float = match tag {
            WAVE_FORMAT_EXTENSIBLE => {
                // The sub-format GUID's first four bytes say float (3) or integer PCM (1).
                let ext = std::ptr::read_unaligned(format.cast::<WAVEFORMATEXTENSIBLE>());
                let sub = ext.SubFormat;
                match sub.data1 {
                    3 => true,
                    1 => false,
                    _ => return None,
                }
            }
            WAVE_FORMAT_IEEE_FLOAT => true,
            WAVE_FORMAT_PCM => false,
            _ => return None,
        };
        if !(1..=16).contains(&channels) || !(8000..=384_000).contains(&rate) {
            return None;
        }
        if if float { bits != 32 } else { bits != 16 } {
            return None;
        }

        // One second of buffer. Loopback is polled, so no event handle is needed.
        client
            .Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                AUDCLNT_STREAMFLAGS_LOOPBACK,
                10_000_000,
                0,
                format,
                None,
            )
            .ok()?;
        drop(guard);

        let reader: IAudioCaptureClient = client.GetService().ok()?;
        client.Start().ok()?;
        Some(Capture {
            client,
            reader,
            channels,
            float,
            analyzer: Analyzer::new(f64::from(rate)),
        })
    }
}

/// Reads every waiting packet into the analyser. False when the device is gone.
fn drain(cap: &mut Capture) -> bool {
    // SAFETY: the buffer from `GetBuffer` holds `frames * channels` samples of the mix format
    // until `ReleaseBuffer`; samples are read unaligned and never kept.
    unsafe {
        let Ok(mut packet) = cap.reader.GetNextPacketSize() else {
            return false;
        };
        while packet != 0 {
            let mut data: *mut u8 = std::ptr::null_mut();
            let mut frames = 0u32;
            let mut flags = 0u32;
            if cap
                .reader
                .GetBuffer(&mut data, &mut frames, &mut flags, None, None)
                .is_err()
            {
                return false;
            }
            let frame_count = frames as usize;
            let samples = frame_count * cap.channels;
            if samples > 0 && samples <= MAX_SAMPLES && !data.is_null() {
                if flags & SILENT_FLAG != 0 {
                    cap.analyzer.add_silence(u64::from(frames));
                } else if cap.float {
                    add_float(cap, data.cast::<f32>(), frame_count);
                } else {
                    add_short(cap, data.cast::<i16>(), frame_count);
                }
            }
            if cap.reader.ReleaseBuffer(frames).is_err() {
                return false;
            }
            match cap.reader.GetNextPacketSize() {
                Ok(p) => packet = p,
                Err(_) => return false,
            }
        }
        true
    }
}

/// # Safety
/// `data` points at `frames * channels` readable `f32` samples.
unsafe fn add_float(cap: &mut Capture, data: *const f32, frames: usize) {
    let ch = cap.channels;
    for f in 0..frames {
        let mut sum = 0.0f64;
        for c in 0..ch {
            sum += f64::from(data.add(f * ch + c).read_unaligned());
        }
        let mono = sum / ch as f64;
        cap.analyzer.add(if mono.is_finite() { mono } else { 0.0 });
    }
}

/// # Safety
/// `data` points at `frames * channels` readable `i16` samples.
unsafe fn add_short(cap: &mut Capture, data: *const i16, frames: usize) {
    let ch = cap.channels;
    for f in 0..frames {
        let mut sum = 0.0f64;
        for c in 0..ch {
            sum += f64::from(data.add(f * ch + c).read_unaligned());
        }
        cap.analyzer.add(sum / ch as f64 / 32768.0);
    }
}

fn run(stop: &AtomicBool, opened: &mpsc::SyncSender<bool>, on_frame: &FrameFn) {
    // SAFETY: balanced with `CoUninitialize` at the end of this function, on this thread.
    let com = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok();
    let first = open();
    let ok = first.is_some();
    let _ = opened.send(ok);
    if let Some(cap) = first {
        // The default timer tick is about 15.6 ms, which would round a 16 ms frame up to two
        // ticks. One millisecond is asked for while the meter runs and given back when it ends.
        // SAFETY: plain calls with matching arguments.
        let fine_timer = unsafe { timeBeginPeriod(1) } == 0;
        frames(cap, stop, on_frame);
        if fine_timer {
            // SAFETY: pairs the `timeBeginPeriod(1)` above.
            let _ = unsafe { timeEndPeriod(1) };
        }
    }
    if com {
        // SAFETY: pairs the successful `CoInitializeEx` above.
        unsafe { CoUninitialize() };
    }
}

fn frames(first: Capture, stop: &AtomicBool, on_frame: &FrameFn) {
    let clock = Instant::now();
    let mut cap = Some(first);
    let mut next_frame = FRAME;
    let mut next_retry = Duration::ZERO;
    while !stop.load(Ordering::SeqCst) {
        if let Some(c) = cap.as_mut() {
            if !drain(c) {
                cap = None;
                next_retry = clock.elapsed() + RETRY;
            }
        } else if clock.elapsed() >= next_retry {
            // The device went away (for example headphones unplugged): try the new default.
            cap = open();
            if cap.is_none() {
                next_retry = clock.elapsed() + RETRY;
            }
        }

        let now = clock.elapsed();
        if now >= next_frame {
            let frame = cap
                .as_mut()
                .map_or(AudioFrame::SILENT, |c| c.analyzer.take());
            on_frame(frame);
            // Steady 16 ms steps without drift; after a stall, start again from now.
            next_frame += FRAME;
            if next_frame < now {
                next_frame = now + FRAME;
            }
        }
        // Sleep until the next frame (at least 1 ms): about 60 wakeups a second. The capture
        // buffer holds a second, so draining once a frame loses nothing.
        std::thread::sleep(
            next_frame
                .saturating_sub(clock.elapsed())
                .max(Duration::from_millis(1)),
        );
    }
}
