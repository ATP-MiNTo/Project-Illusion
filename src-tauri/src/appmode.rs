//! The app mode (window or background), what the desktop code detects while the wallpaper is
//! showing, the tray's pause toggle, and the page's side of it: `GET /api/app`, the one
//! `GET /api/app/stream`, the two mode switches, the settings opener, the start-up choices
//! (start at sign-in, where the app starts, the hidden start) and the delete-data request. The
//! mode and the two start choices are kept in `<app data>/app.json`
//! (`{"mode":"window"|"background","startIn":"last"|"window"|"background","startHidden":bool}`):
//! read once at start, written atomically, never logged. Nothing here reads the operating system.

use crate::http::{ndjson_response, stream, Body, Overflow, StreamWriter};
use crate::notify::HEARTBEAT_LINE;
use crate::update::store::write_atomic;
use crate::util::Clock;
use bytes::Bytes;
use hyper::Response;
use std::fs;
use std::path::{Path, PathBuf};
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
/// One change in any 1 s, for each of the three start-up choices.
const PREF_GAP_MS: u64 = 1000;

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

/// Where the app starts.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum StartIn {
    /// The mode it was last in.
    #[default]
    Last,
    Window,
    Background,
}

impl StartIn {
    pub fn name(self) -> &'static str {
        match self {
            Self::Last => "last",
            Self::Window => "window",
            Self::Background => "background",
        }
    }

    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "last" => Some(Self::Last),
            "window" => Some(Self::Window),
            "background" => Some(Self::Background),
            _ => None,
        }
    }
}

/// Everything `app.json` holds. Each field is read on its own with its own default.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub struct Prefs {
    pub mode: Mode,
    pub start_in: StartIn,
    /// Window mode only, and only when Windows or macOS started the app at sign-in.
    pub start_hidden: bool,
}

/// The saved choices. Missing, unreadable, invalid or oversized is the defaults; a field that is
/// missing or not valid takes its own default and leaves the others alone.
pub fn read_prefs(dir: &Path) -> Prefs {
    let path = dir.join(FILE);
    let read = || -> Option<Prefs> {
        let meta = fs::metadata(&path).ok()?;
        if !meta.is_file() || meta.len() > MAX_FILE_BYTES {
            return None;
        }
        let value: serde_json::Value = serde_json::from_slice(&fs::read(&path).ok()?).ok()?;
        let object = value.as_object()?;
        Some(Prefs {
            mode: object
                .get("mode")
                .and_then(|v| v.as_str())
                .and_then(Mode::parse)
                .unwrap_or_default(),
            start_in: object
                .get("startIn")
                .and_then(|v| v.as_str())
                .and_then(StartIn::parse)
                .unwrap_or_default(),
            start_hidden: object
                .get("startHidden")
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(false),
        })
    };
    read().unwrap_or_default()
}

/// Saves all the choices (temp file, then rename). Returns whether it was written.
pub fn write_prefs(dir: &Path, prefs: &Prefs) -> bool {
    write_atomic(
        dir,
        FILE,
        format!(
            "{{\"mode\":\"{}\",\"startIn\":\"{}\",\"startHidden\":{}}}",
            prefs.mode.name(),
            prefs.start_in.name(),
            prefs.start_hidden
        )
        .as_bytes(),
    )
}

/// Reads the file, changes what `change` changes and writes the whole file back, in one call.
/// Returns the new choices when they were written.
pub fn update_prefs(dir: &Path, change: impl FnOnce(&mut Prefs)) -> Option<Prefs> {
    // One writer at a time, so two changes cannot lose each other's field.
    static WRITING: Mutex<()> = Mutex::new(());
    let _one = WRITING
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut prefs = read_prefs(dir);
    change(&mut prefs);
    write_prefs(dir, &prefs).then_some(prefs)
}

/// What a start does: the mode to build and whether its window shows.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Start {
    pub mode: Mode,
    pub visible: bool,
}

/// The start decision. Any start follows `start_in` (`Last` is the saved mode); background mode
/// falls back to the window where it is not supported. The hidden start applies only to the window
/// mode and only to a start by the system at sign-in.
pub fn decide_start(
    saved: Mode,
    start_in: StartIn,
    start_hidden: bool,
    launched_by_autostart: bool,
    background_supported: bool,
) -> Start {
    let wanted = match start_in {
        StartIn::Last => saved,
        StartIn::Window => Mode::Window,
        StartIn::Background => Mode::Background,
    };
    let mode = if wanted == Mode::Background && !background_supported {
        Mode::Window
    } else {
        wanted
    };
    Start {
        mode,
        visible: !(start_hidden && launched_by_autostart && mode == Mode::Window),
    }
}

/// Removes what the app keeps in its data folder: `app.json` and the `update` folder. Nothing
/// else, and never a path from input: `dir` must be absolute and named like the app's identifier
/// (the folder the app resolved for itself), or nothing is touched. Returns false when it refused
/// or could not remove something that exists.
pub fn delete_data(dir: &Path, identifier: &str) -> bool {
    if identifier.is_empty()
        || !dir.is_absolute()
        || dir.file_name().and_then(|n| n.to_str()) != Some(identifier)
    {
        return false;
    }
    let mut ok = true;
    let file = dir.join(FILE);
    if fs::symlink_metadata(&file).is_ok() {
        ok &= fs::remove_file(&file).is_ok();
    }
    let updates = dir.join("update");
    match fs::symlink_metadata(&updates) {
        Ok(meta) if meta.is_dir() => ok &= fs::remove_dir_all(&updates).is_ok(),
        Ok(_) => ok &= fs::remove_file(&updates).is_ok(),
        Err(_) => {}
    }
    ok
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
    /// Whether the system starts the app at sign-in (read from the system, never kept). `None`
    /// when this system has no such setting.
    fn autostart_enabled(&self) -> Option<bool>;
    /// Registers or removes the start at sign-in. False when it could not.
    fn set_autostart(&self, on: bool) -> bool;
    /// Removes the app's data and quits (the work happens off the caller's thread). False when
    /// it refused.
    fn delete_data(&self) -> bool;
}

/// What a start-up choice or the delete-data request did.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Change {
    Done,
    /// The same kind of change happened under 1 s ago.
    TooSoon,
    Unavailable,
}

/// The three start-up choices, each with its own rate limit.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Pref {
    Autostart(bool),
    StartIn(StartIn),
    StartHidden(bool),
}

impl Pref {
    const fn group(self) -> usize {
        match self {
            Self::Autostart(_) => 0,
            Self::StartIn(_) => 1,
            Self::StartHidden(_) => 2,
        }
    }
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
    prefs: Prefs,
    last_pref: [Option<u64>; 3],
}

pub struct AppService {
    /// True when background mode can run here (Windows and macOS desktop app).
    available: bool,
    clock: Clock,
    heartbeat: Duration,
    actions: OnceLock<Arc<dyn AppActions>>,
    /// `<app data>`: where `app.json` is written. None means the choices cannot be saved.
    data_dir: Option<PathBuf>,
    inner: Mutex<Inner>,
}

impl AppService {
    #[cfg(test)]
    pub fn new(clock: Clock, available: bool, mode: Mode) -> Arc<Self> {
        Self::with_storage(clock, available, mode, Prefs::default(), None)
    }

    /// `prefs` are what `app.json` held at start (`mode` is the one the app starts in).
    pub fn with_storage(
        clock: Clock,
        available: bool,
        mode: Mode,
        prefs: Prefs,
        data_dir: Option<PathBuf>,
    ) -> Arc<Self> {
        Self::build(
            clock,
            available,
            mode,
            prefs,
            data_dir,
            Duration::from_millis(HEARTBEAT_MS),
        )
    }

    fn build(
        clock: Clock,
        available: bool,
        mode: Mode,
        prefs: Prefs,
        data_dir: Option<PathBuf>,
        heartbeat: Duration,
    ) -> Arc<Self> {
        Arc::new(Self {
            available,
            clock,
            heartbeat,
            actions: OnceLock::new(),
            data_dir,
            inner: Mutex::new(Inner {
                snap: Snapshot {
                    mode,
                    ..Snapshot::default()
                },
                stream: None,
                last_switch: None,
                prefs,
                last_pref: [None; 3],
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

    /// The body of `GET /api/app`: the state fields, then the start-up choices. The start at
    /// sign-in is read from the system on each request (never kept here).
    pub fn body(&self) -> String {
        let autostart = self
            .actions
            .get()
            .and_then(|a| a.autostart_enabled())
            .unwrap_or(false);
        let inner = self.lock();
        format!(
            "{{{},\"autostart\":{autostart},\"startIn\":\"{}\",\"startHidden\":{},\"desktop\":true}}",
            fields(self.available, &inner.snap),
            inner.prefs.start_in.name(),
            inner.prefs.start_hidden
        )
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

    /// `POST /api/app/autostart/...`, `/start-in/...` and `/start-hidden/...`. Unavailable where
    /// the app has no start-up choices (not Windows or macOS), when the choice cannot be saved,
    /// and for the background start where background mode is not supported.
    pub fn set_pref(&self, pref: Pref) -> Change {
        let Some(actions) = self.actions.get() else {
            return Change::Unavailable;
        };
        if !self.available {
            return Change::Unavailable;
        }
        {
            let mut inner = self.lock();
            let now = (self.clock)();
            let group = pref.group();
            if inner.last_pref[group].is_some_and(|at| now.saturating_sub(at) < PREF_GAP_MS) {
                return Change::TooSoon;
            }
            inner.last_pref[group] = Some(now);
        }
        let done = match pref {
            Pref::Autostart(on) => actions.set_autostart(on),
            Pref::StartIn(start_in) => self.save(|p| p.start_in = start_in),
            Pref::StartHidden(hidden) => self.save(|p| p.start_hidden = hidden),
        };
        if done {
            Change::Done
        } else {
            Change::Unavailable
        }
    }

    /// Writes `app.json` with the change and keeps the new values for `GET /api/app`.
    fn save(&self, change: impl FnOnce(&mut Prefs)) -> bool {
        let Some(dir) = &self.data_dir else {
            return false;
        };
        let Some(prefs) = update_prefs(dir, change) else {
            return false;
        };
        self.lock().prefs = prefs;
        true
    }

    /// `POST /api/app/delete-data`: the desktop code removes the data and quits.
    pub fn delete_data(&self) -> Change {
        match self.actions.get() {
            Some(actions) if actions.delete_data() => Change::Done,
            _ => Change::Unavailable,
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
    use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};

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
    fn the_prefs_file_round_trips_and_bad_files_mean_the_defaults() {
        let dir = temp_dir("file");
        assert_eq!(read_prefs(&dir), Prefs::default(), "missing");
        let all = Prefs {
            mode: Mode::Background,
            start_in: StartIn::Window,
            start_hidden: true,
        };
        assert!(write_prefs(&dir, &all));
        assert_eq!(
            fs::read_to_string(dir.join("app.json")).unwrap(),
            "{\"mode\":\"background\",\"startIn\":\"window\",\"startHidden\":true}"
        );
        assert_eq!(read_prefs(&dir), all);
        assert!(!dir.join("app.json.tmp").exists(), "no temp file left");
        // A file from before the start choices (only the mode) keeps working.
        fs::write(dir.join("app.json"), "{\"mode\":\"background\"}").unwrap();
        assert_eq!(
            read_prefs(&dir),
            Prefs {
                mode: Mode::Background,
                ..Prefs::default()
            }
        );
        // Each field has its own default; a bad one does not spoil the others.
        fs::write(
            dir.join("app.json"),
            "{\"mode\":3,\"startIn\":\"background\",\"startHidden\":\"yes\",\"extra\":1}",
        )
        .unwrap();
        assert_eq!(
            read_prefs(&dir),
            Prefs {
                mode: Mode::Window,
                start_in: StartIn::Background,
                start_hidden: false,
            }
        );
        for bad in [
            "",
            "nope",
            "{",
            "[]",
            "3",
            "{\"mode\":\"Background\"}",
            "{}",
        ] {
            fs::write(dir.join("app.json"), bad).unwrap();
            assert_eq!(read_prefs(&dir), Prefs::default(), "{bad:?}");
        }
        let big = format!("{{\"mode\":\"background\",\"x\":\"{}\"}}", "a".repeat(5000));
        fs::write(dir.join("app.json"), big).unwrap();
        assert_eq!(read_prefs(&dir), Prefs::default(), "oversized");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn update_prefs_changes_one_field_and_keeps_the_rest() {
        let dir = temp_dir("update");
        let got = update_prefs(&dir, |p| p.start_hidden = true).unwrap();
        assert!(got.start_hidden);
        let got = update_prefs(&dir, |p| p.mode = Mode::Background).unwrap();
        assert_eq!(
            got,
            Prefs {
                mode: Mode::Background,
                start_in: StartIn::Last,
                start_hidden: true
            }
        );
        assert_eq!(read_prefs(&dir), got);
        // A "folder" that is a file cannot be written into.
        let blocked = dir.join("app.json");
        assert!(update_prefs(&blocked, |p| p.start_hidden = true).is_none());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_start_decision_table() {
        use Mode::{Background as B, Window as W};
        use StartIn::{Background as SB, Last, Window as SW};
        // (saved, start_in, hidden, by autostart, background supported) -> (mode, visible)
        let table = [
            (W, Last, false, false, true, W, true),
            (B, Last, false, false, true, B, true),
            (B, Last, false, true, true, B, true),
            (B, SW, false, false, true, W, true),
            (W, SB, false, false, true, B, true),
            (W, SB, false, true, true, B, true),
            // Background is not supported: always the window.
            (B, Last, false, false, false, W, true),
            (W, SB, false, false, false, W, true),
            // The hidden start: window mode and a start by the system only.
            (W, Last, true, true, true, W, false),
            (W, Last, true, false, true, W, true),
            (B, SW, true, true, true, W, false),
            (B, Last, true, true, true, B, true),
            (W, SB, true, true, true, B, true),
            (W, SB, true, true, false, W, false),
        ];
        for (saved, start_in, hidden, auto, supported, mode, visible) in table {
            assert_eq!(
                decide_start(saved, start_in, hidden, auto, supported),
                Start { mode, visible },
                "{saved:?} {start_in:?} hidden={hidden} auto={auto} supported={supported}"
            );
        }
    }

    #[test]
    fn delete_data_removes_only_its_two_fixed_names_in_its_own_folder() {
        let base = temp_dir("delete");
        let id = "com.example.illusion";
        let dir = base.join(id);
        fs::create_dir_all(dir.join("update")).unwrap();
        fs::write(dir.join("app.json"), "{}").unwrap();
        fs::write(dir.join("update/pending.bin"), "x").unwrap();
        fs::write(dir.join("other.txt"), "keep").unwrap();
        // Refused: another name, a relative path, an empty identifier.
        assert!(!delete_data(&dir, "com.example.other"));
        assert!(!delete_data(&dir, ""));
        assert!(!delete_data(Path::new("relative").join(id).as_path(), id));
        assert!(!delete_data(Path::new("/"), id));
        assert!(dir.join("app.json").exists() && dir.join("update").exists());
        assert!(delete_data(&dir, id));
        assert!(!dir.join("app.json").exists());
        assert!(!dir.join("update").exists());
        assert!(dir.join("other.txt").exists(), "nothing else is touched");
        // Nothing there is not a failure.
        assert!(delete_data(&dir, id));
        let _ = fs::remove_dir_all(&base);
    }

    struct Fake {
        switched: AtomicUsize,
        opened: AtomicUsize,
        autostart: AtomicBool,
        deleted: AtomicUsize,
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
        fn autostart_enabled(&self) -> Option<bool> {
            Some(self.autostart.load(Ordering::SeqCst))
        }
        fn set_autostart(&self, on: bool) -> bool {
            self.autostart.store(on, Ordering::SeqCst);
            self.ok
        }
        fn delete_data(&self) -> bool {
            self.deleted.fetch_add(1, Ordering::SeqCst);
            self.ok
        }
    }

    fn fake(ok: bool) -> Arc<Fake> {
        Arc::new(Fake {
            switched: AtomicUsize::new(0),
            opened: AtomicUsize::new(0),
            autostart: AtomicBool::new(false),
            deleted: AtomicUsize::new(0),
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
            "{\"available\":true,\"mode\":\"window\",\"fullscreenApp\":false,\"locked\":false,\"covered\":false,\"paused\":false,\"autostart\":false,\"startIn\":\"last\",\"startHidden\":false,\"desktop\":true}"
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
            "{\"available\":true,\"mode\":\"background\",\"fullscreenApp\":true,\"locked\":false,\"covered\":true,\"paused\":true,\"autostart\":false,\"startIn\":\"last\",\"startHidden\":false,\"desktop\":true}"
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
    fn the_body_reads_autostart_from_the_system_and_the_choices_from_the_file() {
        let dir = temp_dir("body");
        let now = Arc::new(AtomicU64::new(10_000));
        let clock: Clock = {
            let now = now.clone();
            Arc::new(move || now.load(Ordering::SeqCst))
        };
        let prefs = Prefs {
            mode: Mode::Window,
            start_in: StartIn::Background,
            start_hidden: true,
        };
        let s = AppService::with_storage(clock, true, Mode::Window, prefs, Some(dir.clone()));
        let a = fake(true);
        s.set_actions(a.clone());
        assert!(s
            .body()
            .ends_with(",\"autostart\":false,\"startIn\":\"background\",\"startHidden\":true,\"desktop\":true}"));
        // Autostart goes to the system and is read back from it; no file holds it.
        assert_eq!(s.set_pref(Pref::Autostart(true)), Change::Done);
        assert!(a.autostart.load(Ordering::SeqCst));
        assert!(s.body().contains("\"autostart\":true"));
        assert!(!dir.join("app.json").exists());
        // The other two are saved, each with its own gap.
        assert_eq!(s.set_pref(Pref::StartIn(StartIn::Window)), Change::Done);
        assert_eq!(s.set_pref(Pref::StartHidden(false)), Change::Done);
        assert!(s
            .body()
            .ends_with("\"startIn\":\"window\",\"startHidden\":false,\"desktop\":true}"));
        assert_eq!(read_prefs(&dir).start_in, StartIn::Window);
        assert!(!read_prefs(&dir).start_hidden);
        assert_eq!(s.set_pref(Pref::StartIn(StartIn::Last)), Change::TooSoon);
        assert_eq!(s.set_pref(Pref::StartHidden(true)), Change::TooSoon);
        assert_eq!(s.set_pref(Pref::Autostart(false)), Change::TooSoon);
        now.store(10_999, Ordering::SeqCst);
        assert_eq!(s.set_pref(Pref::StartIn(StartIn::Last)), Change::TooSoon);
        now.store(11_000, Ordering::SeqCst);
        assert_eq!(s.set_pref(Pref::StartIn(StartIn::Last)), Change::Done);
        assert_eq!(s.set_pref(Pref::Autostart(false)), Change::Done);
        assert!(!a.autostart.load(Ordering::SeqCst));
        // The mode already in the file is kept.
        assert_eq!(read_prefs(&dir).mode, Mode::Window);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_choices_are_refused_without_support_actions_or_a_place_to_save() {
        let clock: Clock = Arc::new(|| 0);
        // Not available (Linux): every choice and the delete request.
        let off = service(false, Arc::new(AtomicU64::new(0)));
        let a = fake(true);
        off.set_actions(a.clone());
        for pref in [
            Pref::Autostart(true),
            Pref::StartIn(StartIn::Background),
            Pref::StartHidden(true),
        ] {
            assert_eq!(off.set_pref(pref), Change::Unavailable, "{pref:?}");
        }
        // Deleting the data does not need background support (Linux has it too).
        assert_eq!(off.delete_data(), Change::Done);
        assert_eq!(a.deleted.load(Ordering::SeqCst), 1);
        // No actions yet.
        let none = service(true, Arc::new(AtomicU64::new(0)));
        assert_eq!(none.set_pref(Pref::Autostart(true)), Change::Unavailable);
        assert_eq!(none.delete_data(), Change::Unavailable);
        // No data folder: the saved choices cannot be kept.
        none.set_actions(fake(true));
        assert_eq!(
            none.set_pref(Pref::StartIn(StartIn::Window)),
            Change::Unavailable
        );
        assert!(none.body().contains("\"startIn\":\"last\""));
        // The system refused the registration.
        let refused = AppService::with_storage(clock, true, Mode::Window, Prefs::default(), None);
        refused.set_actions(fake(false));
        assert_eq!(refused.set_pref(Pref::Autostart(true)), Change::Unavailable);
        assert_eq!(refused.delete_data(), Change::Unavailable);
        // The request reaches the desktop code when everything is in place.
        let ok = service(true, Arc::new(AtomicU64::new(0)));
        let a = fake(true);
        ok.set_actions(a.clone());
        assert_eq!(ok.delete_data(), Change::Done);
        assert_eq!(a.deleted.load(Ordering::SeqCst), 1);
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
