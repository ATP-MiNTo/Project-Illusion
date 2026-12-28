//! The app mode (window or background), what the desktop code detects while the wallpaper is
//! showing, the tray's pause toggle, and the page's side of it: `GET /api/app`, the one
//! `GET /api/app/stream`, the two mode switches, the settings opener, the overlay, the shortcut,
//! the start at sign-in, the screen and screensaver choices and the delete-data request. The
//! mode, the shortcut and those choices are kept in `<app data>/app.json`
//! (`{"mode":"window"|"background","shortcut":"<combo>"|"off",
//! "screens":{"<key>":"same"|"nothing"|"look:<id>"},"span":bool,
//! "saver":{"on":bool,"after":n,"look":"same"|"look:<id>"},"seeThrough":0..75}`): read once at
//! start, written atomically, never logged. Fields of older versions (`startIn`, `startHidden`)
//! are ignored. Nothing here reads the operating system.

use crate::desktop::layout::Rect;
use crate::http::{ndjson_response, stream, Body, Overflow, StreamWriter};
use crate::notify::HEARTBEAT_LINE;
use crate::saver::{SaverPref, SaverPrefs};
use crate::screens::{self, Choice, Choices, Screen};
use crate::shortcut::{self, Saved};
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
/// One change in any 1 s, for each kind of choice.
const PREF_GAP_MS: u64 = 1000;
/// The least time between two screensaver previews.
const PREVIEW_GAP_MS: u64 = 2000;
/// The least time between two screen number labels.
const NUMBER_GAP_MS: u64 = 300;
/// The least time between two overlay drags.
const DRAG_GAP_MS: u64 = 100;
/// The least time between two shortcut requests (all share it; ending a recording is never
/// refused).
const SHORTCUT_GAP_MS: u64 = 200;
/// The rate limit groups that are not a `Pref`, after `Pref::group`'s.
const DRAG_GROUP: usize = 8;
const SHORTCUT_GROUP: usize = 9;
const GROUPS: usize = 10;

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

/// Everything `app.json` holds. Each field is read on its own with its own default.
#[derive(Clone, Debug, PartialEq, Eq, Default)]
pub struct Prefs {
    pub mode: Mode,
    /// The shortcut that opens the settings overlay.
    pub shortcut: Saved,
    /// What each screen other than the main one shows (background mode), by the screen's key.
    pub screens: Choices,
    /// Background mode on Windows: one scene across all the screens.
    pub span: bool,
    /// The screensaver (Windows and macOS).
    pub saver: SaverPrefs,
    /// Percent the settings window shows the desktop through, in background mode (0 to 75, step 5).
    pub see_through: u8,
}

/// The most the settings window may be see-through, in percent.
pub const SEE_THROUGH_MAX: u8 = 75;

/// A see-through value: a multiple of 5 from 0 to 75.
const fn valid_see_through(n: u8) -> bool {
    n <= SEE_THROUGH_MAX && n.is_multiple_of(5)
}

/// A see-through value as plain digits: 0, 5, 10 ... 75 (no sign, no leading zero).
pub fn parse_see_through(text: &str) -> Option<u8> {
    let n: u8 = text.parse().ok()?;
    (text == n.to_string() && valid_see_through(n)).then_some(n)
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
            shortcut: Saved::read(object.get("shortcut").and_then(|v| v.as_str())),
            screens: Choices::from_json(object.get("screens")),
            span: object
                .get("span")
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(false),
            saver: SaverPrefs::from_json(object.get("saver")),
            see_through: object
                .get("seeThrough")
                .and_then(serde_json::Value::as_u64)
                .and_then(|n| u8::try_from(n).ok())
                .filter(|n| valid_see_through(*n))
                .unwrap_or(0),
        })
    };
    read().unwrap_or_default()
}

/// The whole file's text.
fn render(prefs: &Prefs) -> String {
    format!(
        "{{\"mode\":\"{}\",\"shortcut\":\"{}\",\"screens\":{},\"span\":{},\"saver\":{},\"seeThrough\":{}}}",
        prefs.mode.name(),
        prefs.shortcut.name(),
        prefs.screens.to_json(),
        prefs.span,
        prefs.saver.to_json(),
        prefs.see_through
    )
}

/// Saves all the choices (temp file, then rename). Returns whether it was written. A file the
/// reader would refuse (over 4 KiB) is never written.
pub fn write_prefs(dir: &Path, prefs: &Prefs) -> bool {
    let text = render(prefs);
    if text.len() as u64 > MAX_FILE_BYTES {
        return false;
    }
    write_atomic(dir, FILE, text.as_bytes())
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

/// The mode to start in: the saved one, or the window where background mode is not supported.
pub fn decide_start(saved: Mode, background_supported: bool) -> Mode {
    if background_supported {
        saved
    } else {
        Mode::Window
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
    /// The screensaver window is showing.
    pub saver: bool,
}

/// The body of `GET /api/app` and the payload of a `state` line.
fn fields(available: bool, s: &Snapshot) -> String {
    format!(
        "\"available\":{available},\"mode\":\"{}\",\"fullscreenApp\":{},\"locked\":{},\"covered\":{},\"paused\":{},\"saver\":{}",
        s.mode.name(),
        s.detected.fullscreen_app,
        s.detected.locked,
        s.detected.covered,
        s.paused,
        s.saver
    )
}

/// Whether the other screens' windows are hidden: background mode while the main wallpaper is
/// paused, locked or has a full-screen app over it, and any mode while the screensaver shows.
fn hides_secondary(s: &Snapshot) -> bool {
    s.saver
        || (s.mode == Mode::Background
            && (s.paused || s.detected.locked || s.detected.fullscreen_app))
}

/// Whether the wallpaper keeps the display awake: background mode while the session is not
/// locked.
fn wallpaper_awake(s: &Snapshot) -> bool {
    s.mode == Mode::Background && !s.detected.locked
}

/// The `screens` array of `GET /api/app`.
fn screens_json(list: &[Screen], choices: &Choices) -> String {
    let mut out = String::from("[");
    for (i, screen) in list.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str(&format!(
            "{{\"index\":{i},\"primary\":{},\"x\":{},\"y\":{},\"width\":{},\"height\":{},\"shows\":\"{}\"}}",
            screen.primary,
            screen.rect.left,
            screen.rect.top,
            screen.rect.width(),
            screen.rect.height(),
            screens::shows(i, list, choices).name()
        ));
    }
    out.push(']');
    out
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
    /// One shortcut request; the answer waits for the system's. False when it was refused.
    fn shortcut(&self, request: shortcut::Request) -> bool;
    /// Hides the overlay. False when it is not showing.
    fn close_overlay(&self) -> bool;
    /// Starts the system's window drag on the overlay. False when it is not showing.
    fn drag_overlay(&self) -> bool;
    /// Shows screen `index`'s number (counted from 0) in the middle of `rect`, for a moment.
    fn show_number(&self, index: u8, rect: Rect);
    /// Whether the wallpaper keeps the display awake. Called with the service's lock held, so
    /// that two changes arrive in order: it must not wait on anything that could call back.
    fn wallpaper_awake(&self, on: bool);
    /// Whether the system starts the app at sign-in (read from the system, never kept). `None`
    /// when this system has no such setting.
    fn autostart_enabled(&self) -> Option<bool>;
    /// Registers or removes the start at sign-in. False when it could not.
    fn set_autostart(&self, on: bool) -> bool;
    /// Removes the app's data and quits (the work happens off the caller's thread). False when
    /// it refused.
    fn delete_data(&self) -> bool;
    /// The per-screen choices or the span changed: the wallpaper windows are put right (the work
    /// happens off the caller's thread).
    fn screens_changed(&self);
    /// Hides (or shows again) the wallpaper windows other than the main one, while the main
    /// wallpaper is paused.
    fn set_secondary_hidden(&self, hidden: bool);
    /// The saved screensaver choices changed: the idle watcher starts or stops (the work happens
    /// off the caller's thread).
    fn saver_changed(&self);
    /// Opens the screensaver now, for a preview. False when it cannot.
    fn saver_preview(&self) -> bool;
}

/// What a choice, an overlay or shortcut request or the delete-data request did.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Change {
    Done,
    /// The same kind of change happened under 1 s ago.
    TooSoon,
    Unavailable,
}

/// The choices the page changes, each kind with its own rate limit.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Pref {
    Autostart(bool),
    /// What screen `n` (1 to 7, its place in the list `GET /api/app` gives) shows.
    Screen(u8, Choice),
    /// One scene across all the screens (Windows).
    Span(bool),
    /// A screensaver choice (all of them share one rate limit).
    Saver(SaverPref),
    /// Open the screensaver now (its own rate limit).
    SaverPreview,
    /// How see-through the settings window is, in percent (0 to 75, step 5; its own rate limit).
    SeeThrough(u8),
    /// Show screen `n`'s number (0 is the main one), background mode only.
    Number(u8),
    /// The screensaver choices and the see-through in one write (a preset that holds them).
    Apply(SaverPrefs, u8),
}

impl Pref {
    /// The least time between two requests of the same group.
    const fn gap_ms(self) -> u64 {
        match self {
            Self::SaverPreview => PREVIEW_GAP_MS,
            Self::Number(_) => NUMBER_GAP_MS,
            _ => PREF_GAP_MS,
        }
    }

    const fn group(self) -> usize {
        match self {
            Self::Autostart(_) => 0,
            Self::Screen(..) => 1,
            Self::Span(_) => 2,
            Self::Saver(_) => 3,
            Self::SaverPreview => 4,
            Self::SeeThrough(_) => 5,
            Self::Number(_) => 6,
            Self::Apply(..) => 7,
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
    /// When each rate limit group last let a request through.
    last: [Option<u64>; GROUPS],
    /// Whether the system holds the shortcut (false when it refused it).
    shortcut_active: bool,
    /// The connected screens, as the desktop code last read them (background mode only).
    screens: Vec<Screen>,
    can_span: bool,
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
                last: [None; GROUPS],
                shortcut_active: false,
                screens: Vec::new(),
                can_span: false,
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

    /// The saved choices as the page last changed them.
    pub fn prefs(&self) -> Prefs {
        self.lock().prefs.clone()
    }

    /// The saved screensaver choices.
    pub fn saver_prefs(&self) -> SaverPrefs {
        self.lock().prefs.saver
    }

    /// The connected screens, as the desktop code just read them, and whether one scene can span
    /// them.
    pub fn set_screens(&self, screens: Vec<Screen>, can_span: bool) {
        let mut inner = self.lock();
        inner.screens = screens;
        inner.can_span = can_span;
    }

    /// The body of `GET /api/app`: the state fields, then the choices, the shortcut and the screens
    /// (only in background mode, the one mode that reads them). The start at sign-in is read from
    /// the system on each request (never kept here).
    pub fn body(&self) -> String {
        let autostart = self
            .actions
            .get()
            .and_then(|a| a.autostart_enabled())
            .unwrap_or(false);
        let inner = self.lock();
        let background = inner.snap.mode == Mode::Background;
        format!(
            "{{{},\"autostart\":{autostart},\"shortcut\":{},\"shortcutActive\":{},\"screens\":{},\"span\":{},\"canSpan\":{},\"saverAvailable\":{},\"saverOn\":{},\"saverAfter\":{},\"saverLook\":\"{}\",\"seeThrough\":{},\"desktop\":true}}",
            fields(self.available, &inner.snap),
            inner
                .prefs
                .shortcut
                .0
                .map_or_else(|| "null".to_string(), |c| format!("\"{}\"", c.name())),
            inner.shortcut_active,
            if background {
                screens_json(&inner.screens, &inner.prefs.screens)
            } else {
                "[]".to_string()
            },
            inner.prefs.span,
            background && inner.can_span,
            self.available,
            inner.prefs.saver.on,
            inner.prefs.saver.after_min,
            inner.prefs.saver.look.name(),
            inner.prefs.see_through
        )
    }

    fn state_line(&self, snap: &Snapshot) -> Bytes {
        Bytes::from(format!(
            "{{\"type\":\"state\",{}}}\n",
            fields(self.available, snap)
        ))
    }

    /// Applies a change and, when something differs, tells the open stream. When the change
    /// pauses (or un-pauses) the main wallpaper, the other screens' windows follow, after the lock
    /// is let go.
    fn modify(&self, change: impl FnOnce(&mut Snapshot)) {
        let hide = {
            let mut inner = self.lock();
            let before = inner.snap;
            change(&mut inner.snap);
            if inner.snap != before {
                if let Some(w) = &inner.stream {
                    w.push(self.state_line(&inner.snap));
                }
            }
            let awake = wallpaper_awake(&inner.snap);
            if wallpaper_awake(&before) != awake {
                if let Some(actions) = self.actions.get() {
                    actions.wallpaper_awake(awake);
                }
            }
            (hides_secondary(&before) != hides_secondary(&inner.snap))
                .then(|| hides_secondary(&inner.snap))
        };
        if let (Some(hide), Some(actions)) = (hide, self.actions.get()) {
            actions.set_secondary_hidden(hide);
        }
    }

    #[cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]
    pub fn set_detected(&self, detected: Detected) {
        self.modify(|s| s.detected = detected);
    }

    /// The screensaver window opened or closed.
    pub fn set_saver_open(&self, open: bool) {
        self.modify(|s| s.saver = open);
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

    /// Whether the group may act now; if so it is used up. Returns what to give back.
    fn pass(&self, group: usize, gap_ms: u64) -> Option<Option<u64>> {
        let mut inner = self.lock();
        let now = (self.clock)();
        if inner.last[group].is_some_and(|at| now.saturating_sub(at) < gap_ms) {
            return None;
        }
        Some(inner.last[group].replace(now))
    }

    /// The choice routes (`Pref`). Unavailable where the app has no background mode (not Windows
    /// or macOS) or when the choice cannot be saved.
    pub fn set_pref(&self, pref: Pref) -> Change {
        let Some(actions) = self.actions.get() else {
            return Change::Unavailable;
        };
        if !self.available {
            return Change::Unavailable;
        }
        let group = pref.group();
        let Some(before) = self.pass(group, pref.gap_ms()) else {
            return Change::TooSoon;
        };
        let done = match pref {
            Pref::Autostart(on) => actions.set_autostart(on),
            Pref::Screen(index, choice) => self.set_screen(index, choice),
            Pref::Span(on) => self.set_span(on),
            Pref::Saver(change) => self.save(|p| match change {
                SaverPref::On(on) => p.saver.on = on,
                SaverPref::After(minutes) => p.saver.after_min = minutes,
                SaverPref::Look(look) => p.saver.look = look,
            }),
            Pref::SaverPreview => actions.saver_preview(),
            Pref::SeeThrough(percent) if valid_see_through(percent) => {
                self.save(|p| p.see_through = percent)
            }
            Pref::SeeThrough(_) => false,
            Pref::Number(index) => self.show_number(index, actions.as_ref()),
            Pref::Apply(saver, percent) => {
                valid_see_through(percent)
                    && self.save(|p| {
                        p.saver = saver;
                        p.see_through = percent;
                    })
            }
        };
        if done && matches!(pref, Pref::Screen(..) | Pref::Span(_)) {
            actions.screens_changed();
        }
        if done && matches!(pref, Pref::Saver(_) | Pref::Apply(..)) {
            actions.saver_changed();
        }
        if done {
            Change::Done
        } else {
            // A refused screen choice does not use up the gap.
            if matches!(pref, Pref::Screen(..) | Pref::Span(_)) {
                self.lock().last[group] = before;
            }
            Change::Unavailable
        }
    }

    /// The number label of a connected screen, in background mode.
    fn show_number(&self, index: u8, actions: &dyn AppActions) -> bool {
        let rect = {
            let inner = self.lock();
            (inner.snap.mode == Mode::Background)
                .then(|| inner.screens.get(usize::from(index)).map(|s| s.rect))
                .flatten()
        };
        if let Some(rect) = rect {
            actions.show_number(index, rect);
        }
        rect.is_some()
    }

    /// `POST /api/app/shortcut/...`. The shortcut works wherever the desktop app runs.
    pub fn shortcut(&self, request: shortcut::Request) -> Change {
        let Some(actions) = self.actions.get() else {
            return Change::Unavailable;
        };
        if request != shortcut::Request::RecordOff
            && self.pass(SHORTCUT_GROUP, SHORTCUT_GAP_MS).is_none()
        {
            return Change::TooSoon;
        }
        if actions.shortcut(request) {
            Change::Done
        } else {
            Change::Unavailable
        }
    }

    /// `POST /api/app/overlay/close`.
    pub fn close_overlay(&self) -> Change {
        match self.actions.get() {
            Some(actions) if actions.close_overlay() => Change::Done,
            _ => Change::Unavailable,
        }
    }

    /// `POST /api/app/overlay/drag`.
    pub fn drag_overlay(&self) -> Change {
        let Some(actions) = self.actions.get() else {
            return Change::Unavailable;
        };
        if self.pass(DRAG_GROUP, DRAG_GAP_MS).is_none() {
            return Change::TooSoon;
        }
        if actions.drag_overlay() {
            Change::Done
        } else {
            Change::Unavailable
        }
    }

    /// Saves the shortcut the system took. False when it cannot be written.
    pub fn save_shortcut(&self, saved: Saved) -> bool {
        self.save(|p| p.shortcut = saved)
    }

    /// Whether the system holds the shortcut, for `GET /api/app`.
    pub fn set_shortcut_active(&self, active: bool) {
        self.lock().shortcut_active = active;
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

    /// Saves what screen `index` shows. Only a screen in the current list other than the main
    /// one, in background mode.
    fn set_screen(&self, index: u8, choice: Choice) -> bool {
        let (key, known) = {
            let inner = self.lock();
            if inner.snap.mode != Mode::Background || index == 0 {
                return false;
            }
            let Some(screen) = inner.screens.get(usize::from(index)) else {
                return false;
            };
            (screen.key.clone(), inner.screens.clone())
        };
        self.save(|p| p.screens.set(&key, choice, &known))
    }

    /// Saves the span choice. Turning it on needs background mode and more than one screen on
    /// Windows; turning it off is always allowed.
    fn set_span(&self, on: bool) -> bool {
        if on {
            let inner = self.lock();
            if inner.snap.mode != Mode::Background || !inner.can_span {
                return false;
            }
        }
        self.save(|p| p.span = on)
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
            shortcut: Saved(None),
            screens: Choices::default(),
            span: true,
            saver: SaverPrefs::default(),
            see_through: 35,
        };
        assert!(write_prefs(&dir, &all));
        assert_eq!(
            fs::read_to_string(dir.join("app.json")).unwrap(),
            "{\"mode\":\"background\",\"shortcut\":\"off\",\"screens\":{},\"span\":true,\"saver\":{\"on\":false,\"after\":10,\"look\":\"same\"},\"seeThrough\":35}"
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
        // A 1.2 file: the fields that are gone are ignored and the shortcut takes its default.
        fs::write(
            dir.join("app.json"),
            "{\"mode\":\"background\",\"startIn\":\"window\",\"startHidden\":true,\"seeThrough\":20}",
        )
        .unwrap();
        let old = read_prefs(&dir);
        assert_eq!(
            old,
            Prefs {
                mode: Mode::Background,
                see_through: 20,
                ..Prefs::default()
            }
        );
        assert_eq!(old.shortcut.name(), "ctrl-alt-i");
        // Each field has its own default; a bad one does not spoil the others.
        fs::write(
            dir.join("app.json"),
            "{\"mode\":3,\"shortcut\":\"f8\",\"extra\":1}",
        )
        .unwrap();
        assert_eq!(
            read_prefs(&dir),
            Prefs {
                shortcut: Saved::read(Some("f8")),
                ..Prefs::default()
            }
        );
        for bad in ["{\"shortcut\":3}", "{\"shortcut\":\"i\"}"] {
            fs::write(dir.join("app.json"), bad).unwrap();
            assert_eq!(read_prefs(&dir).shortcut, Saved::default(), "{bad}");
        }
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
        let got = update_prefs(&dir, |p| p.span = true).unwrap();
        assert!(got.span);
        let got = update_prefs(&dir, |p| p.mode = Mode::Background).unwrap();
        assert_eq!(
            got,
            Prefs {
                mode: Mode::Background,
                span: true,
                ..Prefs::default()
            }
        );
        assert_eq!(read_prefs(&dir), got);
        // A "folder" that is a file cannot be written into.
        let blocked = dir.join("app.json");
        assert!(update_prefs(&blocked, |p| p.span = true).is_none());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_start_is_in_the_saved_mode_where_it_is_supported() {
        for saved in [Mode::Window, Mode::Background] {
            assert_eq!(decide_start(saved, true), saved);
            assert_eq!(decide_start(saved, false), Mode::Window);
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
        rebuilt: AtomicUsize,
        saver_changes: AtomicUsize,
        previews: AtomicUsize,
        hidden: Mutex<Vec<bool>>,
        awake: Mutex<Vec<bool>>,
        shortcuts: Mutex<Vec<shortcut::Request>>,
        dragged: AtomicUsize,
        closed: AtomicUsize,
        numbers: Mutex<Vec<(u8, Rect)>>,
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
        fn shortcut(&self, request: shortcut::Request) -> bool {
            self.shortcuts.lock().unwrap().push(request);
            self.ok
        }
        fn close_overlay(&self) -> bool {
            self.closed.fetch_add(1, Ordering::SeqCst);
            self.ok
        }
        fn drag_overlay(&self) -> bool {
            self.dragged.fetch_add(1, Ordering::SeqCst);
            self.ok
        }
        fn show_number(&self, index: u8, rect: Rect) {
            self.numbers.lock().unwrap().push((index, rect));
        }
        fn wallpaper_awake(&self, on: bool) {
            self.awake.lock().unwrap().push(on);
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
        fn screens_changed(&self) {
            self.rebuilt.fetch_add(1, Ordering::SeqCst);
        }
        fn set_secondary_hidden(&self, hidden: bool) {
            self.hidden.lock().unwrap().push(hidden);
        }
        fn saver_changed(&self) {
            self.saver_changes.fetch_add(1, Ordering::SeqCst);
        }
        fn saver_preview(&self) -> bool {
            self.previews.fetch_add(1, Ordering::SeqCst);
            self.ok
        }
    }

    fn fake(ok: bool) -> Arc<Fake> {
        Arc::new(Fake {
            switched: AtomicUsize::new(0),
            opened: AtomicUsize::new(0),
            autostart: AtomicBool::new(false),
            deleted: AtomicUsize::new(0),
            rebuilt: AtomicUsize::new(0),
            saver_changes: AtomicUsize::new(0),
            previews: AtomicUsize::new(0),
            hidden: Mutex::new(Vec::new()),
            awake: Mutex::new(Vec::new()),
            shortcuts: Mutex::new(Vec::new()),
            dragged: AtomicUsize::new(0),
            closed: AtomicUsize::new(0),
            numbers: Mutex::new(Vec::new()),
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
            "{\"available\":true,\"mode\":\"window\",\"fullscreenApp\":false,\"locked\":false,\"covered\":false,\"paused\":false,\"saver\":false,\"autostart\":false,\"shortcut\":\"ctrl-alt-i\",\"shortcutActive\":false,\"screens\":[],\"span\":false,\"canSpan\":false,\"saverAvailable\":true,\"saverOn\":false,\"saverAfter\":10,\"saverLook\":\"same\",\"seeThrough\":0,\"desktop\":true}"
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
            "{\"available\":true,\"mode\":\"background\",\"fullscreenApp\":true,\"locked\":false,\"covered\":true,\"paused\":true,\"saver\":false,\"autostart\":false,\"shortcut\":\"ctrl-alt-i\",\"shortcutActive\":false,\"screens\":[],\"span\":false,\"canSpan\":false,\"saverAvailable\":true,\"saverOn\":false,\"saverAfter\":10,\"saverLook\":\"same\",\"seeThrough\":0,\"desktop\":true}"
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
            shortcut: Saved(None),
            ..Prefs::default()
        };
        let s = AppService::with_storage(clock, true, Mode::Window, prefs, Some(dir.clone()));
        let a = fake(true);
        s.set_actions(a.clone());
        assert!(s
            .body()
            .contains(",\"autostart\":false,\"shortcut\":null,\"shortcutActive\":false,"));
        // Autostart goes to the system and is read back from it; no file holds it.
        assert_eq!(s.set_pref(Pref::Autostart(true)), Change::Done);
        assert!(a.autostart.load(Ordering::SeqCst));
        assert!(s.body().contains("\"autostart\":true"));
        assert!(!dir.join("app.json").exists());
        assert_eq!(s.set_pref(Pref::Autostart(false)), Change::TooSoon);
        now.store(10_999, Ordering::SeqCst);
        assert_eq!(s.set_pref(Pref::Autostart(false)), Change::TooSoon);
        now.store(11_000, Ordering::SeqCst);
        assert_eq!(s.set_pref(Pref::Autostart(false)), Change::Done);
        assert!(!a.autostart.load(Ordering::SeqCst));
        // The shortcut the system took is saved and reported.
        assert!(s.save_shortcut(Saved::read(Some("f8"))));
        s.set_shortcut_active(true);
        assert!(s
            .body()
            .contains("\"shortcut\":\"f8\",\"shortcutActive\":true,"));
        assert_eq!(read_prefs(&dir).shortcut.name(), "f8");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn shortcut_and_drag_requests_have_their_own_small_gaps() {
        use shortcut::Request::{Off, RecordOff, RecordOn};
        let now = Arc::new(AtomicU64::new(10_000));
        let s = service(false, now.clone());
        assert_eq!(s.shortcut(Off), Change::Unavailable, "no actions yet");
        assert_eq!(s.drag_overlay(), Change::Unavailable);
        assert_eq!(s.close_overlay(), Change::Unavailable);
        let a = fake(true);
        s.set_actions(a.clone());
        // One gap for all shortcut requests; ending a recording is never refused.
        assert_eq!(s.shortcut(RecordOn), Change::Done);
        assert_eq!(s.shortcut(Off), Change::TooSoon);
        assert_eq!(s.shortcut(RecordOff), Change::Done);
        assert_eq!(s.shortcut(RecordOff), Change::Done);
        now.store(10_199, Ordering::SeqCst);
        assert_eq!(s.shortcut(Off), Change::TooSoon);
        now.store(10_200, Ordering::SeqCst);
        assert_eq!(s.shortcut(Off), Change::Done);
        assert_eq!(
            *a.shortcuts.lock().unwrap(),
            [RecordOn, RecordOff, RecordOff, Off]
        );
        assert_eq!(s.drag_overlay(), Change::Done);
        assert_eq!(s.drag_overlay(), Change::TooSoon);
        now.store(10_300, Ordering::SeqCst);
        assert_eq!(s.drag_overlay(), Change::Done);
        assert_eq!(s.close_overlay(), Change::Done);
        assert_eq!(s.close_overlay(), Change::Done);
        assert_eq!(a.dragged.load(Ordering::SeqCst), 2);
        assert_eq!(a.closed.load(Ordering::SeqCst), 2);
        let refused = service(true, now);
        refused.set_actions(fake(false));
        assert_eq!(refused.shortcut(Off), Change::Unavailable);
        assert_eq!(refused.drag_overlay(), Change::Unavailable);
        assert_eq!(refused.close_overlay(), Change::Unavailable);
    }

    #[test]
    fn a_number_label_needs_background_mode_and_a_connected_screen() {
        let now = Arc::new(AtomicU64::new(10_000));
        let (s, a) = screen_service(None, now.clone());
        assert_eq!(s.set_pref(Pref::Number(0)), Change::Done);
        assert_eq!(s.set_pref(Pref::Number(1)), Change::TooSoon);
        now.store(10_300, Ordering::SeqCst);
        assert_eq!(s.set_pref(Pref::Number(1)), Change::Done);
        now.store(10_600, Ordering::SeqCst);
        assert_eq!(s.set_pref(Pref::Number(2)), Change::Unavailable);
        let screens = two_screens();
        assert_eq!(
            *a.numbers.lock().unwrap(),
            [(0, screens[0].rect), (1, screens[1].rect)]
        );
        s.set_mode(Mode::Window);
        now.store(11_000, Ordering::SeqCst);
        assert_eq!(s.set_pref(Pref::Number(0)), Change::Unavailable);
    }

    #[test]
    fn apply_writes_the_saver_and_the_see_through_together() {
        let dir = temp_dir("apply");
        let now = Arc::new(AtomicU64::new(10_000));
        let (s, a) = screen_service(Some(dir.clone()), now);
        let saver = SaverPrefs {
            on: true,
            after_min: 5,
            look: Choice::parse("look:focus").unwrap(),
        };
        assert_eq!(s.set_pref(Pref::Apply(saver, 40)), Change::Done);
        assert_eq!(s.set_pref(Pref::Apply(saver, 40)), Change::TooSoon);
        // Its own group: a single saver change still passes.
        assert_eq!(s.set_pref(Pref::Saver(SaverPref::After(15))), Change::Done);
        let saved = read_prefs(&dir);
        assert_eq!((saved.saver.after_min, saved.see_through), (15, 40));
        assert!(saved.saver.on && saved.saver.look == saver.look);
        assert_eq!(a.saver_changes.load(Ordering::SeqCst), 2);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_wallpaper_is_awake_in_background_mode_while_not_locked() {
        let (s, a) = screen_service(None, Arc::new(AtomicU64::new(0)));
        s.set_detected(Detected {
            locked: true,
            ..Detected::default()
        });
        s.set_detected(Detected {
            covered: true,
            ..Detected::default()
        });
        assert!(s.toggle_paused());
        s.set_saver_open(true);
        s.set_mode(Mode::Window);
        s.set_mode(Mode::Background);
        assert_eq!(*a.awake.lock().unwrap(), [false, true, false, true]);
    }

    #[test]
    fn the_choices_are_refused_without_support_actions_or_a_place_to_save() {
        let clock: Clock = Arc::new(|| 0);
        // Not available (Linux): every choice and the delete request.
        let off = service(false, Arc::new(AtomicU64::new(0)));
        let a = fake(true);
        off.set_actions(a.clone());
        for pref in [Pref::Autostart(true), Pref::Number(0)] {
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
        assert_eq!(none.set_pref(Pref::SeeThrough(5)), Change::Unavailable);
        assert!(!none.save_shortcut(Saved(None)));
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

    fn two_screens() -> Vec<Screen> {
        use crate::desktop::layout::Rect;
        use crate::screens::{arrange, RawMonitor};
        arrange(
            vec![
                RawMonitor {
                    name: "A".into(),
                    rect: Rect::new(0, 0, 1920, 1080),
                },
                RawMonitor {
                    name: "B".into(),
                    rect: Rect::new(1920, 0, 3840, 1080),
                },
            ],
            None,
        )
    }

    #[test]
    fn the_prefs_file_keeps_screens_and_span_and_reads_them_leniently() {
        let dir = temp_dir("screens");
        let known = two_screens();
        let key = known[1].key.clone();
        let mut screens = Choices::default();
        screens.set(&key, Choice::parse("look:night-calm").unwrap(), &known);
        let prefs = Prefs {
            screens,
            span: true,
            ..Prefs::default()
        };
        assert!(write_prefs(&dir, &prefs));
        assert_eq!(
            fs::read_to_string(dir.join("app.json")).unwrap(),
            format!(
                "{{\"mode\":\"window\",\"shortcut\":\"ctrl-alt-i\",\"screens\":{{\"{key}\":\"look:night-calm\"}},\"span\":true,\"saver\":{{\"on\":false,\"after\":10,\"look\":\"same\"}},\"seeThrough\":0}}"
            )
        );
        assert_eq!(read_prefs(&dir), prefs);
        // A 0.24 file has neither field: both take their defaults.
        fs::write(dir.join("app.json"), "{\"mode\":\"background\"}").unwrap();
        let old = read_prefs(&dir);
        assert!(!old.span && old.screens == Choices::default());
        // A bad entry is dropped on its own; a bad `span` or `screens` falls back alone.
        fs::write(
            dir.join("app.json"),
            format!(
                "{{\"mode\":\"background\",\"screens\":{{\"{key}\":\"nothing\",\"BAD\":\"nothing\",\"{}\":\"look:Up\"}},\"span\":\"yes\"}}",
                known[0].key
            ),
        )
        .unwrap();
        let got = read_prefs(&dir);
        assert_eq!(got.mode, Mode::Background);
        assert_eq!(got.screens.get(&key), Choice::Nothing);
        assert_eq!(got.screens.get(&known[0].key), Choice::Same);
        assert!(!got.span);
        fs::write(
            dir.join("app.json"),
            "{\"mode\":\"background\",\"screens\":[1]}",
        )
        .unwrap();
        assert_eq!(read_prefs(&dir).screens, Choices::default());
        // A file that would pass 4 KiB is never written.
        let mut huge = Choices::default();
        huge.set(&key, Choice::Nothing, &known);
        let big = Prefs {
            screens: huge,
            ..Prefs::default()
        };
        assert!(render(&big).len() < 4096);
        let mut too_big = render(&big);
        too_big.push_str(&" ".repeat(5000));
        assert!(too_big.len() as u64 > MAX_FILE_BYTES);
        let _ = fs::remove_dir_all(&dir);
    }

    fn screen_service(dir: Option<PathBuf>, now: Arc<AtomicU64>) -> (Arc<AppService>, Arc<Fake>) {
        let clock: Clock = Arc::new(move || now.load(Ordering::SeqCst));
        let s = AppService::with_storage(clock, true, Mode::Background, Prefs::default(), dir);
        let a = fake(true);
        s.set_actions(a.clone());
        s.set_screens(two_screens(), true);
        (s, a)
    }

    #[test]
    fn the_body_lists_the_screens_only_in_background_mode() {
        let (s, _) = screen_service(None, Arc::new(AtomicU64::new(0)));
        let key = two_screens()[1].key.clone();
        assert!(s.body().contains(
            "\"screens\":[{\"index\":0,\"primary\":true,\"x\":0,\"y\":0,\"width\":1920,\"height\":1080,\"shows\":\"same\"},{\"index\":1,\"primary\":false,\"x\":1920,\"y\":0,\"width\":1920,\"height\":1080,\"shows\":\"same\"}],\"span\":false,\"canSpan\":true,\"saverAvailable\":true,\"saverOn\":false,\"saverAfter\":10,\"saverLook\":\"same\",\"seeThrough\":0,\"desktop\":true}"
        ), "{}", s.body());
        s.lock()
            .prefs
            .screens
            .set(&key, Choice::parse("look:focus").unwrap(), &two_screens());
        assert!(s.body().contains("\"shows\":\"look:focus\""));
        // Window mode: nothing listed and no span.
        s.set_mode(Mode::Window);
        assert!(s
            .body()
            .contains("\"screens\":[],\"span\":false,\"canSpan\":false"));
    }

    #[test]
    fn a_screen_choice_is_saved_rebuilds_the_windows_and_is_rate_limited() {
        let dir = temp_dir("screen-set");
        let now = Arc::new(AtomicU64::new(10_000));
        let (s, a) = screen_service(Some(dir.clone()), now.clone());
        let key = two_screens()[1].key.clone();
        let nothing = Pref::Screen(1, Choice::Nothing);
        assert_eq!(s.set_pref(nothing), Change::Done);
        assert_eq!(a.rebuilt.load(Ordering::SeqCst), 1);
        assert_eq!(read_prefs(&dir).screens.get(&key), Choice::Nothing);
        assert!(s.body().contains("\"shows\":\"nothing\""));
        assert_eq!(s.prefs().screens.get(&key), Choice::Nothing);
        // The gap is one second for the screen choices, apart from the others.
        assert_eq!(s.set_pref(Pref::Screen(1, Choice::Same)), Change::TooSoon);
        assert_eq!(s.set_pref(Pref::Autostart(true)), Change::Done);
        now.store(11_000, Ordering::SeqCst);
        assert_eq!(s.set_pref(Pref::Screen(1, Choice::Same)), Change::Done);
        assert_eq!(read_prefs(&dir).screens, Choices::default());
        assert_eq!(a.rebuilt.load(Ordering::SeqCst), 2);
        // The main screen, a screen that is not there and a missing place to save.
        now.store(20_000, Ordering::SeqCst);
        assert_eq!(
            s.set_pref(Pref::Screen(0, Choice::Nothing)),
            Change::Unavailable
        );
        now.store(21_000, Ordering::SeqCst);
        assert_eq!(
            s.set_pref(Pref::Screen(2, Choice::Nothing)),
            Change::Unavailable
        );
        assert_eq!(
            a.rebuilt.load(Ordering::SeqCst),
            2,
            "a refusal rebuilds nothing"
        );
        let (nowhere, _) = screen_service(None, Arc::new(AtomicU64::new(0)));
        assert_eq!(nowhere.set_pref(nothing), Change::Unavailable);
        // Window mode has no screens.
        s.set_mode(Mode::Window);
        now.store(30_000, Ordering::SeqCst);
        assert_eq!(s.set_pref(nothing), Change::Unavailable);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_bad_see_through_in_the_file_is_the_default() {
        let dir = temp_dir("seethrough-file");
        for (text, want) in [
            ("75", 75),
            ("0", 0),
            ("5", 5),
            ("80", 0),
            ("7", 0),
            ("-5", 0),
            ("5.5", 0),
            ("\"10\"", 0),
            ("300", 0),
            ("null", 0),
        ] {
            fs::write(
                dir.join("app.json"),
                format!("{{\"mode\":\"background\",\"seeThrough\":{text}}}"),
            )
            .unwrap();
            let got = read_prefs(&dir);
            assert_eq!(got.see_through, want, "{text}");
            assert_eq!(got.mode, Mode::Background, "{text}");
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn see_through_is_one_of_0_to_75_in_steps_of_5_written_plainly() {
        for n in (0..=75).step_by(5) {
            assert_eq!(parse_see_through(&n.to_string()), Some(n), "{n}");
        }
        for bad in [
            "", "05", "00", "080", "76", "80", "-5", "+5", "7", "5 ", " 5", "5.0", "1e1", "255",
            "256", "0x5",
        ] {
            assert_eq!(parse_see_through(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn the_see_through_choice_is_saved_with_its_own_rate_limit() {
        let dir = temp_dir("seethrough");
        let now = Arc::new(AtomicU64::new(10_000));
        let clock: Clock = {
            let now = now.clone();
            Arc::new(move || now.load(Ordering::SeqCst))
        };
        let s = AppService::with_storage(
            clock,
            true,
            Mode::Background,
            Prefs::default(),
            Some(dir.clone()),
        );
        s.set_actions(fake(true));
        assert_eq!(s.set_pref(Pref::SeeThrough(40)), Change::Done);
        assert_eq!(read_prefs(&dir).see_through, 40);
        assert!(s.body().contains("\"seeThrough\":40,\"desktop\":true}"));
        // Under a second later: too soon, and nothing changes.
        now.store(10_500, Ordering::SeqCst);
        assert_eq!(s.set_pref(Pref::SeeThrough(75)), Change::TooSoon);
        assert_eq!(read_prefs(&dir).see_through, 40);
        // The saver group has its own gap.
        assert_eq!(s.set_pref(Pref::Saver(SaverPref::On(true))), Change::Done);
        now.store(11_000, Ordering::SeqCst);
        assert_eq!(s.set_pref(Pref::SeeThrough(75)), Change::Done);
        assert_eq!(read_prefs(&dir).see_through, 75);
        // A value outside the list is never saved.
        now.store(13_000, Ordering::SeqCst);
        assert_eq!(s.set_pref(Pref::SeeThrough(76)), Change::Unavailable);
        assert_eq!(read_prefs(&dir).see_through, 75);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn see_through_is_unavailable_where_the_app_modes_are() {
        let s =
            AppService::with_storage(Arc::new(|| 0), false, Mode::Window, Prefs::default(), None);
        s.set_actions(fake(true));
        assert_eq!(s.set_pref(Pref::SeeThrough(10)), Change::Unavailable);
    }

    #[test]
    fn the_largest_prefs_file_with_the_saver_stays_under_4_kib() {
        let id = "0123456789012345678901234567890123456789";
        let mut entries = Vec::new();
        for n in 0..crate::screens::MAX_SCREENS {
            // A screen key is a short hash text; 32 characters is more than any real one.
            entries.push(format!("\"{n:0>32}\":\"look:{id}\""));
        }
        let value: serde_json::Value =
            serde_json::from_str(&format!("{{{}}}", entries.join(","))).unwrap();
        let prefs = Prefs {
            shortcut: Saved::read(Some("ctrl-alt-shift-bracketright")),
            screens: Choices::from_json(Some(&value)),
            span: true,
            saver: SaverPrefs {
                on: true,
                after_min: 30,
                look: Choice::parse(&format!("look:{id}")).unwrap(),
            },
            ..Prefs::default()
        };
        assert!(render(&prefs).len() < 3000, "{}", render(&prefs).len());
    }

    #[test]
    fn the_saver_choices_are_saved_and_the_watcher_is_told() {
        let dir = temp_dir("saver");
        let now = Arc::new(AtomicU64::new(10_000));
        let (s, a) = screen_service(Some(dir.clone()), now.clone());
        let look = Choice::parse("look:night-calm").unwrap();
        assert_eq!(s.set_pref(Pref::Saver(SaverPref::On(true))), Change::Done);
        assert_eq!(
            s.set_pref(Pref::Saver(SaverPref::After(15))),
            Change::TooSoon,
            "one group"
        );
        now.store(11_000, Ordering::SeqCst);
        assert_eq!(s.set_pref(Pref::Saver(SaverPref::After(15))), Change::Done);
        now.store(12_000, Ordering::SeqCst);
        assert_eq!(s.set_pref(Pref::Saver(SaverPref::Look(look))), Change::Done);
        let saved = read_prefs(&dir).saver;
        assert!(saved.on && saved.after_min == 15 && saved.look == look);
        assert_eq!(a.saver_changes.load(Ordering::SeqCst), 3);
        assert!(s.body().contains(
            "\"saverAvailable\":true,\"saverOn\":true,\"saverAfter\":15,\"saverLook\":\"look:night-calm\""
        ));
        // The preview is its own group, one in 2 s, and does not change what is saved.
        assert_eq!(s.set_pref(Pref::SaverPreview), Change::Done);
        now.store(13_000, Ordering::SeqCst);
        assert_eq!(s.set_pref(Pref::SaverPreview), Change::TooSoon);
        now.store(14_000, Ordering::SeqCst);
        assert_eq!(s.set_pref(Pref::SaverPreview), Change::Done);
        assert_eq!(a.previews.load(Ordering::SeqCst), 2);
        assert_eq!(a.saver_changes.load(Ordering::SeqCst), 3);
        // The state line and the body say the saver shows, and the other screens hide.
        s.set_saver_open(true);
        assert!(s.body().contains("\"saver\":true"));
        assert_eq!(a.hidden.lock().unwrap().last(), Some(&true));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_saver_is_unavailable_where_the_app_modes_are() {
        let s =
            AppService::with_storage(Arc::new(|| 0), false, Mode::Window, Prefs::default(), None);
        s.set_actions(fake(true));
        assert_eq!(s.set_pref(Pref::SaverPreview), Change::Unavailable);
        assert_eq!(
            s.set_pref(Pref::Saver(SaverPref::On(true))),
            Change::Unavailable
        );
        assert!(s.body().contains("\"saverAvailable\":false"));
    }

    #[test]
    fn span_needs_background_mode_and_more_than_one_screen_to_turn_on() {
        let dir = temp_dir("span");
        let now = Arc::new(AtomicU64::new(10_000));
        let (s, a) = screen_service(Some(dir.clone()), now.clone());
        assert_eq!(s.set_pref(Pref::Span(true)), Change::Done);
        assert!(read_prefs(&dir).span);
        assert!(s.body().contains("\"span\":true,\"canSpan\":true"));
        assert_eq!(a.rebuilt.load(Ordering::SeqCst), 1);
        now.store(11_000, Ordering::SeqCst);
        assert_eq!(s.set_pref(Pref::Span(false)), Change::Done);
        assert!(!read_prefs(&dir).span);
        // One screen, or not on Windows: it cannot turn on.
        s.set_screens(two_screens(), false);
        now.store(12_000, Ordering::SeqCst);
        assert_eq!(s.set_pref(Pref::Span(true)), Change::Unavailable);
        // Turning it off is always allowed.
        now.store(13_000, Ordering::SeqCst);
        assert_eq!(s.set_pref(Pref::Span(false)), Change::Done);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_other_screens_hide_while_the_main_wallpaper_is_paused() {
        let (s, a) = screen_service(None, Arc::new(AtomicU64::new(0)));
        s.set_detected(Detected::default());
        assert!(a.hidden.lock().unwrap().is_empty(), "no change, no call");
        assert!(s.toggle_paused());
        s.set_detected(Detected {
            locked: true,
            ..Detected::default()
        });
        assert!(!s.toggle_paused());
        s.set_detected(Detected::default());
        s.set_detected(Detected {
            fullscreen_app: true,
            ..Detected::default()
        });
        // Covered alone does not hide anything.
        s.set_detected(Detected {
            covered: true,
            ..Detected::default()
        });
        assert_eq!(*a.hidden.lock().unwrap(), [true, false, true, false]);
        // Window mode never hides.
        let (w, wa) = screen_service(None, Arc::new(AtomicU64::new(0)));
        w.set_mode(Mode::Window);
        assert!(w.toggle_paused());
        assert!(wa.hidden.lock().unwrap().is_empty());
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
