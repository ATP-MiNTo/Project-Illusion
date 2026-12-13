//! Windows media control in-process, through the Windows.Media.Control session manager. The same
//! semantics as `services/system-helper/scripts/media.ps1`: one worker thread reads the state
//! every second, only while requests keep coming (60 s idle stop), and runs the six fixed commands.
//! No PowerShell, no child process, no network, no file.

use super::{friendly_app_name, BoxFut, MediaBackend, MediaState};
use crate::guard::MediaAction;
use crate::util::Clock;
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::sync::Notify;
use windows::core::RuntimeType;
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession as Session,
    GlobalSystemMediaTransportControlsSessionManager as Manager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
};
use windows::Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED};
use windows_future::{AsyncStatus, IAsyncOperation};

const IDLE_MS: u64 = 60_000;
const RESTART_GAP_MS: u64 = 30_000;
const FIRST_STATE_WAIT: Duration = Duration::from_millis(2000);
const SETTLE: Duration = Duration::from_millis(450);
const ASYNC_TIMEOUT: Duration = Duration::from_secs(3);
const STATE_EVERY: Duration = Duration::from_secs(1);
const AFTER_COMMAND: Duration = Duration::from_millis(300);
const POLL: Duration = Duration::from_millis(250);

/// Windows file time (100 ns since 1601) of the Unix epoch.
const UNIX_EPOCH_TICKS: i64 = 116_444_736_000_000_000;
const TICKS_PER_SECOND: f64 = 10_000_000.0;

enum Msg {
    Command(MediaAction),
    Stop,
}

struct Inner {
    tx: Option<Sender<Msg>>,
    state: Option<MediaState>,
    generation: u64,
    last_start: Option<u64>,
    stopped_on_purpose: bool,
    last_touch: u64,
    watching: bool,
}

/// Talks to one worker thread that wraps the Windows media session API.
pub struct WindowsMedia {
    inner: Arc<Mutex<Inner>>,
    first_state: Arc<Notify>,
    clock: Clock,
}

fn lock(inner: &Mutex<Inner>) -> MutexGuard<'_, Inner> {
    inner
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

impl WindowsMedia {
    pub fn new(clock: Clock) -> Self {
        Self {
            inner: Arc::new(Mutex::new(Inner {
                tx: None,
                state: None,
                generation: 0,
                last_start: None,
                stopped_on_purpose: true,
                last_touch: 0,
                watching: false,
            })),
            first_state: Arc::new(Notify::new()),
            clock,
        }
    }

    /// Starts the worker when needed and notes the request for the 60 s idle stop.
    fn touch(&self) {
        let now = (self.clock)();
        let mut g = lock(&self.inner);
        g.last_touch = now;
        if g.tx.is_none() {
            // After a crash the worker may not restart more than once in 30 s.
            if !g.stopped_on_purpose
                && g.last_start
                    .is_some_and(|s| now.saturating_sub(s) < RESTART_GAP_MS)
            {
                return;
            }
            self.start(&mut g, now);
        }
        if !g.watching {
            g.watching = true;
            let inner = Arc::clone(&self.inner);
            let clock = Arc::clone(&self.clock);
            tokio::spawn(async move { watch_idle(inner, clock).await });
        }
    }

    fn start(&self, g: &mut Inner, now: u64) {
        g.last_start = Some(now);
        g.stopped_on_purpose = false;
        g.state = None;
        g.generation += 1;
        let generation = g.generation;
        let (tx, rx) = mpsc::channel();
        let inner = Arc::clone(&self.inner);
        let first = Arc::clone(&self.first_state);
        let spawned = std::thread::Builder::new()
            .name("illusion-media".into())
            .spawn(move || {
                let publish = |state: MediaState| {
                    let mut g = lock(&inner);
                    if g.generation == generation {
                        g.state = Some(state);
                    }
                    drop(g);
                    first.notify_waiters();
                };
                // A panic must not leave a state of "playing" behind.
                let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    worker(&rx, &publish)
                }));
                let mut g = lock(&inner);
                if g.generation == generation {
                    g.tx = None;
                    g.state = Some(MediaState::UNAVAILABLE);
                }
                drop(g);
                first.notify_waiters();
            });
        if spawned.is_ok() {
            g.tx = Some(tx);
        } else {
            g.state = Some(MediaState::UNAVAILABLE);
        }
    }

    fn stop(&self) {
        let mut g = lock(&self.inner);
        g.stopped_on_purpose = true;
        g.generation += 1;
        g.state = None;
        if let Some(tx) = g.tx.take() {
            let _ = tx.send(Msg::Stop);
        }
        drop(g);
        self.first_state.notify_waiters();
    }

    fn current(&self) -> (Option<MediaState>, bool) {
        let g = lock(&self.inner);
        (g.state.clone(), g.tx.is_some())
    }
}

/// One timer for the whole run: sleeps until 60 s after the last request, and stops the worker
/// when nothing asked since.
async fn watch_idle(inner: Arc<Mutex<Inner>>, clock: Clock) {
    loop {
        let wait = {
            let g = lock(&inner);
            let idle = clock().saturating_sub(g.last_touch);
            IDLE_MS.saturating_sub(idle)
        };
        if wait > 0 {
            tokio::time::sleep(Duration::from_millis(wait)).await;
            continue;
        }
        let mut g = lock(&inner);
        g.watching = false;
        g.stopped_on_purpose = true;
        g.generation += 1;
        g.state = None;
        if let Some(tx) = g.tx.take() {
            let _ = tx.send(Msg::Stop);
        }
        return;
    }
}

impl MediaBackend for WindowsMedia {
    fn read(&self) -> BoxFut<'_, MediaState> {
        Box::pin(async move {
            self.touch();
            let (state, running) = self.current();
            if state.is_none() && running {
                // The first state of a new worker: wait for it, but not for long.
                let notified = self.first_state.notified();
                tokio::pin!(notified);
                notified.as_mut().enable();
                if self.current().0.is_none() {
                    let _ = tokio::time::timeout(FIRST_STATE_WAIT, notified).await;
                }
            }
            self.current().0.unwrap_or(MediaState::UNAVAILABLE)
        })
    }

    fn command(&self, action: MediaAction) -> BoxFut<'_, bool> {
        Box::pin(async move {
            self.touch();
            let tx = lock(&self.inner).tx.clone();
            let Some(tx) = tx else {
                return false;
            };
            if tx.send(Msg::Command(action)).is_err() {
                return false;
            }
            // The worker reads the new state shortly after the command, so a state request that
            // follows straight away sees it.
            tokio::time::sleep(SETTLE).await;
            true
        })
    }

    fn dispose(&self) {
        self.stop();
    }
}

/// Waits for an async operation, at most 3 s; a late one is cancelled.
fn await_op<T: RuntimeType + 'static>(op: &IAsyncOperation<T>) -> windows::core::Result<T> {
    let started = Instant::now();
    loop {
        match op.Status()? {
            AsyncStatus::Started => {
                if started.elapsed() >= ASYNC_TIMEOUT {
                    let _ = op.Cancel();
                    return Err(windows::core::Error::from(
                        windows::Win32::Foundation::E_FAIL,
                    ));
                }
                std::thread::sleep(Duration::from_millis(5));
            }
            _ => return op.GetResults(),
        }
    }
}

fn unix_ticks_now() -> i64 {
    let since = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    UNIX_EPOCH_TICKS + i64::try_from(since.as_nanos() / 100).unwrap_or(i64::MAX / 2)
}

/// PowerShell's `[math]::Round`: halves go to the even number.
fn round_even(v: f64) -> f64 {
    v.round_ties_even()
}

fn read_session(session: &Session) -> windows::core::Result<MediaState> {
    let info = session.GetPlaybackInfo()?;
    let props = await_op(&session.TryGetMediaPropertiesAsync()?)?;
    let timeline = session.GetTimelineProperties()?;
    let status = info.PlaybackStatus()?;
    let playing = status == Status::Playing;
    let start = timeline.StartTime()?.Duration;
    let end = timeline.EndTime()?.Duration;
    let position_ticks = timeline.Position()?.Duration;
    let duration = (end - start) as f64 / TICKS_PER_SECOND;
    let mut position = (position_ticks - start) as f64 / TICKS_PER_SECOND;
    if playing {
        // The position was true at `LastUpdatedTime`: carry it forward to now.
        let updated = timeline.LastUpdatedTime()?.UniversalTime;
        position += (unix_ticks_now() - updated) as f64 / TICKS_PER_SECOND;
    }
    if duration > 0.0 && position > duration {
        position = duration;
    }
    if position < 0.0 {
        position = 0.0;
    }
    let mut state = MediaState {
        available: true,
        active: status != Status::Closed && status != Status::Stopped,
        playing,
        title: Some(props.Title()?.to_string()),
        artist: Some(props.Artist()?.to_string()),
        app: Some(session.SourceAppUserModelId()?.to_string()),
        position: None,
        duration: None,
        can_seek: info.Controls()?.IsPlaybackPositionEnabled()?,
    };
    if duration > 0.0 {
        state.duration = Some(round_even(duration));
        state.position = Some(round_even(position));
    }
    Ok(state)
}

/// What a page is shown: validated, with a plain app name.
fn finish(state: &MediaState) -> MediaState {
    let mut s = state.normalised();
    s.app = friendly_app_name(s.app.as_deref());
    s
}

fn read_state(manager: Option<&Manager>) -> MediaState {
    let Some(manager) = manager else {
        return MediaState::UNAVAILABLE;
    };
    // No session at all is an error in the projection: nothing is playing.
    let Ok(session) = manager.GetCurrentSession() else {
        return MediaState::idle();
    };
    read_session(&session).map_or_else(|_| MediaState::idle(), |s| finish(&s))
}

fn run_command(manager: Option<&Manager>, action: MediaAction) {
    let Some(session) = manager.and_then(|m| m.GetCurrentSession().ok()) else {
        return;
    };
    // Anything that fails is ignored, as in the script.
    let _ = match action {
        MediaAction::Play => session.TryPlayAsync().and_then(|o| await_op(&o)),
        MediaAction::Pause => session.TryPauseAsync().and_then(|o| await_op(&o)),
        MediaAction::Toggle => session.TryTogglePlayPauseAsync().and_then(|o| await_op(&o)),
        MediaAction::Next => session.TrySkipNextAsync().and_then(|o| await_op(&o)),
        MediaAction::Previous => session.TrySkipPreviousAsync().and_then(|o| await_op(&o)),
        MediaAction::Restart => session
            .TryChangePlaybackPositionAsync(0)
            .and_then(|o| await_op(&o)),
    };
}

fn worker(rx: &mpsc::Receiver<Msg>, publish: &dyn Fn(MediaState)) {
    // SAFETY: balanced with `RoUninitialize` below, on this thread.
    let initialised = unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.is_ok();
    {
        // The WinRT media API is missing on older Windows: report that and idle.
        let manager = Manager::RequestAsync().and_then(|o| await_op(&o)).ok();
        publish(read_state(manager.as_ref()));
        let mut next_state = Instant::now() + STATE_EVERY;
        loop {
            match rx.recv_timeout(POLL) {
                Ok(Msg::Command(action)) => {
                    run_command(manager.as_ref(), action);
                    // Read the new state shortly after the command took effect.
                    next_state = Instant::now() + AFTER_COMMAND;
                }
                Ok(Msg::Stop) | Err(RecvTimeoutError::Disconnected) => break,
                Err(RecvTimeoutError::Timeout) => {}
            }
            if Instant::now() >= next_state {
                publish(read_state(manager.as_ref()));
                next_state = Instant::now() + STATE_EVERY;
            }
        }
    }
    if initialised {
        // SAFETY: pairs the successful `RoInitialize` above.
        unsafe { RoUninitialize() };
    }
}
