//! System audio metering as numbers only (loudness, bass, mid, treble), never stored or sent
//! anywhere else. The capture runs only while one `GET /api/audio/stream` is open, stops within
//! 2 s after it closes, and restarts at most once every 30 s after a failure. A port of
//! `audio/capture.ts`, `audio/types.ts` and `audio/handler.ts`.

pub mod analyzer;
mod macos;
#[cfg(windows)]
pub mod windows;

use crate::util::Clock;
pub use analyzer::AudioFrame;
use std::sync::{Arc, Mutex, MutexGuard, Weak};
use std::time::Duration;

/// The capture stops this long after the last listener left.
pub const STOP_AFTER_MS: u64 = 2000;
/// After a failure, nothing restarts sooner than this. Availability is also cached this long.
pub const RESTART_GAP_MS: u64 = 30_000;
/// Frames closer together than this are dropped, so a misbehaving source cannot flood the page.
pub const MIN_FRAME_GAP_MS: u64 = 12;

/// Why system audio cannot be captured. `NeedsSwiftc` is only for the Node helper's macOS meter;
/// the page still knows the word, so the variant stays.
#[allow(dead_code)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reason {
    Unsupported,
    NeedsPermission,
    NeedsSwiftc,
}

impl Reason {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Unsupported => "unsupported",
            Self::NeedsPermission => "needs-permission",
            Self::NeedsSwiftc => "needs-swiftc",
        }
    }
}

/// Exactly what `GET /api/audio` returns. Nothing else about the machine or the sound.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Availability {
    pub available: bool,
    pub reason: Option<Reason>,
}

impl Availability {
    pub const OK: Availability = Availability {
        available: true,
        reason: None,
    };

    pub fn unavailable(reason: Reason) -> Self {
        Self {
            available: false,
            reason: Some(reason),
        }
    }

    /// The `GET /api/audio` body, rebuilt from validated values.
    pub fn to_body(self) -> String {
        let reason = if self.available {
            "null".to_string()
        } else {
            format!(
                "\"{}\"",
                self.reason.unwrap_or(Reason::Unsupported).as_str()
            )
        };
        format!("{{\"available\":{},\"reason\":{}}}", self.available, reason)
    }
}

/// Where frames go.
pub trait AudioSink: Send + Sync {
    fn frame(&self, frame: AudioFrame);
    /// Called once, when the capture ends for this listener.
    fn end(&self);
}

pub type FrameFn = Box<dyn Fn(AudioFrame) + Send + Sync>;
pub type EndFn = Box<dyn Fn() + Send + Sync>;

/// A running capture. `stop` only signals: it never blocks.
pub trait CaptureHandle: Send {
    fn stop(&mut self);
}

/// A platform's way to capture. `start` blocks until the first open succeeded or failed.
pub trait AudioSource: Send + Sync + 'static {
    /// A cheap check that starts no capture.
    fn probe(&self) -> Availability;
    /// `on_frame` is called about every 16 ms. `on_end` once if the capture dies by itself.
    fn start(&self, on_frame: FrameFn, on_end: EndFn) -> Result<Box<dyn CaptureHandle>, Reason>;
}

/// This system has no capture.
#[cfg_attr(any(windows, target_os = "macos"), allow(dead_code))]
pub struct NoAudio;

impl AudioSource for NoAudio {
    fn probe(&self) -> Availability {
        Availability::unavailable(Reason::Unsupported)
    }

    fn start(&self, _: FrameFn, _: EndFn) -> Result<Box<dyn CaptureHandle>, Reason> {
        Err(Reason::Unsupported)
    }
}

/// The capture for this system.
pub fn platform_source() -> Arc<dyn AudioSource> {
    #[cfg(windows)]
    {
        Arc::new(windows::WasapiLoopback)
    }
    #[cfg(target_os = "macos")]
    {
        Arc::new(macos::CoreAudioTap)
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        Arc::new(NoAudio)
    }
}

struct Listener {
    id: u64,
    sink: Arc<dyn AudioSink>,
}

struct Capture {
    generation: u64,
    handle: Box<dyn CaptureHandle>,
}

#[derive(Default)]
struct Inner {
    active: Option<Listener>,
    capture: Option<Capture>,
    launching: bool,
    disposed: bool,
    stop_epoch: u64,
    next_listener: u64,
    next_generation: u64,
    last_start: Option<u64>,
    crashed: bool,
    last_frame: Option<u64>,
    known: Option<(Availability, u64)>,
}

/// One capture shared by at most one listener. Opening a new stream ends the previous one.
pub struct AudioService {
    source: Arc<dyn AudioSource>,
    clock: Clock,
    stop_after: Duration,
    inner: Mutex<Inner>,
}

/// The listener's handle. `close` is idempotent.
pub struct AudioSession {
    service: Arc<AudioService>,
    id: u64,
}

impl AudioSession {
    /// Stops listening. The capture stops within two seconds when nobody else listens.
    pub fn close(&self) {
        self.service.release(self.id);
    }
}

impl AudioService {
    pub fn new(source: Arc<dyn AudioSource>, clock: Clock) -> Arc<Self> {
        Self::with_stop_after(source, clock, Duration::from_millis(STOP_AFTER_MS))
    }

    pub fn with_stop_after(
        source: Arc<dyn AudioSource>,
        clock: Clock,
        stop_after: Duration,
    ) -> Arc<Self> {
        Arc::new(Self {
            source,
            clock,
            stop_after,
            inner: Mutex::new(Inner::default()),
        })
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn now(&self) -> u64 {
        (self.clock)()
    }

    pub fn availability(&self) -> Availability {
        if let Some((value, at)) = self.lock().known {
            if self.now().saturating_sub(at) < RESTART_GAP_MS {
                return value;
            }
        }
        self.source.probe()
    }

    /// Opens the one audio session: a previous one ends.
    pub fn open(self: &Arc<Self>, sink: Arc<dyn AudioSink>) -> AudioSession {
        let (previous, id, start) = {
            let mut g = self.lock();
            let previous = g.active.take();
            g.stop_epoch += 1;
            g.next_listener += 1;
            let id = g.next_listener;
            if g.disposed {
                drop(g);
                sink.end();
                if let Some(p) = previous {
                    p.sink.end();
                }
                return AudioSession {
                    service: Arc::clone(self),
                    id,
                };
            }
            g.active = Some(Listener { id, sink });
            (previous, id, g.capture.is_none() && !g.launching)
        };
        if let Some(p) = previous {
            p.sink.end();
        }
        if start {
            self.ensure_capture();
        }
        AudioSession {
            service: Arc::clone(self),
            id,
        }
    }

    /// Ends the open session and stops the capture. For server shutdown.
    pub fn dispose(&self) {
        let (listener, capture) = {
            let mut g = self.lock();
            g.disposed = true;
            g.stop_epoch += 1;
            (g.active.take(), g.capture.take())
        };
        if let Some(l) = listener {
            l.sink.end();
        }
        if let Some(mut c) = capture {
            c.handle.stop();
        }
    }

    /// The listener left by itself.
    fn release(self: &Arc<Self>, id: u64) {
        {
            let mut g = self.lock();
            if g.active.as_ref().is_none_or(|l| l.id != id) {
                return;
            }
            g.active = None;
        }
        self.schedule_stop();
    }

    fn schedule_stop(self: &Arc<Self>) {
        let epoch = {
            let mut g = self.lock();
            if g.active.is_some() || g.capture.is_none() {
                return;
            }
            g.stop_epoch += 1;
            g.stop_epoch
        };
        let this = Arc::clone(self);
        let wait = self.stop_after;
        tokio::spawn(async move {
            tokio::time::sleep(wait).await;
            let capture = {
                let mut g = this.lock();
                if g.stop_epoch == epoch && g.active.is_none() {
                    g.crashed = false;
                    g.capture.take()
                } else {
                    None
                }
            };
            if let Some(mut c) = capture {
                c.handle.stop();
            }
        });
    }

    /// Ends the active listener, if any.
    fn finish_active(&self) {
        let listener = self.lock().active.take();
        if let Some(l) = listener {
            l.sink.end();
        }
    }

    fn ensure_capture(self: &Arc<Self>) {
        let generation = {
            let mut g = self.lock();
            if g.capture.is_some() || g.launching || g.disposed {
                return;
            }
            let now = self.now();
            let refused = g
                .known
                .is_some_and(|(a, at)| !a.available && now.saturating_sub(at) < RESTART_GAP_MS)
                || (g.crashed
                    && g.last_start
                        .is_some_and(|s| now.saturating_sub(s) < RESTART_GAP_MS));
            if refused {
                drop(g);
                self.finish_active();
                return;
            }
            g.launching = true;
            g.last_start = Some(now);
            g.crashed = false;
            g.next_generation += 1;
            g.next_generation
        };
        let this = Arc::clone(self);
        let weak: Weak<Self> = Arc::downgrade(self);
        let on_frame: FrameFn = {
            let weak = weak.clone();
            Box::new(move |f| {
                if let Some(s) = weak.upgrade() {
                    s.on_frame(generation, f);
                }
            })
        };
        let on_end: EndFn = Box::new(move || {
            if let Some(s) = weak.upgrade() {
                s.on_end(generation);
            }
        });
        tokio::spawn(async move {
            let source = Arc::clone(&this.source);
            let result = tokio::task::spawn_blocking(move || source.start(on_frame, on_end))
                .await
                .unwrap_or(Err(Reason::Unsupported));
            this.started(generation, result);
        });
    }

    fn started(&self, generation: u64, result: Result<Box<dyn CaptureHandle>, Reason>) {
        let mut g = self.lock();
        g.launching = false;
        match result {
            Err(reason) => {
                g.known = Some((Availability::unavailable(reason), self.now()));
                drop(g);
                self.finish_active();
            }
            Ok(mut handle) => {
                // Everyone left while it was being prepared: keep nothing running.
                if g.disposed || g.active.is_none() {
                    drop(g);
                    handle.stop();
                    return;
                }
                g.capture = Some(Capture { generation, handle });
            }
        }
    }

    fn on_frame(&self, generation: u64, frame: AudioFrame) {
        let sink = {
            let mut g = self.lock();
            if g.capture
                .as_ref()
                .is_none_or(|c| c.generation != generation)
            {
                // Frames can arrive just before `started` stores the handle.
                if !g.launching {
                    return;
                }
            }
            let now = self.now();
            if g.last_frame
                .is_some_and(|t| now.saturating_sub(t) < MIN_FRAME_GAP_MS)
            {
                return;
            }
            let Some(listener) = g.active.as_ref() else {
                return;
            };
            let sink = Arc::clone(&listener.sink);
            g.last_frame = Some(now);
            sink
        };
        sink.frame(frame);
    }

    /// The capture died by itself.
    fn on_end(&self, generation: u64) {
        {
            let mut g = self.lock();
            if g.capture
                .as_ref()
                .is_none_or(|c| c.generation != generation)
            {
                return;
            }
            g.capture = None;
            g.crashed = true;
        }
        self.finish_active();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};

    struct Probe {
        starts: AtomicUsize,
        stops: Arc<AtomicUsize>,
        fail: Mutex<Option<Reason>>,
        callbacks: Mutex<Vec<(FrameFn, EndFn)>>,
    }

    struct Handle(Arc<AtomicUsize>);
    impl CaptureHandle for Handle {
        fn stop(&mut self) {
            self.0.fetch_add(1, Ordering::SeqCst);
        }
    }

    struct Mock(Arc<Probe>);
    impl AudioSource for Mock {
        fn probe(&self) -> Availability {
            Availability::OK
        }
        fn start(&self, f: FrameFn, e: EndFn) -> Result<Box<dyn CaptureHandle>, Reason> {
            self.0.starts.fetch_add(1, Ordering::SeqCst);
            if let Some(r) = *self.0.fail.lock().unwrap() {
                return Err(r);
            }
            self.0.callbacks.lock().unwrap().push((f, e));
            Ok(Box::new(Handle(Arc::clone(&self.0.stops))))
        }
    }

    #[derive(Default)]
    struct Sink {
        frames: Mutex<Vec<AudioFrame>>,
        ended: AtomicUsize,
    }
    impl AudioSink for Sink {
        fn frame(&self, f: AudioFrame) {
            self.frames.lock().unwrap().push(f);
        }
        fn end(&self) {
            self.ended.fetch_add(1, Ordering::SeqCst);
        }
    }

    struct Rig {
        probe: Arc<Probe>,
        service: Arc<AudioService>,
        time: Arc<AtomicU64>,
    }

    fn rig() -> Rig {
        let probe = Arc::new(Probe {
            starts: AtomicUsize::new(0),
            stops: Arc::new(AtomicUsize::new(0)),
            fail: Mutex::new(None),
            callbacks: Mutex::new(vec![]),
        });
        let time = Arc::new(AtomicU64::new(1_000_000));
        let t = time.clone();
        let clock: Clock = Arc::new(move || t.load(Ordering::SeqCst));
        let service = AudioService::with_stop_after(
            Arc::new(Mock(probe.clone())),
            clock,
            Duration::from_millis(40),
        );
        Rig {
            probe,
            service,
            time,
        }
    }

    async fn settle() {
        for _ in 0..20 {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    }

    fn emit(r: &Rig, f: AudioFrame) {
        let cbs = r.probe.callbacks.lock().unwrap();
        (cbs.last().unwrap().0)(f);
    }

    const F: AudioFrame = AudioFrame {
        l: 0.5,
        b: 0.5,
        m: 0.5,
        t: 0.5,
    };

    #[tokio::test]
    async fn starts_on_open_forwards_frames_and_limits_their_rate() {
        let r = rig();
        let sink = Arc::new(Sink::default());
        let _s = r.service.open(sink.clone());
        settle().await;
        assert_eq!(r.probe.starts.load(Ordering::SeqCst), 1);
        emit(&r, F);
        r.time.fetch_add(5, Ordering::SeqCst);
        emit(&r, F);
        r.time.fetch_add(7, Ordering::SeqCst);
        emit(&r, F);
        assert_eq!(
            sink.frames.lock().unwrap().len(),
            2,
            "the 5 ms frame was dropped"
        );
    }

    #[tokio::test]
    async fn stops_two_seconds_after_the_last_stream_closes_and_not_before() {
        let r = rig();
        let s = r.service.open(Arc::new(Sink::default()));
        settle().await;
        s.close();
        tokio::time::sleep(Duration::from_millis(15)).await;
        assert_eq!(r.probe.stops.load(Ordering::SeqCst), 0);
        tokio::time::sleep(Duration::from_millis(80)).await;
        assert_eq!(r.probe.stops.load(Ordering::SeqCst), 1);
        // A second close does nothing more.
        s.close();
        settle().await;
        assert_eq!(r.probe.stops.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn reopening_in_time_keeps_the_same_capture() {
        let r = rig();
        let s = r.service.open(Arc::new(Sink::default()));
        settle().await;
        s.close();
        let again = Arc::new(Sink::default());
        let _s2 = r.service.open(again.clone());
        settle().await;
        tokio::time::sleep(Duration::from_millis(80)).await;
        assert_eq!(r.probe.starts.load(Ordering::SeqCst), 1);
        assert_eq!(r.probe.stops.load(Ordering::SeqCst), 0);
        emit(&r, F);
        assert_eq!(again.frames.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn a_new_stream_ends_the_old_one() {
        let r = rig();
        let a = Arc::new(Sink::default());
        let b = Arc::new(Sink::default());
        let _sa = r.service.open(a.clone());
        settle().await;
        let _sb = r.service.open(b.clone());
        assert_eq!(a.ended.load(Ordering::SeqCst), 1);
        assert_eq!(b.ended.load(Ordering::SeqCst), 0);
        emit(&r, F);
        assert!(a.frames.lock().unwrap().is_empty());
        assert_eq!(b.frames.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn a_failed_start_ends_the_listener_and_is_remembered_for_thirty_seconds() {
        let r = rig();
        *r.probe.fail.lock().unwrap() = Some(Reason::Unsupported);
        let sink = Arc::new(Sink::default());
        let _s = r.service.open(sink.clone());
        settle().await;
        assert_eq!(sink.ended.load(Ordering::SeqCst), 1);
        assert_eq!(
            r.service.availability(),
            Availability::unavailable(Reason::Unsupported)
        );
        // Within 30 s nothing tries again.
        r.time.fetch_add(29_000, Ordering::SeqCst);
        let again = Arc::new(Sink::default());
        let _s2 = r.service.open(again.clone());
        settle().await;
        assert_eq!(r.probe.starts.load(Ordering::SeqCst), 1);
        assert_eq!(again.ended.load(Ordering::SeqCst), 1);
        // After 30 s it does, and the probe answers again.
        r.time.fetch_add(2_000, Ordering::SeqCst);
        assert_eq!(r.service.availability(), Availability::OK);
        *r.probe.fail.lock().unwrap() = None;
        let third = Arc::new(Sink::default());
        let _s3 = r.service.open(third.clone());
        settle().await;
        assert_eq!(r.probe.starts.load(Ordering::SeqCst), 2);
        assert_eq!(third.ended.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn a_capture_that_dies_may_restart_only_after_thirty_seconds() {
        let r = rig();
        let sink = Arc::new(Sink::default());
        let _s = r.service.open(sink.clone());
        settle().await;
        {
            let cbs = r.probe.callbacks.lock().unwrap();
            (cbs.last().unwrap().1)();
        }
        assert_eq!(sink.ended.load(Ordering::SeqCst), 1);
        r.time.fetch_add(10_000, Ordering::SeqCst);
        let b = Arc::new(Sink::default());
        let _s2 = r.service.open(b.clone());
        settle().await;
        assert_eq!(r.probe.starts.load(Ordering::SeqCst), 1);
        assert_eq!(b.ended.load(Ordering::SeqCst), 1);
        r.time.fetch_add(25_000, Ordering::SeqCst);
        let c = Arc::new(Sink::default());
        let _s3 = r.service.open(c.clone());
        settle().await;
        assert_eq!(r.probe.starts.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn dispose_ends_the_listener_and_stops_the_capture() {
        let r = rig();
        let sink = Arc::new(Sink::default());
        let _s = r.service.open(sink.clone());
        settle().await;
        r.service.dispose();
        assert_eq!(sink.ended.load(Ordering::SeqCst), 1);
        assert_eq!(r.probe.stops.load(Ordering::SeqCst), 1);
        let late = Arc::new(Sink::default());
        let _l = r.service.open(late.clone());
        assert_eq!(late.ended.load(Ordering::SeqCst), 1);
        assert_eq!(r.probe.starts.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn leaving_while_the_capture_starts_stops_it() {
        let r = rig();
        let s = r.service.open(Arc::new(Sink::default()));
        s.close();
        settle().await;
        assert_eq!(r.probe.starts.load(Ordering::SeqCst), 1);
        assert_eq!(r.probe.stops.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn availability_body() {
        assert_eq!(
            Availability::OK.to_body(),
            "{\"available\":true,\"reason\":null}"
        );
        assert_eq!(
            Availability::unavailable(Reason::Unsupported).to_body(),
            "{\"available\":false,\"reason\":\"unsupported\"}"
        );
        assert_eq!(
            Availability::unavailable(Reason::NeedsPermission).to_body(),
            "{\"available\":false,\"reason\":\"needs-permission\"}"
        );
    }
}
