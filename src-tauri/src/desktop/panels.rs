//! The settings window, the settings overlay, the screen number label and the global shortcut,
//! all run by one thread that takes one message at a time. That is what keeps them in order with
//! no lock: two quick presses cannot build two windows, a press queued before a recording started
//! finds the shortcut already let go, and only one of the settings window and the overlay shows.
//! The thread waits for the event loop (to build windows and to register the shortcut); the event
//! loop's thread only ever sends it a message and never waits for it.
//!
//! The overlay is the settings page without a title bar, on top, in the middle of the monitor
//! that has the mouse. Like the settings window it is hidden, not destroyed, so the next open is
//! instant. The number label is a small window that takes no focus and no clicks, and goes after
//! two seconds. Nothing about the shortcut is logged.

use super::layout::{self, Rect};
use super::{raw_monitor, Desktop};
use crate::shortcut::{Combo, Keeper, Request, Saved, System};
use std::sync::atomic::Ordering;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::webview::PageLoadEvent;
use tauri::{Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

const SETTINGS: &str = "settings";
const OVERLAY: &str = "overlay";
const NUMBER: &str = "screen-number";
/// The number label's side, in logical pixels, and how long it shows.
const NUMBER_SIDE: f64 = 190.0;
const NUMBER_MS: u64 = 2000;
/// The longest a page request waits for this thread.
const ANSWER_WAIT: Duration = Duration::from_secs(5);
/// Windows are placed in points on macOS and in physical pixels elsewhere.
const POINTS: bool = cfg!(target_os = "macos");

pub enum Msg {
    /// The shortcut was pressed.
    Pressed,
    /// The tray, a second launch or the page asks for the settings window.
    OpenSettings,
    CloseOverlay,
    /// The settings window was closed (hidden).
    SettingsHidden,
    ModeSwitched,
    Shortcut(Request, mpsc::SyncSender<bool>),
    /// Screen `n` (from 0) at this rectangle shows its number.
    Number(u8, Rect),
}

/// Sends one shortcut request and waits for what the system said. Never call it from the event
/// loop's thread.
pub fn request(panels: &Sender<Msg>, request: Request) -> bool {
    let (answer, wait) = mpsc::sync_channel(1);
    panels.send(Msg::Shortcut(request, answer)).is_ok()
        && wait.recv_timeout(ANSWER_WAIT).unwrap_or(false)
}

/// The system's side of the shortcut.
struct Registrar(Arc<Desktop>);

impl System for Registrar {
    fn register(&mut self, combo: Combo) -> bool {
        // The handler runs on the event loop's thread (or the plugin's): it only sends.
        let panels = self.0.panels.clone();
        self.0
            .handle
            .global_shortcut()
            .on_shortcut(
                combo.accelerator().as_str(),
                move |_app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        let _ = panels.send(Msg::Pressed);
                    }
                },
            )
            .is_ok()
    }

    fn unregister(&mut self, combo: Combo) {
        let _ = self
            .0
            .handle
            .global_shortcut()
            .unregister(combo.accelerator().as_str());
    }

    fn save(&mut self, saved: Saved) -> bool {
        self.0.app.save_shortcut(saved)
    }
}

struct Panels {
    desktop: Arc<Desktop>,
    system: Registrar,
    keeper: Keeper,
    /// The clock the two deadlines are counted on.
    started: Instant,
    number_until: Option<u64>,
}

/// Starts the thread, which registers the saved shortcut first.
pub fn start(desktop: Arc<Desktop>, inbox: Receiver<Msg>) {
    std::thread::spawn(move || {
        let keeper = Keeper::new(desktop.app.prefs().shortcut);
        let mut panels = Panels {
            system: Registrar(Arc::clone(&desktop)),
            desktop,
            keeper,
            started: Instant::now(),
            number_until: None,
        };
        panels.keeper.restore(&mut panels.system);
        panels.run(&inbox);
    });
}

impl Panels {
    fn now(&self) -> u64 {
        u64::try_from(self.started.elapsed().as_millis()).unwrap_or(u64::MAX)
    }

    fn run(&mut self, inbox: &Receiver<Msg>) {
        loop {
            self.desktop.app.set_shortcut_active(self.keeper.active());
            let next = [self.keeper.deadline(), self.number_until]
                .into_iter()
                .flatten()
                .min();
            let message = match next {
                Some(at) => {
                    inbox.recv_timeout(Duration::from_millis(at.saturating_sub(self.now())))
                }
                None => inbox.recv().map_err(RecvTimeoutError::from),
            };
            match message {
                Ok(message) => self.handle(message),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return,
            }
            let now = self.now();
            self.keeper.tick(&mut self.system, now);
            if self.number_until.is_some_and(|at| now >= at) {
                self.remove_number();
            }
        }
    }

    fn handle(&mut self, message: Msg) {
        match message {
            Msg::Pressed => {
                if self.keeper.pressed() {
                    self.toggle_overlay();
                }
            }
            Msg::OpenSettings => self.open_settings(),
            Msg::CloseOverlay => self.hide(OVERLAY),
            Msg::SettingsHidden => self.keeper.restore(&mut self.system),
            Msg::ModeSwitched => {
                if let Some(window) = self.showing(OVERLAY) {
                    front(&window);
                }
            }
            Msg::Shortcut(request, answer) => {
                let now = self.now();
                let done = self.keeper.apply(&mut self.system, request, now);
                // Published before the answer, so the page's next read is current.
                self.desktop.app.set_shortcut_active(self.keeper.active());
                let _ = answer.send(done);
            }
            Msg::Number(index, rect) => self.show_number(index, rect),
        }
    }

    /// The window, when it exists and is showing.
    fn showing(&self, label: &str) -> Option<WebviewWindow> {
        self.desktop
            .handle
            .get_webview_window(label)
            .filter(|window| {
                window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false)
            })
    }

    /// Hides the settings window or the overlay when it shows; a recording in it ends.
    fn hide(&mut self, label: &str) {
        if label == OVERLAY {
            self.desktop.overlay_shown.store(false, Ordering::SeqCst);
        }
        if let Some(window) = self.desktop.handle.get_webview_window(label) {
            if window.is_visible().unwrap_or(true) {
                let _ = window.hide();
                self.keeper.restore(&mut self.system);
            }
        }
    }

    fn toggle_overlay(&mut self) {
        if self.showing(OVERLAY).is_some() {
            self.hide(OVERLAY);
        } else {
            self.open_overlay();
        }
    }

    fn open_overlay(&mut self) {
        self.hide(SETTINGS);
        let existing = self.desktop.handle.get_webview_window(OVERLAY);
        let Some(window) = existing.or_else(|| self.build_overlay()) else {
            return;
        };
        self.place_overlay(&window);
        front(&window);
        self.desktop.overlay_shown.store(true, Ordering::SeqCst);
    }

    fn build_overlay(&self) -> Option<WebviewWindow> {
        let desktop = &self.desktop;
        let url = desktop.url("?view=settings&overlay=1")?;
        let builder =
            WebviewWindowBuilder::new(&desktop.handle, OVERLAY, WebviewUrl::External(url))
                .title("Project Illusion settings")
                .inner_size(980.0, 700.0)
                .decorations(false)
                // macOS shapes the shadow to the page's rounded corners; Windows would draw a
                // square frame around them.
                .shadow(cfg!(target_os = "macos"))
                .always_on_top(true)
                .skip_taskbar(true)
                .resizable(false)
                .visible(false)
                .theme(Some(tauri::Theme::Dark))
                .transparent(cfg!(any(windows, target_os = "macos")))
                .on_navigation(Desktop::guard_navigation(desktop.port))
                .on_download(Desktop::download_hook(desktop.port));
        // Over the Space in use (also a full-screen one), and the first click counts.
        #[cfg(target_os = "macos")]
        let builder = builder
            .visible_on_all_workspaces(true)
            .accept_first_mouse(true);
        let window = builder.build().ok()?;
        // Alt+F4 or Cmd+W only hides it.
        let panels = desktop.panels.clone();
        window.on_window_event(move |event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = panels.send(Msg::CloseOverlay);
            }
        });
        Some(window)
    }

    /// The middle of the monitor that has the mouse (the primary one when that cannot be told).
    fn place_overlay(&self, window: &WebviewWindow) {
        let handle = &self.desktop.handle;
        let primary = handle.primary_monitor().ok().flatten();
        let at_cursor = handle.cursor_position().ok().and_then(|at| {
            // macOS reports the cursor in the primary monitor's pixels and looks a point up in
            // points.
            let by = match (&primary, POINTS) {
                (Some(monitor), true) => monitor.scale_factor(),
                _ => 1.0,
            };
            handle.monitor_from_point(at.x / by, at.y / by).ok()?
        });
        let Some(monitor) = at_cursor.or(primary) else {
            let _ = window.center();
            return;
        };
        let work = monitor.work_area();
        let (left, top) = (work.position.x, work.position.y);
        let wide = i32::try_from(work.size.width).unwrap_or(i32::MAX);
        let high = i32::try_from(work.size.height).unwrap_or(i32::MAX);
        let area = Rect::new(
            left,
            top,
            left.saturating_add(wide),
            top.saturating_add(high),
        );
        place(
            window,
            layout::overlay_rect(area, monitor.scale_factor(), POINTS),
        );
    }

    /// Shows the settings window, building it the first time; the overlay goes.
    fn open_settings(&mut self) {
        self.hide(OVERLAY);
        let desktop = &self.desktop;
        if let Some(window) = desktop.handle.get_webview_window(SETTINGS) {
            front(&window);
            return;
        }
        let Some(url) = desktop.url("?view=settings") else {
            return;
        };
        let built = WebviewWindowBuilder::new(&desktop.handle, SETTINGS, WebviewUrl::External(url))
            .title("Project Illusion settings")
            .inner_size(980.0, 680.0)
            .min_inner_size(760.0, 520.0)
            .theme(Some(tauri::Theme::Dark))
            // Clear, so the page can show the desktop through it (background mode, see
            // "See-through"). The page paints it opaque at 0. No blur or acrylic.
            .transparent(cfg!(any(windows, target_os = "macos")))
            .on_navigation(Desktop::guard_navigation(desktop.port))
            .on_download(Desktop::download_hook(desktop.port))
            .build();
        if let Ok(window) = built {
            // Closing only hides it: the tray opens it again.
            let target = window.clone();
            let panels = desktop.panels.clone();
            window.on_window_event(move |event| {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = target.hide();
                    let _ = panels.send(Msg::SettingsHidden);
                }
            });
            let _ = window.set_focus();
        }
    }

    fn remove_number(&mut self) {
        self.number_until = None;
        if let Some(window) = self.desktop.handle.get_webview_window(NUMBER) {
            let _ = window.destroy();
        }
        self.desktop.wait_until_gone(std::iter::once(NUMBER));
    }

    /// One label at a time, in the middle of that screen, shown once its page has loaded.
    fn show_number(&mut self, index: u8, rect: Rect) {
        self.remove_number();
        let desktop = &self.desktop;
        let number = u16::from(index) + 1;
        let Some(url) = desktop.url(&format!("?view=number&n={number}")) else {
            return;
        };
        let scale = desktop
            .handle
            .available_monitors()
            .ok()
            .and_then(|all| {
                all.iter()
                    .find(|m| raw_monitor(m).rect == rect)
                    .map(tauri::Monitor::scale_factor)
            })
            .unwrap_or(1.0);
        let at = layout::square_rect(rect, NUMBER_SIDE, scale, POINTS);
        let builder = WebviewWindowBuilder::new(&desktop.handle, NUMBER, WebviewUrl::External(url))
            .title("Project Illusion")
            .inner_size(NUMBER_SIDE, NUMBER_SIDE)
            .decorations(false)
            .shadow(false)
            .transparent(cfg!(any(windows, target_os = "macos")))
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .focusable(false)
            .focused(false)
            .visible(false)
            .on_navigation(Desktop::guard_navigation(desktop.port))
            .on_download(Desktop::download_hook(desktop.port))
            .on_page_load(|window, load| {
                if load.event() == PageLoadEvent::Finished {
                    show_label(&window);
                }
            });
        #[cfg(target_os = "macos")]
        let builder = builder.visible_on_all_workspaces(true);
        let Ok(window) = builder.build() else {
            return;
        };
        place(&window, at);
        self.number_until = Some(self.now().saturating_add(NUMBER_MS));
    }
}

/// Puts a window at a rectangle in placement units.
fn place(window: &WebviewWindow, at: Rect) {
    let (wide, high) = (
        u32::try_from(at.width()).unwrap_or(0),
        u32::try_from(at.height()).unwrap_or(0),
    );
    if POINTS {
        let _ = window.set_size(tauri::LogicalSize::new(wide, high));
        let _ = window.set_position(tauri::LogicalPosition::new(at.left, at.top));
    } else {
        // Moved first: arriving on a monitor with another scale resizes the window, so the size
        // is set there, and the place once more after it.
        let position = tauri::PhysicalPosition::new(at.left, at.top);
        let _ = window.set_position(position);
        let _ = window.set_size(tauri::PhysicalSize::new(wide, high));
        let _ = window.set_position(position);
    }
}

fn front(window: &WebviewWindow) {
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

/// Shows the loaded label: clicks pass through it and the focus stays where it was.
fn show_label(window: &WebviewWindow) {
    let _ = window.set_ignore_cursor_events(true);
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        let raw = hwnd.0 as isize;
        // Queued after the change above, on the window's own thread.
        let _ = window.run_on_main_thread(move || super::win32::show_without_focus(raw));
    }
    #[cfg(not(windows))]
    let _ = window.show();
}
