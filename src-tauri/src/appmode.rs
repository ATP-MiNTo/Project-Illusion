//! The app mode (window or background), what the desktop code detects while the wallpaper is
//! showing, the tray's pause toggle, and the page's side of it: `GET /api/app`, the one
//! `GET /api/app/stream`, the two mode switches and the settings opener. The mode is kept in
//! `<app data>/app.json` (`{"mode":"window"|"background"}`): read once at start, written
//! atomically, never logged. Nothing here reads the operating system.

use crate::http::{ndjson_response, stream, Body, Overflow, StreamWriter};
use crate::notify::HEARTBEAT_LINE;
use crate::update::store::write_atomic;
use crate::util::Clock;
use bytes::Bytes;
use hyper::Response;
use std::fs;
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::Duration;

const FILE: &str = "app.json";
/// The file holds one short word; anything bigger is not ours.
const MAX_FILE_BYTES: u64 = 4096;
pub const HEARTBEAT_MS: u64 = 25_000;
/// At most 20 lines wait for a slow socket.
const MAX_PENDING_LINES: usize = 20;
/// One mode switch in any 2 s.
const SWITCH_GAP_MS: u64 = 2000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Mode {
    #[default]
    Window,
    Background,
}

impl Mode {
    pub fn name(self) -> &'static str {
        match self {
            Self::Window => "window",
            Self::Background => "background",
        }
    }

    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "window" => Some(Self::Window),
            "background" => Some(Self::Background),
            _ => None,
        }
    }
}

/// The saved mode. Missing, unreadable, invalid or oversized is `Window`.
pub fn read_mode(dir: &Path) -> Mode {
    let path = dir.join(FILE);
    let read = || -> Option<Mode> {
        let meta = fs::metadata(&path).ok()?;
        if !meta.is_file() || meta.len() > MAX_FILE_BYTES {
            return None;
        }
        let value: serde_json::Value = serde_json::from_slice(&fs::read(&path).ok()?).ok()?;
        Mode::parse(value.get("mode")?.as_str()?)
    };
    read().unwrap_or_default()
}

/// Saves the mode (temp file, then rename). Returns whether it was written.
pub fn write_mode(dir: &Path, mode: Mode) -> bool {
    write_atomic(
        dir,
        FILE,
        format!("{{\"mode\":\"{}\"}}", mode.name()).as_bytes(),
    )
}

/// What the polling sees. Only the wallpaper (background mode) polls; otherwise all false.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub struct Detected {
    pub fullscreen_app: bool,
    pub locked: bool,
    pub covered: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub struct Snapshot {
    pub mode: Mode,
    pub detected: Detected,
    pub paused: bool,
}

/// The body of `GET /api/app` and the payload of a `state` line.
fn fields(available: bool, s: &Snapshot) -> String {
    format!(
        "\"available\":{available},\"mode\":\"{}\",\"fullscreenApp\":{},\"locked\":{},\"covered\":{},\"paused\":{}",
        s.mode.name(),
        s.detected.fullscreen_app,
        s.detected.locked,
        s.detected.covered,
        s.paused
    )
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Command {
    NextObject,
    NextBackground,
}

impl Command {
    fn line(self) -> &'static str {
        match self {
            Self::NextObject => "{\"type\":\"command\",\"command\":\"next-object\"}\n",
            Self::NextBackground => "{\"type\":\"command\",\"command\":\"next-background\"}\n",
        }
    }
}

/// What the page's requests ask the desktop code to do. The desktop code implements it.
pub trait AppActions: Send + Sync {
    /// Switches the mode (the work happens off the caller's thread). False when it cannot.
    fn switch_mode(&self, mode: Mode) -> bool;
    /// Shows the settings window.
    fn open_settings(&self);
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Switch {
    Started,
    /// Already in that mode; nothing to do.
    Same,
    /// A switch happened under 2 s ago.
    TooSoon,
    Unavailable,
}

struct Inner {
    snap: Snapshot,
    stream: Option<StreamWriter>,
    last_switch: Option<u64>,
}

pub struct AppService {
    /// True when background mode can run here (Windows and macOS desktop app).
    available: bool,
    clock: Clock,
    heartbeat: Duration,
    actions: OnceLock<Arc<dyn AppActions>>,
    inner: Mutex<Inner>,
}

impl AppService {
    pub fn new(clock: Clock, available: bool, mode: Mode) -> Arc<Self> {
        Self::with_heartbeat(clock, available, mode, Duration::from_millis(HEARTBEAT_MS))
    }

    pub fn with_heartbeat(
        clock: Clock,
        available: bool,
        mode: Mode,
        heartbeat: Duration,
    ) -> Arc<Self> {
        Arc::new(Self {
            available,
            clock,
            heartbeat,
            actions: OnceLock::new(),
            inner: Mutex::new(Inner {
                snap: Snapshot {
                    mode,
                    ..Snapshot::default()
                },
                stream: None,
                last_switch: None,
            }),
        })
    }

    /// Where the page's requests go. Set once, after the windows code exists.
    pub fn set_actions(&self, actions: Arc<dyn AppActions>) {
        let _ = self.actions.set(actions);
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub fn snapshot(&self) -> Snapshot {
        self.lock().snap
    }

    /// The body of `GET /api/app`.
    pub fn body(&self) -> String {
        format!("{{{}}}", fields(self.available, &self.lock().snap))
    }

    fn state_line(&self, snap: &Snapshot) -> Bytes {
        Bytes::from(format!(
            "{{\"type\":\"state\",{}}}\n",
            fields(self.available, snap)
        ))
    }

    /// Applies a change and, when something differs, tells the open stream.
    fn modify(&self, change: impl FnOnce(&mut Snapshot)) {
        let mut inner = self.lock();
        let before = inner.snap;
        change(&mut inner.snap);
        if inner.snap != before {
            if let Some(w) = &inner.stream {
                w.push(self.state_line(&inner.snap));
            }
        }
    }

    #[cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]
    pub fn set_detected(&self, detected: Detected) {
        self.modify(|s| s.detected = detected);
    }

    pub fn set_mode(&self, mode: Mode) {
        self.modify(|s| {
            s.mode = mode;
            // Detection belongs to the wallpaper; the runtime pause does not carry over.
            if mode == Mode::Window {
                s.detected = Detected::default();
                s.paused = false;
            }
        });
    }

    /// Flips the tray's pause toggle and returns the new value.
    pub fn toggle_paused(&self) -> bool {
        let mut now = false;
        self.modify(|s| {
            s.paused = !s.paused;
            now = s.paused;
        });
        now
    }

    /// Sends a command to the open stream (dropped when none is open).
    pub fn command(&self, command: Command) {
        if let Some(w) = &self.lock().stream {
            w.push(Bytes::from_static(command.line().as_bytes()));
        }
    }

    /// `POST /api/app/mode/...`.
    pub fn switch(&self, mode: Mode) -> Switch {
        let Some(actions) = self.actions.get() else {
            return Switch::Unavailable;
        };
        if !self.available {
            return Switch::Unavailable;
        }
        {
            let mut inner = self.lock();
            if inner.snap.mode == mode {
                return Switch::Same;
            }
            let now = (self.clock)();
            if inner
                .last_switch
                .is_some_and(|at| now.saturating_sub(at) < SWITCH_GAP_MS)
            {
                return Switch::TooSoon;
            }
            inner.last_switch = Some(now);
        }
        if actions.switch_mode(mode) {
            Switch::Started
        } else {
            Switch::Unavailable
        }
    }

    /// `POST /api/app/settings`. False when there is no desktop code to open it.
    pub fn open_settings(&self) -> bool {
        match self.actions.get() {
            Some(actions) => {
                actions.open_settings();
                true
            }
            None => false,
        }
    }

    /// Opens the one stream: the state first, then every change and command. A new stream ends
    /// the previous one. The heartbeat timer exists only while it is open.
    pub fn open(self: &Arc<Self>) -> Response<Body> {
        let (writer, body) = stream(MAX_PENDING_LINES, Overflow::DropOldest);
        let previous = {
            let mut inner = self.lock();
            writer.push(self.state_line(&inner.snap));
            inner.stream.replace(writer.clone())
        };
        if let Some(previous) = previous {
            previous.end();
        }
        let beat_writer = writer.clone();
        let every = self.heartbeat;
        let beat = tokio::spawn(async move {
            let mut timer = tokio::time::interval_at(tokio::time::Instant::now() + every, every);
            loop {
                timer.tick().await;
                if !beat_writer.push_if_idle(Bytes::from_static(HEARTBEAT_LINE.as_bytes())) {
                    break;
                }
            }
        });
        let this = Arc::clone(self);
        let closing = writer;
        let body = body.on_close(move || {
            beat.abort();
            let mut inner = this.lock();
            if inner.stream.as_ref().is_some_and(|w| w.same_as(&closing)) {
                inner.stream = None;
            }
        });
        ndjson_response(body.boxed_body())
    }

    /// Ends the open stream. Safe to call more than once.
    pub fn dispose(&self) {
        let current = self.lock().stream.take();
        if let Some(w) = current {
            w.end();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use http_body_util::BodyExt;
    use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};

    fn temp_dir(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "illusion-appmode-{tag}-{}-{}",
            std::process::id(),
            crate::util::now_ms()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn the_mode_file_round_trips_and_bad_files_mean_window() {
        let dir = temp_dir("file");
        assert_eq!(read_mode(&dir), Mode::Window, "missing");
        assert!(write_mode(&dir, Mode::Background));
        assert_eq!(
            fs::read_to_string(dir.join("app.json")).unwrap(),
            "{\"mode\":\"background\"}"
        );
        assert_eq!(read_mode(&dir), Mode::Background);
        assert!(write_mode(&dir, Mode::Window));
        assert_eq!(read_mode(&dir), Mode::Window);
        assert!(!dir.join("app.json.tmp").exists(), "no temp file left");
        for bad in [
            "",
            "nope",
            "{}",
            "{\"mode\":3}",
            "{\"mode\":\"Background\"}",
        ] {
            fs::write(dir.join("app.json"), bad).unwrap();
            assert_eq!(read_mode(&dir), Mode::Window, "{bad:?}");
        }
        let big = format!("{{\"mode\":\"background\",\"x\":\"{}\"}}", "a".repeat(5000));
        fs::write(dir.join("app.json"), big).unwrap();
        assert_eq!(read_mode(&dir), Mode::Window, "oversized");
        let _ = fs::remove_dir_all(&dir);
    }

    struct Fake {
        switched: AtomicUsize,
        opened: AtomicUsize,
        ok: bool,
    }
    impl AppActions for Fake {
        fn switch_mode(&self, _: Mode) -> bool {
            self.switched.fetch_add(1, Ordering::SeqCst);
            self.ok
        }
        fn open_settings(&self) {
            self.opened.fetch_add(1, Ordering::SeqCst);
        }
    }

    fn fake(ok: bool) -> Arc<Fake> {
        Arc::new(Fake {
            switched: AtomicUsize::new(0),
            opened: AtomicUsize::new(0),
            ok,
        })
    }

    fn service(available: bool, now: Arc<AtomicU64>) -> Arc<AppService> {
        let clock: Clock = Arc::new(move || now.load(Ordering::SeqCst));
        AppService::new(clock, available, Mode::Window)
    }

    async fn line(resp: &mut Response<Body>) -> Option<String> {
        let f = resp.body_mut().frame().await?.ok()?;
        f.into_data()
            .ok()
            .map(|b| String::from_utf8(b.to_vec()).unwrap())
    }

    #[test]
    fn the_body_has_every_field() {
        let s = service(true, Arc::new(AtomicU64::new(0)));
        assert_eq!(
            s.body(),
            "{\"available\":true,\"mode\":\"window\",\"fullscreenApp\":false,\"locked\":false,\"covered\":false,\"paused\":false}"
        );
        s.set_mode(Mode::Background);
        s.set_detected(Detected {
            fullscreen_app: true,
            locked: false,
            covered: true,
        });
        assert!(s.toggle_paused());
        assert_eq!(
            s.body(),
            "{\"available\":true,\"mode\":\"background\",\"fullscreenApp\":true,\"locked\":false,\"covered\":true,\"paused\":true}"
        );
        // Leaving background mode clears what only the wallpaper uses.
        s.set_mode(Mode::Window);
        assert_eq!(s.snapshot().detected, Detected::default());
        assert!(!s.snapshot().paused);
        let off = service(false, Arc::new(AtomicU64::new(0)));
        assert!(off
            .body()
            .starts_with("{\"available\":false,\"mode\":\"window\""));
    }

    #[test]
    fn switching_checks_availability_sameness_and_the_two_second_gap() {
        let now = Arc::new(AtomicU64::new(10_000));
        let s = service(true, now.clone());
        assert_eq!(
            s.switch(Mode::Background),
            Switch::Unavailable,
            "no actions yet"
        );
        let a = fake(true);
        s.set_actions(a.clone());
        assert_eq!(s.switch(Mode::Window), Switch::Same);
        assert_eq!(s.switch(Mode::Background), Switch::Started);
        assert_eq!(a.switched.load(Ordering::SeqCst), 1);
        // The state changes when the desktop code reports it; the gap still holds.
        assert_eq!(s.switch(Mode::Background), Switch::TooSoon);
        s.set_mode(Mode::Background);
        assert_eq!(s.switch(Mode::Window), Switch::TooSoon);
        now.store(11_999, Ordering::SeqCst);
        assert_eq!(s.switch(Mode::Window), Switch::TooSoon);
        now.store(12_000, Ordering::SeqCst);
        assert_eq!(s.switch(Mode::Window), Switch::Started);
        assert_eq!(a.switched.load(Ordering::SeqCst), 2);

        let off = service(false, Arc::new(AtomicU64::new(0)));
        off.set_actions(fake(true));
        assert_eq!(off.switch(Mode::Background), Switch::Unavailable);
        let refused = service(true, Arc::new(AtomicU64::new(0)));
        refused.set_actions(fake(false));
        assert_eq!(refused.switch(Mode::Background), Switch::Unavailable);
    }

    #[test]
    fn settings_open_only_with_actions() {
        let s = service(false, Arc::new(AtomicU64::new(0)));
        assert!(!s.open_settings());
        let a = fake(true);
        s.set_actions(a.clone());
        assert!(s.open_settings());
        assert_eq!(a.opened.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn the_stream_sends_state_first_then_changes_and_commands() {
        let s = service(true, Arc::new(AtomicU64::new(0)));
        let mut resp = s.open();
        assert_eq!(
            resp.headers()["content-type"],
            "application/x-ndjson; charset=utf-8"
        );
        let first = line(&mut resp).await.unwrap();
        assert!(
            first.starts_with("{\"type\":\"state\",\"available\":true"),
            "{first}"
        );
        // No change, no line.
        s.set_detected(Detected::default());
        s.set_detected(Detected {
            locked: true,
            ..Detected::default()
        });
        let second = line(&mut resp).await.unwrap();
        assert!(second.contains("\"locked\":true"), "{second}");
        s.command(Command::NextObject);
        s.command(Command::NextBackground);
        assert_eq!(
            line(&mut resp).await.unwrap(),
            "{\"type\":\"command\",\"command\":\"next-object\"}\n"
        );
        assert_eq!(
            line(&mut resp).await.unwrap(),
            "{\"type\":\"command\",\"command\":\"next-background\"}\n"
        );
    }

    #[tokio::test]
    async fn a_new_stream_ends_the_previous_and_dispose_ends_the_current() {
        let s = service(true, Arc::new(AtomicU64::new(0)));
        let mut first = s.open();
        let mut second = s.open();
        let _ = line(&mut second).await;
        // The first one's waiting state line was discarded when it ended.
        assert!(line(&mut first).await.is_none(), "first ended");
        s.dispose();
        s.dispose();
        assert!(line(&mut second).await.is_none(), "ended on shutdown");
        // With no stream open, a command goes nowhere and nothing panics.
        s.command(Command::NextObject);
    }

    #[tokio::test]
    async fn at_most_twenty_lines_wait_and_the_stream_is_forgotten_when_closed() {
        let s = service(true, Arc::new(AtomicU64::new(0)));
        let mut resp = s.open();
        for _ in 0..30 {
            s.command(Command::NextObject);
        }
        let mut count = 0;
        while count < 40 {
            let got = tokio::time::timeout(Duration::from_millis(50), line(&mut resp)).await;
            match got {
                Ok(Some(_)) => count += 1,
                _ => break,
            }
        }
        assert_eq!(count, 20);
        drop(resp);
        tokio::task::yield_now().await;
        assert!(s.lock().stream.is_none());
    }

    #[tokio::test(start_paused = true)]
    async fn the_heartbeat_beats_every_25_seconds_only_while_open() {
        let s = service(true, Arc::new(AtomicU64::new(0)));
        let mut resp = s.open();
        let _ = line(&mut resp).await;
        let got = tokio::time::timeout(Duration::from_secs(26), line(&mut resp))
            .await
            .unwrap();
        assert_eq!(got.as_deref(), Some("{}\n"));
        drop(resp);
        tokio::task::yield_now().await;
        assert!(s.lock().stream.is_none());
    }
}
