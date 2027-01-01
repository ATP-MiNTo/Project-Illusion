//! The desktop app's windows and tray: the main window in either app mode (in background mode one
//! wallpaper window for each screen that shows something), the tray (menu bar) icon and, in
//! background mode only, the one polling thread that reads the full-screen, locked and covered
//! states and notices when the monitors change. The settings window, the settings overlay, the
//! screen number label and the global shortcut are run by one thread of their own (`panels.rs`).
//! The screensaver has its own thread, running only while it is on or previewing (see
//! `saver.rs`). Everything here runs in
//! Rust; the page has no Tauri IPC and reaches it only through the guarded `/api/app` routes.
//!
//! The start at sign-in is registered with the system from here (Windows and macOS only), and the
//! delete-data request ends here too: it turns that off, removes the app's files, clears the
//! webview's data and quits. The settings export is the one download the webviews may make.
//!
//! Background mode is for Windows and macOS. On Linux the app is always in window mode (the tray
//! and the settings window still work).

#![cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]

pub mod layout;
#[cfg(target_os = "macos")]
mod macos;
mod outside;
mod panels;
#[cfg(windows)]
mod win32;

use crate::appmode::{self, AppActions, AppService, Command, Detected, Mode};
use crate::saver::{self, Action, OpenInfo};
use crate::screens::{self, Choice, Planned, RawMonitor, Screen};
use crate::shortcut;
use crate::update::UpdateService;
use crate::wake::{Platform, WakeHold};
use layout::Rect;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Wry};

/// How often the wallpaper reads the desktop state. Windows looks more often, so it sees soon
/// that the desktop shows again.
const POLL_EVERY: Duration = Duration::from_millis(if cfg!(windows) { 500 } else { 2000 });
/// The attach and monitor checks run on every this many readings: every 2 s on each system.
const UPKEEP_TICKS: u32 = if cfg!(windows) { 4 } else { 1 };
/// The longest a mode switch waits for the old window to go before it builds the new one.
const DESTROY_WAIT: Duration = Duration::from_secs(2);

/// Whether background mode can run on this system.
pub const fn background_supported() -> bool {
    cfg!(any(windows, target_os = "macos"))
}

/// The one thread that reads the desktop state and the monitor list. Dropping it stops it (it is
/// not waited for).
struct Poller {
    stop: Arc<(Mutex<bool>, Condvar)>,
}

impl Poller {
    fn start(desktop: Arc<Desktop>) -> Self {
        let stop = Arc::new((Mutex::new(false), Condvar::new()));
        let signal = Arc::clone(&stop);
        std::thread::spawn(move || {
            let (flag, wake) = &*signal;
            let mut ticks = 0u32;
            loop {
                {
                    let guard = flag
                        .lock()
                        .unwrap_or_else(std::sync::PoisonError::into_inner);
                    let (guard, _) = wake
                        .wait_timeout_while(guard, POLL_EVERY, |stopped| !*stopped)
                        .unwrap_or_else(std::sync::PoisonError::into_inner);
                    if *guard {
                        break;
                    }
                }
                // One reading at a time: the next wait starts after this one is done.
                let detected = sample();
                // The reading may have outlasted a mode switch: the window and the cleared state
                // are no longer this poller's, so it writes nothing.
                if *flag
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner)
                {
                    break;
                }
                desktop.app.set_detected(detected);
                ticks += 1;
                if ticks == UPKEEP_TICKS {
                    ticks = 0;
                    desktop.keep_attached();
                    desktop.check_screens();
                }
            }
        });
        Self { stop }
    }
}

impl Drop for Poller {
    fn drop(&mut self) {
        let (flag, wake) = &*self.stop;
        *flag
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = true;
        wake.notify_all();
    }
}

/// The one thread that reads the idle time for the screensaver. It exists only while the
/// screensaver is on or previewing; it ends itself when neither holds. Dropping it stops it (it is
/// not waited for).
struct IdleWatcher {
    stop: Arc<(Mutex<bool>, Condvar)>,
}

impl IdleWatcher {
    fn start(desktop: Arc<Desktop>) -> Self {
        let stop = Arc::new((Mutex::new(false), Condvar::new()));
        let signal = Arc::clone(&stop);
        std::thread::spawn(move || {
            let (flag, wake) = &*signal;
            loop {
                {
                    let mut guard = locked(flag);
                    // Nothing to watch: leave. The check and the flag are one step under the
                    // lock, so a preview that starts at the same time restarts the thread.
                    if *guard {
                        break;
                    }
                    if !desktop.wants_watcher() {
                        *guard = true;
                        break;
                    }
                    let every = saver::poll_every(desktop.saver_open_info().is_some());
                    let (guard, _) = wake
                        .wait_timeout_while(guard, every, |stopped| !*stopped)
                        .unwrap_or_else(std::sync::PoisonError::into_inner);
                    if *guard {
                        break;
                    }
                }
                // One reading at a time: the next wait starts after this one is done.
                desktop.watch_tick(flag);
            }
        });
        Self { stop }
    }

    fn finished(&self) -> bool {
        *locked(&self.stop.0)
    }
}

impl Drop for IdleWatcher {
    fn drop(&mut self) {
        let (flag, wake) = &*self.stop;
        *locked(flag) = true;
        wake.notify_all();
    }
}

/// The idle time in milliseconds, or None when the system gives no reading.
#[cfg(windows)]
fn idle_ms() -> Option<u64> {
    win32::idle_ms()
}

#[cfg(target_os = "macos")]
fn idle_ms() -> Option<u64> {
    macos::idle_ms()
}

#[cfg(not(any(windows, target_os = "macos")))]
fn idle_ms() -> Option<u64> {
    None
}

/// A full-screen app or a locked session.
#[cfg(windows)]
fn saver_blocked() -> bool {
    win32::saver_blocked()
}

#[cfg(target_os = "macos")]
fn saver_blocked() -> bool {
    macos::saver_blocked()
}

#[cfg(not(any(windows, target_os = "macos")))]
fn saver_blocked() -> bool {
    false
}

#[cfg(windows)]
fn sample() -> Detected {
    win32::sample()
}

#[cfg(target_os = "macos")]
fn sample() -> Detected {
    macos::sample()
}

#[cfg(not(any(windows, target_os = "macos")))]
fn sample() -> Detected {
    Detected::default()
}

/// The screensaver window while it is built or showing.
#[derive(Clone, Copy)]
struct SaverState {
    /// When the window was shown (set again once it is built).
    at: Instant,
    preview: bool,
    built: bool,
}

/// One wallpaper window: the main one (label `main`) or another screen's (`screen-<n>`), the
/// address query it was built with and the screen rectangle it fills.
struct Wall {
    label: String,
    query: String,
    rect: Rect,
    window: WebviewWindow,
    /// The window handle (Windows; 0 elsewhere).
    #[allow(dead_code)]
    hwnd: isize,
}

struct TrayItems {
    /// "Show Project Illusion": the window mode's main window.
    show: MenuItem<Wry>,
    pause: MenuItem<Wry>,
    mode: Option<MenuItem<Wry>>,
}

pub struct Desktop {
    handle: AppHandle,
    port: u16,
    app: Arc<AppService>,
    update: Arc<UpdateService>,
    runtime: tokio::runtime::Handle,
    wake: Arc<WakeHold<Platform>>,
    /// `<app data>`: where `app.json` lives.
    data_dir: Option<PathBuf>,
    switching: AtomicBool,
    poller: Mutex<Option<Poller>>,
    /// The idle watcher, present while the screensaver is on or previewing.
    watcher: Mutex<Option<IdleWatcher>>,
    saver_open: Mutex<Option<SaverState>>,
    tray: Mutex<Option<TrayItems>>,
    /// The wallpaper windows that exist (background mode). Never held across a call that waits on
    /// the event loop: the work takes the list out and puts it back.
    walls: Mutex<Vec<Wall>>,
    /// One window rebuild at a time.
    reconciling: Mutex<()>,
    /// A rebuild is running, so closing the last window does not quit the app.
    in_reconcile: AtomicBool,
    /// A rebuild is waiting to run.
    reconcile_queued: AtomicBool,
    /// The windows other than the main one are hidden while the main wallpaper is paused.
    hide_secondary: AtomicBool,
    /// The fingerprint of the monitors the windows were last put right for.
    screens_sig: AtomicU64,
    /// To the thread of the settings window, the overlay, the number label and the shortcut.
    /// Sending never waits, so the event loop's thread may do it.
    panels: mpsc::Sender<panels::Msg>,
    /// The overlay is showing.
    overlay_shown: AtomicBool,
}

/// Marks a window rebuild as running for as long as it lives.
struct Rebuilding<'a>(&'a AtomicBool);

impl<'a> Rebuilding<'a> {
    fn begin(flag: &'a AtomicBool) -> Self {
        flag.store(true, Ordering::SeqCst);
        Self(flag)
    }
}

impl Drop for Rebuilding<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// The window's label is one of the wallpaper's (`main` or `screen-<n>`). The number label's
/// (`screen-number`) is not.
fn is_wall_label(label: &str) -> bool {
    label == "main"
        || label
            .strip_prefix("screen-")
            .is_some_and(|n| n.parse::<u8>().is_ok())
}

/// The one rectangle to use when the monitors cannot be listed.
fn fallback_rect() -> Rect {
    #[cfg(windows)]
    {
        win32::primary_rect()
    }
    #[cfg(not(windows))]
    {
        Rect::new(0, 0, 1280, 720)
    }
}

fn raw_monitor(monitor: &tauri::Monitor) -> RawMonitor {
    let (position, size) = (monitor.position(), monitor.size());
    let wide = i32::try_from(size.width).unwrap_or(i32::MAX);
    let high = i32::try_from(size.height).unwrap_or(i32::MAX);
    RawMonitor {
        name: monitor.name().cloned().unwrap_or_default(),
        rect: Rect::new(
            position.x,
            position.y,
            position.x.saturating_add(wide),
            position.y.saturating_add(high),
        ),
    }
}

fn locked<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

impl Desktop {
    pub fn new(
        handle: AppHandle,
        port: u16,
        app: Arc<AppService>,
        update: Arc<UpdateService>,
        runtime: tokio::runtime::Handle,
        wake: Arc<WakeHold<Platform>>,
        data_dir: Option<PathBuf>,
    ) -> Arc<Self> {
        let (panels, inbox) = mpsc::channel();
        let desktop = Arc::new(Self {
            handle,
            port,
            app,
            update,
            runtime,
            wake,
            data_dir,
            switching: AtomicBool::new(false),
            poller: Mutex::new(None),
            watcher: Mutex::new(None),
            saver_open: Mutex::new(None),
            tray: Mutex::new(None),
            walls: Mutex::new(Vec::new()),
            reconciling: Mutex::new(()),
            in_reconcile: AtomicBool::new(false),
            reconcile_queued: AtomicBool::new(false),
            hide_secondary: AtomicBool::new(false),
            screens_sig: AtomicU64::new(0),
            panels,
            overlay_shown: AtomicBool::new(false),
        });
        desktop.app.set_actions(Arc::new(Arc::clone(&desktop)));
        panels::start(Arc::clone(&desktop), inbox);
        desktop
    }

    /// Whether a mode switch or a wallpaper window rebuild is destroying and building windows
    /// right now.
    pub fn is_switching(&self) -> bool {
        self.switching.load(Ordering::SeqCst) || self.in_reconcile.load(Ordering::SeqCst)
    }

    fn url(&self, query: &str) -> Option<Url> {
        format!("http://127.0.0.1:{}/{query}", self.port)
            .parse()
            .ok()
    }

    /// The page never leaves its own origin (the query is allowed). The one other address, the
    /// project link on the About page, is refused too and opened in the system browser instead
    /// (see `outside.rs`).
    fn guard_navigation(port: u16) -> impl Fn(&Url) -> bool + Send + 'static {
        move |u| match outside::decide(u, port) {
            outside::Decision::Allow => true,
            outside::Decision::Open => {
                outside::open_project();
                false
            }
            outside::Decision::Refuse => false,
        }
    }

    /// The webview's download hook: only the settings export (see `download`) is saved.
    fn download_hook(
        port: u16,
    ) -> impl Fn(tauri::Webview, tauri::webview::DownloadEvent<'_>) -> bool + Send + Sync + 'static
    {
        move |_webview, event| match event {
            tauri::webview::DownloadEvent::Requested { url, destination } => {
                match crate::download::destination(&url, port) {
                    Some(path) => {
                        *destination = path;
                        true
                    }
                    None => false,
                }
            }
            _ => true,
        }
    }

    /// The main window for `mode`. In background mode (Windows and macOS) this builds the
    /// wallpaper: one hidden window for each screen that shows something, each shown once it is
    /// behind the icons.
    pub fn build_main(self: &Arc<Self>, mode: Mode) -> tauri::Result<()> {
        if mode == Mode::Background {
            self.wake.sync(false);
            self.wake
                .sync_wallpaper(!self.app.snapshot().detected.locked);
            return self.reconcile();
        }
        let url = self
            .url("")
            .ok_or(tauri::Error::InvalidWebviewUrl("invalid address"))?;
        let window = WebviewWindowBuilder::new(&self.handle, "main", WebviewUrl::External(url))
            .title("Project Illusion")
            .on_navigation(Self::guard_navigation(self.port))
            .on_download(Self::download_hook(self.port))
            .inner_size(1280.0, 800.0)
            .resizable(true)
            .build()?;
        // Closing the window quits the whole app (Windows WM_CLOSE, macOS red button).
        let quit = self.handle.clone();
        window.on_window_event(move |event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                quit.exit(0);
            }
        });
        #[cfg(target_os = "macos")]
        {
            let _ = self
                .handle
                .set_activation_policy(tauri::ActivationPolicy::Regular);
            crate::keep_display_awake(&window, &self.wake, &self.runtime);
        }
        #[cfg(windows)]
        crate::follow_page_fullscreen(&window);
        #[cfg(not(any(windows, target_os = "macos")))]
        let _ = window;
        Ok(())
    }

    /// The monitors in the stable order (the main screen first), or none when they cannot be
    /// listed. The getters wait for the event loop, so this never runs where that would block it.
    fn read_screens(&self) -> Vec<Screen> {
        let Ok(monitors) = self.handle.available_monitors() else {
            return Vec::new();
        };
        let primary = self
            .handle
            .primary_monitor()
            .ok()
            .flatten()
            .map(|m| raw_monitor(&m));
        screens::arrange(monitors.iter().map(raw_monitor).collect(), primary.as_ref())
    }

    /// The poller's check: when the monitors differ from what the windows were built for, queue
    /// one rebuild. One monitor read for each check.
    fn check_screens(self: &Arc<Self>) {
        let now = self.read_screens();
        if !now.is_empty() && screens::signature(&now) != self.screens_sig.load(Ordering::SeqCst) {
            self.schedule_reconcile();
        }
    }

    /// Runs one rebuild on its own thread (a window is built and destroyed off the event loop's
    /// thread). A rebuild already waiting covers this one.
    fn schedule_reconcile(self: &Arc<Self>) {
        if self.reconcile_queued.swap(true, Ordering::SeqCst) {
            return;
        }
        let this = Arc::clone(self);
        std::thread::spawn(move || {
            let _ = this.reconcile();
        });
    }

    /// Puts the wallpaper windows right for the monitors and the saved choices: windows no longer
    /// wanted go, missing ones are built and ones whose address changed are built again. Does
    /// nothing outside background mode. An error is the main window failing to build.
    fn reconcile(self: &Arc<Self>) -> tauri::Result<()> {
        let _one = locked(&self.reconciling);
        self.reconcile_queued.store(false, Ordering::SeqCst);
        if !background_supported() || self.app.snapshot().mode != Mode::Background {
            return Ok(());
        }
        let _busy = Rebuilding::begin(&self.in_reconcile);
        let screens = self.read_screens();
        let can_span = cfg!(windows) && screens.len() > 1;
        if !screens.is_empty() {
            self.screens_sig
                .store(screens::signature(&screens), Ordering::SeqCst);
            self.app.set_screens(screens.clone(), can_span);
        }
        let prefs = self.app.prefs();
        let span = if prefs.span && can_span {
            screens::union(&screens)
        } else {
            None
        };
        let mut wanted = screens::plan(&screens, &prefs.screens, span);
        if wanted.is_empty() {
            // The monitors cannot be listed: keep what exists, or build the one main window.
            if locked(&self.walls).iter().any(|w| w.label == "main") {
                return Ok(());
            }
            wanted.push(Planned {
                label: "main".to_string(),
                query: "?mode=background&screens=1".to_string(),
                rect: fallback_rect(),
            });
        }
        let built = self.apply_plan(&wanted);
        let mut poller = locked(&self.poller);
        if poller.is_none() {
            *poller = Some(Poller::start(Arc::clone(self)));
        }
        built
    }

    /// Makes the windows that exist match `wanted`. Takes the list out of its lock for the
    /// duration, since destroying and building wait on the event loop.
    fn apply_plan(self: &Arc<Self>, wanted: &[Planned]) -> tauri::Result<()> {
        let old = std::mem::take(&mut *locked(&self.walls));
        let (mut kept, gone): (Vec<Wall>, Vec<Wall>) = old.into_iter().partition(|w| {
            wanted
                .iter()
                .any(|p| p.label == w.label && p.query == w.query)
        });
        // The window mode's main window is not in the list, but a switch removed it already.
        for wall in &gone {
            let _ = wall.window.destroy();
        }
        self.wait_until_gone(gone.iter().map(|w| w.label.as_str()));
        let mut to_place: Vec<(WebviewWindow, isize, Rect)> = Vec::new();
        let mut failed: Option<tauri::Error> = None;
        for plan in wanted {
            if let Some(wall) = kept.iter_mut().find(|w| w.label == plan.label) {
                if wall.rect != plan.rect {
                    wall.rect = plan.rect;
                    to_place.push((wall.window.clone(), wall.hwnd, wall.rect));
                }
                continue;
            }
            match self.build_wall(plan) {
                Ok(wall) => {
                    to_place.push((wall.window.clone(), wall.hwnd, wall.rect));
                    kept.push(wall);
                }
                Err(e) => {
                    if plan.label == "main" {
                        failed = Some(e);
                    }
                }
            }
        }
        *locked(&self.walls) = kept;
        self.place(to_place);
        self.apply_hidden(true);
        failed.map_or(Ok(()), Err)
    }

    /// One hidden wallpaper window (not yet behind the icons).
    fn build_wall(&self, plan: &Planned) -> tauri::Result<Wall> {
        let url = self
            .url(&plan.query)
            .ok_or(tauri::Error::InvalidWebviewUrl("invalid address"))?;
        let window =
            WebviewWindowBuilder::new(&self.handle, &plan.label, WebviewUrl::External(url))
                .title("Project Illusion")
                .on_navigation(Self::guard_navigation(self.port))
                .on_download(Self::download_hook(self.port))
                .decorations(false)
                .shadow(false)
                .skip_taskbar(true)
                .resizable(false)
                .focusable(false)
                .visible(false)
                .build()?;
        #[cfg(windows)]
        let hwnd = window.hwnd().map_or(0, |h| h.0 as isize);
        #[cfg(not(windows))]
        let hwnd = 0;
        Ok(Wall {
            label: plan.label.clone(),
            query: plan.query.clone(),
            rect: plan.rect,
            window,
            hwnd,
        })
    }

    /// Waits (2 s at most) until no window has one of these labels. `destroy` does not send a
    /// close request, so it does not quit the app.
    fn wait_until_gone<'a>(&self, labels: impl Iterator<Item = &'a str> + Clone) {
        let waited = std::time::Instant::now();
        while labels
            .clone()
            .any(|l| self.handle.get_webview_window(l).is_some())
            && waited.elapsed() < DESTROY_WAIT
        {
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    /// Destroys every wallpaper (or window mode main) window and waits for them to go.
    fn destroy_main_windows(&self) {
        let windows: Vec<WebviewWindow> = self
            .handle
            .webview_windows()
            .into_iter()
            .filter(|(label, _)| is_wall_label(label))
            .map(|(_, window)| window)
            .collect();
        for window in &windows {
            let _ = window.destroy();
        }
        locked(&self.walls).clear();
        let labels: Vec<String> = windows.iter().map(|w| w.label().to_string()).collect();
        self.wait_until_gone(labels.iter().map(String::as_str));
    }

    /// Puts the windows behind the desktop icons, each over its own screen's rectangle, and
    /// shows them (the windows other than `main` stay hidden while the wallpaper is paused). One
    /// call for all of them.
    fn place(&self, items: Vec<(WebviewWindow, isize, Rect)>) {
        if items.is_empty() {
            return;
        }
        #[cfg(windows)]
        {
            let hidden = self.hide_secondary.load(Ordering::SeqCst);
            let list: Vec<(isize, Rect, bool)> = items
                .iter()
                .map(|(w, h, r)| (*h, *r, w.label() == "main" || !hidden))
                .collect();
            let _ = self.handle.run_on_main_thread(move || {
                let _ = win32::attach_all(&list);
            });
        }
        #[cfg(target_os = "macos")]
        {
            let _ = self
                .handle
                .set_activation_policy(tauri::ActivationPolicy::Accessory);
            let hidden = self.hide_secondary.load(Ordering::SeqCst);
            let _ = self.handle.run_on_main_thread(move || {
                for (target, _, rect) in items {
                    let _ = target.set_position(tauri::PhysicalPosition::new(rect.left, rect.top));
                    let _ = target.set_size(tauri::PhysicalSize::new(
                        u32::try_from(rect.width()).unwrap_or(0),
                        u32::try_from(rect.height()).unwrap_or(0),
                    ));
                    if let Ok(ns_window) = target.ns_window() {
                        // SAFETY: the pointer is this window's `NSWindow`, used on the main thread.
                        unsafe { macos::apply(ns_window) };
                    }
                    let _ = target.set_ignore_cursor_events(true);
                    let _ = target.set_visible_on_all_workspaces(true);
                    if !hidden || target.label() == "main" {
                        let _ = target.show();
                    }
                }
            });
        }
        #[cfg(not(any(windows, target_os = "macos")))]
        let _ = items;
    }

    /// Hides or shows the windows other than the main one to match the pause. With `only_hide`
    /// nothing is shown (a rebuild has just shown what it placed).
    fn apply_hidden(&self, only_hide: bool) {
        let hidden = self.hide_secondary.load(Ordering::SeqCst);
        if only_hide && !hidden {
            return;
        }
        let others: Vec<WebviewWindow> = locked(&self.walls)
            .iter()
            .filter(|w| w.label != "main")
            .map(|w| w.window.clone())
            .collect();
        for window in others {
            let _ = if hidden { window.hide() } else { window.show() };
        }
    }

    /// Windows only: after Explorer restarts the parent is gone; attach the windows again. The
    /// check is handle reads for each window, and the attach runs once on the main thread. Paused
    /// windows other than `main` are attached but kept hidden.
    fn keep_attached(&self) {
        #[cfg(windows)]
        {
            let hidden = self.hide_secondary.load(Ordering::SeqCst);
            let lost: Vec<(isize, Rect, bool)> = locked(&self.walls)
                .iter()
                .filter(|w| !win32::is_attached(w.hwnd))
                .map(|w| (w.hwnd, w.rect, w.label == "main" || !hidden))
                .collect();
            if !lost.is_empty() {
                let _ = self.handle.run_on_main_thread(move || {
                    let _ = win32::attach_all(&lost);
                });
            }
        }
    }

    /// Whether the idle watcher has anything to do: the screensaver is on or a saver shows.
    fn wants_watcher(&self) -> bool {
        self.app.saver_prefs().on || locked(&self.saver_open).is_some()
    }

    /// What the showing saver is, once its window is built.
    fn saver_open_info(&self) -> Option<OpenInfo> {
        locked(&self.saver_open)
            .filter(|state| state.built)
            .map(|state| OpenInfo {
                elapsed_ms: u64::try_from(state.at.elapsed().as_millis()).unwrap_or(u64::MAX),
                preview: state.preview,
            })
    }

    /// Starts the idle watcher when none runs (or the last one has ended itself).
    fn ensure_watcher(self: &Arc<Self>) {
        if !background_supported() {
            return;
        }
        let mut slot = locked(&self.watcher);
        if slot.as_ref().is_some_and(|w| !w.finished()) {
            return;
        }
        *slot = Some(IdleWatcher::start(Arc::clone(self)));
    }

    /// Puts the watcher right for the saved choice: running while the screensaver is on, stopped
    /// when it is off and no saver shows (a showing one ends the thread when it closes).
    pub fn sync_saver(self: &Arc<Self>) {
        if self.app.saver_prefs().on {
            self.ensure_watcher();
        } else if locked(&self.saver_open).is_none() {
            *locked(&self.watcher) = None;
        }
    }

    /// One tick of the idle watcher: one idle reading, and only when it is about to open, one
    /// reading of the full-screen and locked state.
    fn watch_tick(self: &Arc<Self>, stop: &Mutex<bool>) {
        let open = self.saver_open_info();
        if open.is_none() && locked(&self.saver_open).is_some() {
            // Being built: nothing to decide yet.
            return;
        }
        let prefs = self.app.saver_prefs();
        if open.is_none() && !prefs.on {
            return;
        }
        let Some(idle) = idle_ms() else {
            return;
        };
        let after = prefs.after_ms();
        let blocked = open.is_none() && idle >= after && saver_blocked();
        // The readings may have outlasted a stop: act on nothing then.
        if *locked(stop) {
            return;
        }
        match saver::decide(idle, after, blocked, open) {
            Action::Open if !self.is_switching() => {
                self.open_saver(false);
            }
            Action::Close => self.close_saver(),
            _ => {}
        }
    }

    /// The primary screen's rectangle in physical pixels.
    fn primary_rect(&self) -> Rect {
        self.read_screens()
            .first()
            .map_or_else(fallback_rect, |screen| screen.rect)
    }

    /// Builds the screensaver window over the primary screen and shows it. Runs off the event
    /// loop's thread.
    fn build_saver(&self) -> tauri::Result<()> {
        let query = match self.app.saver_prefs().look {
            Choice::Look(id) => format!("?view=saver&look={}", id.as_str()),
            _ => "?view=saver".to_string(),
        };
        let url = self
            .url(&query)
            .ok_or(tauri::Error::InvalidWebviewUrl("invalid address"))?;
        let rect = self.primary_rect();
        let window = WebviewWindowBuilder::new(&self.handle, "saver", WebviewUrl::External(url))
            .title("Project Illusion")
            .on_navigation(Self::guard_navigation(self.port))
            .on_download(Self::download_hook(self.port))
            .decorations(false)
            .shadow(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .focused(true)
            .visible(false)
            .build()?;
        // Closing it (Alt+F4) only ends the saver: never an exit request.
        let target = window.clone();
        window.on_window_event(move |event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = target.destroy();
            }
        });
        let _ = window.set_position(tauri::PhysicalPosition::new(rect.left, rect.top));
        let _ = window.set_size(tauri::PhysicalSize::new(
            u32::try_from(rect.width()).unwrap_or(0),
            u32::try_from(rect.height()).unwrap_or(0),
        ));
        #[cfg(target_os = "macos")]
        {
            let target = window.clone();
            let _ = self.handle.run_on_main_thread(move || {
                if let Ok(ns_window) = target.ns_window() {
                    // SAFETY: the pointer is this window's `NSWindow`, used on the main thread.
                    unsafe { macos::apply_saver(ns_window) };
                }
                let _ = target.show();
                let _ = target.set_focus();
            });
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = window.show();
            let _ = window.set_focus();
        }
        Ok(())
    }

    /// Opens the screensaver (a preview opens at once). It never holds the display awake, so the
    /// system's own sleep and lock still apply. Runs off the event loop's thread. Returns whether
    /// a saver shows afterwards.
    fn open_saver(self: &Arc<Self>, preview: bool) -> bool {
        {
            let mut state = locked(&self.saver_open);
            if state.is_some() {
                return true;
            }
            *state = Some(SaverState {
                at: Instant::now(),
                preview,
                built: false,
            });
        }
        self.ensure_watcher();
        if self.build_saver().is_err() {
            *locked(&self.saver_open) = None;
            return false;
        }
        if let Some(state) = locked(&self.saver_open).as_mut() {
            state.at = Instant::now();
            state.built = true;
        }
        self.app.set_saver_open(true);
        true
    }

    /// Destroys the screensaver window (no close request, so the app does not quit) and waits for
    /// it to go. Safe when none shows.
    fn close_saver(&self) {
        *locked(&self.saver_open) = None;
        if let Some(window) = self.handle.get_webview_window("saver") {
            let _ = window.destroy();
        }
        self.wait_until_gone(std::iter::once("saver"));
        self.app.set_saver_open(false);
    }

    /// The Preview button: opens the saver now, on its own thread.
    fn start_preview(self: &Arc<Self>) -> bool {
        if !background_supported() || self.is_switching() {
            return false;
        }
        let this = Arc::clone(self);
        std::thread::spawn(move || {
            this.open_saver(true);
        });
        true
    }

    /// Shows the settings window (and hides the overlay), building it the first time.
    pub fn show_settings(&self) {
        let _ = self.panels.send(panels::Msg::OpenSettings);
    }

    /// Shows the window mode's main window.
    fn show_main(&self) {
        if let Some(window) = self.handle.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    }

    /// A second launch: the window mode shows and focuses the window, the background mode shows
    /// settings.
    pub fn second_launch(self: &Arc<Self>) {
        if self.app.snapshot().mode == Mode::Background {
            self.show_settings();
        } else {
            self.show_main();
        }
    }

    fn switch(self: &Arc<Self>, mode: Mode) -> bool {
        if !background_supported() || self.switching.swap(true, Ordering::SeqCst) {
            return false;
        }
        let this = Arc::clone(self);
        // Off the event loop's thread: the old window is destroyed and a new one built.
        std::thread::spawn(move || {
            if let Some(dir) = &this.data_dir {
                let _ = appmode::update_prefs(dir, |p| p.mode = mode);
            }
            *locked(&this.poller) = None;
            this.close_saver();
            {
                // No rebuild runs while the old windows go and the mode changes.
                let _one = locked(&this.reconciling);
                this.destroy_main_windows();
                this.app.set_mode(mode);
            }
            let _ = this.build_main(mode);
            this.refresh_tray();
            // The overlay stays open; give it the front again.
            let _ = this.panels.send(panels::Msg::ModeSwitched);
            this.switching.store(false, Ordering::SeqCst);
        });
        true
    }

    fn refresh_tray(&self) {
        let snap = self.app.snapshot();
        if let Some(items) = &*locked(&self.tray) {
            let _ = items.show.set_enabled(snap.mode == Mode::Window);
            let _ = items.pause.set_text(if snap.paused {
                "Resume animation"
            } else {
                "Pause animation"
            });
            if let Some(mode) = &items.mode {
                let _ = mode.set_text(if snap.mode == Mode::Background {
                    "Switch to window mode"
                } else {
                    "Switch to background mode"
                });
            }
        }
    }

    fn on_menu(self: &Arc<Self>, id: &str) {
        match id {
            "settings" => self.show_settings(),
            "show" => self.show_main(),
            "pause" => {
                self.app.toggle_paused();
                self.refresh_tray();
            }
            "next-object" => self.app.command(Command::NextObject),
            "next-background" => self.app.command(Command::NextBackground),
            "update" => {
                // The same single-flight check the footer pill starts; no other request.
                let update = Arc::clone(&self.update);
                self.runtime.spawn(async move {
                    update.check().await;
                });
                self.show_settings();
            }
            "mode" => {
                let to = if self.app.snapshot().mode == Mode::Background {
                    Mode::Window
                } else {
                    Mode::Background
                };
                self.app.switch(to);
            }
            "quit" => self.handle.exit(0),
            _ => {}
        }
    }

    /// The tray icon and its menu. A left click opens settings; a right click shows the menu.
    pub fn build_tray(self: &Arc<Self>) -> tauri::Result<()> {
        let h = &self.handle;
        let show = MenuItem::with_id(h, "show", "Show Project Illusion", true, None::<&str>)?;
        let settings = MenuItem::with_id(h, "settings", "Open settings", true, None::<&str>)?;
        let pause = MenuItem::with_id(h, "pause", "Pause animation", true, None::<&str>)?;
        let next_object = MenuItem::with_id(h, "next-object", "Next object", true, None::<&str>)?;
        let next_bg =
            MenuItem::with_id(h, "next-background", "Next background", true, None::<&str>)?;
        let update = MenuItem::with_id(h, "update", "Check for updates", true, None::<&str>)?;
        let mode = if background_supported() {
            let text = if self.app.snapshot().mode == Mode::Background {
                "Switch to window mode"
            } else {
                "Switch to background mode"
            };
            Some(MenuItem::with_id(h, "mode", text, true, None::<&str>)?)
        } else {
            None
        };
        let quit = MenuItem::with_id(h, "quit", "Quit Project Illusion", true, None::<&str>)?;
        let sep = PredefinedMenuItem::separator(h)?;
        let mut items: Vec<&dyn tauri::menu::IsMenuItem<Wry>> = vec![
            &show,
            &settings,
            &pause,
            &next_object,
            &next_bg,
            &sep,
            &update,
            &sep,
        ];
        if let Some(mode) = &mode {
            items.push(mode);
            items.push(&sep);
        }
        items.push(&quit);
        let menu = Menu::with_items(h, &items)?;
        *locked(&self.tray) = Some(TrayItems { show, pause, mode });
        self.refresh_tray();

        let on_menu = Arc::clone(self);
        let on_click = Arc::clone(self);
        let mut tray = TrayIconBuilder::with_id("illusion")
            .tooltip("Project Illusion")
            .menu(&menu)
            .show_menu_on_left_click(false)
            .on_menu_event(move |_app, event| on_menu.on_menu(event.id.as_ref()))
            .on_tray_icon_event(move |_tray, event| {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = event
                {
                    on_click.show_settings();
                }
            });
        if let Some(icon) = h.default_window_icon() {
            tray = tray.icon(icon.clone());
        }
        tray.build(h)?;
        Ok(())
    }

    /// Stops the polling and the idle watcher. Called when the app exits.
    pub fn dispose(&self) {
        *locked(&self.poller) = None;
        *locked(&self.watcher) = None;
        if let Some(window) = self.handle.get_webview_window("saver") {
            let _ = window.destroy();
        }
        locked(&self.walls).clear();
    }
}

impl Desktop {
    /// The system's start-at-sign-in entry. Only the Windows run value and the macOS launch
    /// agent exist; elsewhere there is nothing to read.
    #[cfg(any(windows, target_os = "macos"))]
    fn autostart_enabled(&self) -> Option<bool> {
        self.handle
            .try_state::<tauri_plugin_autostart::AutoLaunchManager>()?
            .is_enabled()
            .ok()
    }

    #[cfg(not(any(windows, target_os = "macos")))]
    #[allow(clippy::unused_self)]
    fn autostart_enabled(&self) -> Option<bool> {
        None
    }

    #[cfg(any(windows, target_os = "macos"))]
    fn set_autostart(&self, on: bool) -> bool {
        let Some(manager) = self
            .handle
            .try_state::<tauri_plugin_autostart::AutoLaunchManager>()
        else {
            return false;
        };
        if on {
            manager.enable().is_ok()
        } else {
            manager.disable().is_ok()
        }
    }

    #[cfg(not(any(windows, target_os = "macos")))]
    #[allow(clippy::unused_self)]
    fn set_autostart(&self, _on: bool) -> bool {
        false
    }

    /// Turns the start at sign-in off, removes `app.json` and the `update` folder (fixed names in
    /// the app's own data folder), clears the webview's data and quits. The work runs off the
    /// caller's thread, after the answer has had time to go out. False when it refused.
    fn delete_all(self: &Arc<Self>) -> bool {
        let Some(dir) = self.data_dir.clone() else {
            return false;
        };
        let identifier = self.handle.config().identifier.clone();
        // Refused before anything is touched when the folder is not the app's own.
        if dir.file_name().and_then(|n| n.to_str()) != Some(identifier.as_str())
            || !dir.is_absolute()
        {
            return false;
        }
        let this = Arc::clone(self);
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(300));
            *locked(&this.watcher) = None;
            this.close_saver();
            let _ = this.set_autostart(false);
            // The page already removed its own keys; this also flushes the webview's store.
            let target = this
                .handle
                .get_webview_window("main")
                .or_else(|| this.handle.get_webview_window("settings"))
                .or_else(|| this.handle.get_webview_window("overlay"));
            if let Some(window) = target {
                let _ = window.clear_all_browsing_data();
            }
            let _ = appmode::delete_data(&dir, &identifier);
            this.handle.exit(0);
        });
        true
    }
}

impl AppActions for Arc<Desktop> {
    fn switch_mode(&self, mode: Mode) -> bool {
        self.switch(mode)
    }

    fn open_settings(&self) {
        self.show_settings();
    }

    fn shortcut(&self, request: shortcut::Request) -> bool {
        panels::request(&self.panels, request)
    }

    fn close_overlay(&self) -> bool {
        let shown = self.overlay_shown.swap(false, Ordering::SeqCst);
        shown && self.panels.send(panels::Msg::CloseOverlay).is_ok()
    }

    fn drag_overlay(&self) -> bool {
        self.overlay_shown.load(Ordering::SeqCst)
            && self
                .handle
                .get_webview_window("overlay")
                .is_some_and(|window| window.start_dragging().is_ok())
    }

    fn show_number(&self, index: u8, rect: Rect) {
        let _ = self.panels.send(panels::Msg::Number(index, rect));
    }

    fn wallpaper_awake(&self, on: bool) {
        self.wake.sync_wallpaper(on);
    }

    fn autostart_enabled(&self) -> Option<bool> {
        Desktop::autostart_enabled(self)
    }

    fn set_autostart(&self, on: bool) -> bool {
        Desktop::set_autostart(self, on)
    }

    fn delete_data(&self) -> bool {
        self.delete_all()
    }

    fn screens_changed(&self) {
        self.schedule_reconcile();
    }

    fn set_secondary_hidden(&self, hidden: bool) {
        self.hide_secondary.store(hidden, Ordering::SeqCst);
        self.apply_hidden(false);
    }

    fn saver_changed(&self) {
        self.sync_saver();
    }

    fn saver_preview(&self) -> bool {
        self.start_preview()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_wallpaper_labels_are_the_wallpapers() {
        for label in ["main", "screen-1", "screen-7"] {
            assert!(is_wall_label(label), "{label}");
        }
        for label in [
            "screen-number",
            "screen-",
            "settings",
            "overlay",
            "saver",
            "mains",
        ] {
            assert!(!is_wall_label(label), "{label}");
        }
    }
}
