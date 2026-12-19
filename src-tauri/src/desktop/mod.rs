//! The desktop app's windows and tray: the main window in either app mode, the settings window,
//! the tray (menu bar) icon, the Ctrl+Alt+I shortcut and, in background mode only, the one
//! polling thread that reads the full-screen, locked and covered states. Everything here runs in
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
#[cfg(windows)]
mod win32;

use crate::appmode::{self, AppActions, AppService, Command, Detected, Mode};
use crate::update::UpdateService;
use crate::wake::{Platform, WakeHold};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::Duration;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Wry};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

const SETTINGS_SHORTCUT: &str = "ctrl+alt+i";
/// How often the wallpaper reads the desktop state.
const POLL_EVERY: Duration = Duration::from_secs(2);
/// The longest a mode switch waits for the old window to go before it builds the new one.
const DESTROY_WAIT: Duration = Duration::from_secs(2);

/// Whether background mode can run on this system.
pub const fn background_supported() -> bool {
    cfg!(any(windows, target_os = "macos"))
}

/// The one thread that reads the desktop state. Dropping it stops it (it is not waited for).
struct Poller {
    stop: Arc<(Mutex<bool>, Condvar)>,
}

impl Poller {
    fn start(desktop: Arc<Desktop>, window: isize) -> Self {
        let stop = Arc::new((Mutex::new(false), Condvar::new()));
        let signal = Arc::clone(&stop);
        std::thread::spawn(move || {
            let (flag, wake) = &*signal;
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
                desktop.keep_attached(window);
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

struct TrayItems {
    /// "Show Illusion": the window mode's main window (it may be hidden by the hidden start).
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
    tray: Mutex<Option<TrayItems>>,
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
            tray: Mutex::new(None),
        });
        desktop.app.set_actions(Arc::new(Arc::clone(&desktop)));
        desktop
    }

    /// Whether a mode switch is destroying and building windows right now.
    pub fn is_switching(&self) -> bool {
        self.switching.load(Ordering::SeqCst)
    }

    fn url(&self, query: &str) -> Option<Url> {
        format!("http://127.0.0.1:{}/{query}", self.port)
            .parse()
            .ok()
    }

    /// The page never leaves its own origin (the query is allowed).
    fn guard_navigation(port: u16) -> impl Fn(&Url) -> bool + Send + 'static {
        move |u| u.scheme() == "http" && u.host_str() == Some("127.0.0.1") && u.port() == Some(port)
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

    /// The main window for `mode`. On Windows and macOS the background window is hidden until it
    /// is behind the icons. `visible` is false only for the hidden start (window mode started by
    /// the system at sign-in): the window exists but stays hidden until the tray or a second
    /// launch shows it.
    pub fn build_main(self: &Arc<Self>, mode: Mode, visible: bool) -> tauri::Result<()> {
        let url = self
            .url(if mode == Mode::Background {
                "?mode=background"
            } else {
                ""
            })
            .ok_or(tauri::Error::InvalidWebviewUrl("invalid address"))?;
        let builder = WebviewWindowBuilder::new(&self.handle, "main", WebviewUrl::External(url))
            .title("Project Illusion")
            .on_navigation(Self::guard_navigation(self.port))
            .on_download(Self::download_hook(self.port));
        if mode == Mode::Background {
            let window = builder
                .decorations(false)
                .skip_taskbar(true)
                .resizable(false)
                .focusable(false)
                .visible(false)
                .build()?;
            self.wake.sync(false);
            self.place_wallpaper(&window);
        } else {
            let window = builder
                .inner_size(1280.0, 800.0)
                .resizable(true)
                .visible(visible)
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
        }
        Ok(())
    }

    /// Puts the window behind the desktop icons and starts the polling.
    fn place_wallpaper(self: &Arc<Self>, window: &WebviewWindow) {
        #[cfg(windows)]
        {
            let Ok(hwnd) = window.hwnd() else { return };
            let raw = hwnd.0 as isize;
            let _ = self.handle.run_on_main_thread(move || {
                let _ = win32::attach(raw);
            });
            *locked(&self.poller) = Some(Poller::start(Arc::clone(self), raw));
        }
        #[cfg(target_os = "macos")]
        {
            let _ = self
                .handle
                .set_activation_policy(tauri::ActivationPolicy::Accessory);
            let target = window.clone();
            let _ = self.handle.run_on_main_thread(move || {
                if let Ok(Some(monitor)) = target.primary_monitor() {
                    let _ = target.set_position(*monitor.position());
                    let _ = target.set_size(*monitor.size());
                }
                if let Ok(ns_window) = target.ns_window() {
                    // SAFETY: the pointer is this window's `NSWindow`, used on the main thread.
                    unsafe { macos::apply(ns_window) };
                }
                let _ = target.set_ignore_cursor_events(true);
                let _ = target.set_visible_on_all_workspaces(true);
                let _ = target.show();
            });
            *locked(&self.poller) = Some(Poller::start(Arc::clone(self), 0));
        }
        #[cfg(not(any(windows, target_os = "macos")))]
        let _ = window;
    }

    /// Windows only: after Explorer restarts the parent is gone; attach again. The check is two
    /// handle reads, and the attach runs on the main thread.
    fn keep_attached(&self, window: isize) {
        #[cfg(windows)]
        if !win32::is_attached(window) {
            let _ = self.handle.run_on_main_thread(move || {
                let _ = win32::attach(window);
            });
        }
        #[cfg(not(windows))]
        let _ = window;
    }

    /// Shows the settings window, building it the first time.
    pub fn show_settings(self: &Arc<Self>) {
        if let Some(window) = self.handle.get_webview_window("settings") {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
            return;
        }
        let this = Arc::clone(self);
        // Built off the event loop's thread: creating a window there can deadlock on Windows.
        std::thread::spawn(move || {
            let Some(url) = this.url("?view=settings") else {
                return;
            };
            let built =
                WebviewWindowBuilder::new(&this.handle, "settings", WebviewUrl::External(url))
                    .title("Illusion settings")
                    .inner_size(980.0, 680.0)
                    .min_inner_size(760.0, 520.0)
                    .theme(Some(tauri::Theme::Dark))
                    .on_navigation(Self::guard_navigation(this.port))
                    .on_download(Self::download_hook(this.port))
                    .build();
            if let Ok(window) = built {
                // Closing only hides it: the tray opens it again.
                let target = window.clone();
                window.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = target.hide();
                    }
                });
                let _ = window.set_focus();
            }
        });
    }

    /// Shows the window mode's main window (also when the hidden start left it hidden).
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
            if let Some(old) = this.handle.get_webview_window("main") {
                // `destroy` does not send CloseRequested, so it does not quit the app.
                let _ = old.destroy();
                let waited = std::time::Instant::now();
                while this.handle.get_webview_window("main").is_some()
                    && waited.elapsed() < DESTROY_WAIT
                {
                    std::thread::sleep(Duration::from_millis(20));
                }
            }
            this.app.set_mode(mode);
            let _ = this.build_main(mode, true);
            this.refresh_tray();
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
        let show = MenuItem::with_id(h, "show", "Show Illusion", true, None::<&str>)?;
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
        let quit = MenuItem::with_id(h, "quit", "Quit Illusion", true, None::<&str>)?;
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
            .tooltip("Illusion")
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

    /// Ctrl+Alt+I opens settings. When the system refuses the shortcut, carry on without it.
    pub fn register_shortcut(self: &Arc<Self>) {
        let this = Arc::clone(self);
        let _ = self.handle.global_shortcut().on_shortcut(
            SETTINGS_SHORTCUT,
            move |_app, _shortcut, event| {
                if event.state == ShortcutState::Pressed {
                    this.show_settings();
                }
            },
        );
    }

    /// Stops the polling. Called when the app exits.
    pub fn dispose(&self) {
        *locked(&self.poller) = None;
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
            let _ = this.set_autostart(false);
            // The page already removed its own keys; this also flushes the webview's store.
            let target = this
                .handle
                .get_webview_window("main")
                .or_else(|| this.handle.get_webview_window("settings"));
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

    fn autostart_enabled(&self) -> Option<bool> {
        Desktop::autostart_enabled(self)
    }

    fn set_autostart(&self, on: bool) -> bool {
        Desktop::set_autostart(self, on)
    }

    fn delete_data(&self) -> bool {
        self.delete_all()
    }
}
