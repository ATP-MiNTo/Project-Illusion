//! Windows: puts the app's window behind the desktop icons, and reads the three things the
//! wallpaper polls (a full-screen app, a locked session, a window covering the desktop). All
//! in-process Win32 calls: no shell, no PowerShell, no child process, nothing logged, and no
//! window title is ever read.
//!
//! The attach follows the technique Lively Wallpaper and weebp use: ask `Progman` to make the
//! desktop's `WorkerW` layers with the undocumented message `0x052C`, then make the window a
//! child of the right one. Before Windows 11 24H2 that is the `WorkerW` that follows the
//! top-level window holding `SHELLDLL_DefView`. From 24H2 `SHELLDLL_DefView` and a `WorkerW` are
//! children of `Progman`, so the window becomes a child of `Progman` placed just below
//! `SHELLDLL_DefView` (the icons) and above that `WorkerW` (the wallpaper). Which layout is in
//! use is decided from the windows that exist, not from a build number.

use super::layout::{self, Attach, DesktopWindows, Rect, Uncovered};
use crate::appmode::Detected;
use std::ffi::c_void;
use std::sync::atomic::{AtomicIsize, Ordering};
use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::{HANDLE, HWND, LPARAM, RECT, WPARAM};
use windows::Win32::Graphics::Dwm::{
    DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS,
};
use windows::Win32::System::StationsAndDesktops::{
    CloseDesktop, GetUserObjectInformationW, OpenInputDesktop, DESKTOP_CONTROL_FLAGS,
    DESKTOP_SWITCHDESKTOP, UOI_NAME,
};
use windows::Win32::System::SystemInformation::GetTickCount64;
use windows::Win32::System::Threading::GetCurrentProcessId;
use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
use windows::Win32::UI::Shell::SHQueryUserNotificationState;
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, FindWindowExW, FindWindowW, GetClassNameW, GetLayeredWindowAttributes, GetParent,
    GetSystemMetrics, GetWindowLongPtrW, GetWindowRect, GetWindowThreadProcessId, IsIconic,
    IsWindow, IsWindowVisible, SendMessageTimeoutW, SetParent, SetWindowLongPtrW, SetWindowPos,
    SystemParametersInfoW, GWL_EXSTYLE, GWL_STYLE, HWND_TOP, HWND_TOPMOST,
    LAYERED_WINDOW_ATTRIBUTES_FLAGS, LWA_ALPHA, LWA_COLORKEY, SMTO_NORMAL, SM_CXSCREEN,
    SM_CYSCREEN, SPI_GETWORKAREA, SWP_FRAMECHANGED, SWP_HIDEWINDOW, SWP_NOACTIVATE, SWP_NOMOVE,
    SWP_NOSIZE, SWP_SHOWWINDOW, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS, WS_CAPTION, WS_CHILD,
    WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT, WS_POPUP, WS_VISIBLE,
};

/// The parent the windows were last attached to (one for all of them), so a poll can tell it has
/// gone (Explorer restarted).
static PARENT: AtomicIsize = AtomicIsize::new(0);

/// How far each window is grown on every edge when it is taken off the work area.
const COVER_TOLERANCE: i32 = 4;

fn hwnd(raw: isize) -> HWND {
    HWND(raw as *mut c_void)
}

fn raw(h: HWND) -> isize {
    h.0 as isize
}

fn rect_of(r: RECT) -> Rect {
    Rect::new(r.left, r.top, r.right, r.bottom)
}

/// The screen rectangle of a window.
fn window_rect(h: HWND) -> Option<Rect> {
    let mut r = RECT::default();
    // SAFETY: `r` is a valid out parameter for the call.
    unsafe { GetWindowRect(h, &mut r).ok()? };
    Some(rect_of(r))
}

fn class_name(h: HWND) -> String {
    let mut buf = [0u16; 64];
    // SAFETY: the slice is the buffer the call fills.
    let n = unsafe { GetClassNameW(h, &mut buf) };
    String::from_utf16_lossy(&buf[..usize::try_from(n).unwrap_or(0)])
}

struct Search {
    host: Option<isize>,
}

unsafe extern "system" fn each_top_level(top: HWND, state: LPARAM) -> windows::core::BOOL {
    // SAFETY: `state` is the `Search` that `find_desktop` passed and still owns.
    let search = unsafe { &mut *(state.0 as *mut Search) };
    // SAFETY: plain window lookups.
    let has_icons =
        unsafe { FindWindowExW(Some(top), None, w!("SHELLDLL_DefView"), PCWSTR::null()).is_ok() };
    if has_icons {
        search.host = Some(raw(top));
        return false.into();
    }
    true.into()
}

/// Asks `Progman` for the `WorkerW` layers and looks at what the desktop is made of.
fn find_desktop() -> DesktopWindows {
    // SAFETY: plain window lookups and one message with a timeout.
    unsafe {
        let Ok(progman) = FindWindowW(w!("Progman"), PCWSTR::null()) else {
            return DesktopWindows::default();
        };
        let _ = SendMessageTimeoutW(
            progman,
            0x052C,
            WPARAM(0xD),
            LPARAM(0x1),
            SMTO_NORMAL,
            1000,
            None,
        );
        let child = |class: PCWSTR| {
            FindWindowExW(Some(progman), None, class, PCWSTR::null())
                .ok()
                .map(raw)
        };
        let mut search = Search { host: None };
        let _ = EnumWindows(
            Some(each_top_level),
            LPARAM(&mut search as *mut Search as isize),
        );
        let workerw_after = search.host.and_then(|host| {
            FindWindowExW(None, Some(hwnd(host)), w!("WorkerW"), PCWSTR::null())
                .ok()
                .map(raw)
        });
        DesktopWindows {
            progman: Some(raw(progman)),
            progman_defview: child(w!("SHELLDLL_DefView")),
            progman_workerw: child(w!("WorkerW")),
            workerw_after_defview_host: workerw_after,
        }
    }
}

/// Shows a topmost window where it is without giving it the focus (the framework's own show
/// would activate it).
pub fn show_without_focus(window: isize) {
    // SAFETY: a plain call on this app's window.
    let _ = unsafe {
        SetWindowPos(
            hwnd(window),
            Some(HWND_TOPMOST),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
        )
    };
}

/// The primary monitor's rectangle. Its top-left is always the screen's origin. Only the
/// fallback for when the monitor list cannot be read.
pub fn primary_rect() -> Rect {
    // SAFETY: plain metric reads.
    let (w, h) = unsafe { (GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN)) };
    Rect::new(0, 0, w, h)
}

/// Makes every window a child of the desktop layer and sizes each to its rectangle (screen
/// coordinates, moved into the parent's). The desktop is looked at once for all of them. The flag
/// says whether to show the window: when false it stays hidden (parent, style and position are
/// still set, so a later show is right). Returns whether it worked (it does not while Explorer is
/// restarting).
pub fn attach_all(windows: &[(isize, Rect, bool)]) -> bool {
    if windows.is_empty() {
        return true;
    }
    let (parent, insert_after) = match layout::decide_attach(&find_desktop()) {
        Attach::Missing => return false,
        Attach::WorkerW { parent } => (hwnd(parent), HWND_TOP),
        Attach::Progman { parent, below } => (hwnd(parent), hwnd(below)),
    };
    let Some(parent_rect) = window_rect(parent) else {
        return false;
    };
    let mut all = true;
    for (window, screen, show) in windows {
        let window = hwnd(*window);
        let target = layout::rect_in_parent(*screen, (parent_rect.left, parent_rect.top));
        // SAFETY: calls on this app's window and on the desktop's windows found just above.
        unsafe {
            if SetParent(window, Some(parent)).is_err() {
                all = false;
                continue;
            }
            let style = GetWindowLongPtrW(window, GWL_STYLE) as u32;
            let style = (style & !(WS_POPUP.0 | WS_CAPTION.0)) | WS_CHILD.0;
            let style = if *show {
                style | WS_VISIBLE.0
            } else {
                style & !WS_VISIBLE.0
            };
            SetWindowLongPtrW(window, GWL_STYLE, style as isize);
            let visibility = if *show {
                SWP_SHOWWINDOW
            } else {
                SWP_HIDEWINDOW
            };
            let placed = SetWindowPos(
                window,
                Some(insert_after),
                target.left,
                target.top,
                target.width(),
                target.height(),
                SWP_FRAMECHANGED | SWP_NOACTIVATE | visibility,
            );
            if placed.is_err() {
                all = false;
            }
        }
    }
    // Every window shares this one parent, so one value tells whether any has lost it.
    PARENT.store(raw(parent), Ordering::SeqCst);
    all
}

/// Whether `window` still sits in the parent it was attached to.
pub fn is_attached(window: isize) -> bool {
    let parent = PARENT.load(Ordering::SeqCst);
    if parent == 0 {
        return false;
    }
    // SAFETY: handle checks only.
    unsafe {
        IsWindow(Some(hwnd(parent))).as_bool()
            && GetParent(hwnd(window)).is_ok_and(|p| raw(p) == parent)
    }
}

fn fullscreen_app() -> bool {
    // SAFETY: a query with no arguments.
    unsafe { SHQueryUserNotificationState() }
        .is_ok_and(|state| layout::fullscreen_state_blocks(state.0))
}

fn locked() -> bool {
    // SAFETY: the desktop handle is closed before the function returns.
    unsafe {
        let Ok(desktop) = OpenInputDesktop(
            DESKTOP_CONTROL_FLAGS(0),
            false,
            windows::Win32::System::StationsAndDesktops::DESKTOP_ACCESS_FLAGS(
                DESKTOP_SWITCHDESKTOP.0,
            ),
        ) else {
            return layout::desktop_locked(false, None);
        };
        let mut name = [0u16; 64];
        let mut needed = 0u32;
        let read = GetUserObjectInformationW(
            HANDLE(desktop.0),
            UOI_NAME,
            Some(name.as_mut_ptr().cast::<c_void>()),
            (name.len() * 2) as u32,
            Some(&mut needed),
        );
        let text = read.is_ok().then(|| {
            let len = name.iter().position(|c| *c == 0).unwrap_or(name.len());
            String::from_utf16_lossy(&name[..len])
        });
        let _ = CloseDesktop(desktop);
        layout::desktop_locked(true, text.as_deref())
    }
}

/// The primary monitor's work area.
fn work_area() -> Option<Rect> {
    let mut work = RECT::default();
    // SAFETY: `work` is the out parameter this query fills.
    unsafe {
        SystemParametersInfoW(
            SPI_GETWORKAREA,
            0,
            Some(&mut work as *mut RECT as *mut c_void),
            SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
        )
        .ok()?;
    }
    Some(rect_of(work))
}

/// Whether a layered window hides what is behind it: no whole-window alpha below 255 and no
/// colour key. A window that draws its own per-pixel alpha gives no attributes and does not count.
fn layered_is_opaque(h: HWND) -> bool {
    let mut alpha = 0u8;
    let mut flags = LAYERED_WINDOW_ATTRIBUTES_FLAGS(0);
    // SAFETY: the two out parameters are locals.
    let read = unsafe { GetLayeredWindowAttributes(h, None, Some(&mut alpha), Some(&mut flags)) };
    read.is_ok() && (flags & LWA_COLORKEY).0 == 0 && ((flags & LWA_ALPHA).0 == 0 || alpha == 255)
}

/// Not shown although visible: on another virtual desktop, or a suspended Store app.
fn cloaked(h: HWND) -> bool {
    let mut value = 0u32;
    // SAFETY: `value` is a local of the size given.
    let read = unsafe {
        DwmGetWindowAttribute(
            h,
            DWMWA_CLOAKED,
            (&mut value as *mut u32).cast::<c_void>(),
            std::mem::size_of::<u32>() as u32,
        )
    };
    read.is_ok() && value != 0
}

/// The rectangle of the window as drawn. `GetWindowRect` also counts the invisible resize borders,
/// so it is only the fallback.
fn frame_rect(h: HWND) -> Option<Rect> {
    let mut r = RECT::default();
    // SAFETY: `r` is a local of the size given.
    let read = unsafe {
        DwmGetWindowAttribute(
            h,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            (&mut r as *mut RECT).cast::<c_void>(),
            std::mem::size_of::<RECT>() as u32,
        )
    };
    if read.is_ok() {
        Some(rect_of(r))
    } else {
        window_rect(h)
    }
}

/// The rectangle a top-level window hides the desktop with, or none when it does not: not shown,
/// this app's own (the settings window can be see-through), click-through, a tool or
/// non-activating window, translucent, cloaked or part of the shell. The cheap checks come first.
fn hiding_rect(h: HWND, own_process: u32) -> Option<Rect> {
    // SAFETY: handle reads, and one out parameter that is a local.
    let style = unsafe {
        if !IsWindowVisible(h).as_bool() || IsIconic(h).as_bool() {
            return None;
        }
        let mut process = 0u32;
        GetWindowThreadProcessId(h, Some(&mut process));
        if process == own_process {
            return None;
        }
        GetWindowLongPtrW(h, GWL_EXSTYLE) as u32
    };
    if style & (WS_EX_TRANSPARENT.0 | WS_EX_TOOLWINDOW.0 | WS_EX_NOACTIVATE.0) != 0
        || (style & WS_EX_LAYERED.0 != 0 && !layered_is_opaque(h))
        || layout::is_shell_surface(&class_name(h))
        || cloaked(h)
    {
        return None;
    }
    frame_rect(h)
}

struct Cover {
    left: Uncovered,
    own_process: u32,
}

unsafe extern "system" fn each_window(top: HWND, state: LPARAM) -> windows::core::BOOL {
    // SAFETY: `state` is the `Cover` that `covered` passed and still owns.
    let cover = unsafe { &mut *(state.0 as *mut Cover) };
    if let Some(window) = hiding_rect(top, cover.own_process) {
        cover.left.subtract(window, COVER_TOLERANCE);
    }
    // Stop as soon as nothing of the work area is left.
    (!cover.left.is_covered()).into()
}

/// Whether no part of the primary monitor's work area is visible: the ordinary opaque windows,
/// whichever has the focus, leave nothing of it.
fn covered() -> bool {
    let Some(work) = work_area() else {
        return false;
    };
    let mut cover = Cover {
        left: Uncovered::new(work),
        // SAFETY: a query with no arguments.
        own_process: unsafe { GetCurrentProcessId() },
    };
    // SAFETY: `cover` outlives the call, which runs the callback on this thread only. Stopping
    // early reports an error, so the result is not read.
    let _ = unsafe { EnumWindows(Some(each_window), LPARAM(&mut cover as *mut Cover as isize)) };
    cover.left.is_covered()
}

/// One reading of the three things the wallpaper polls.
pub fn sample() -> Detected {
    Detected {
        fullscreen_app: fullscreen_app(),
        locked: locked(),
        covered: covered(),
    }
}

/// How long the person has had no keyboard or mouse input in this session, in milliseconds
/// (`GetLastInputInfo` against `GetTickCount64`). None when the system gives no reading.
pub fn idle_ms() -> Option<u64> {
    let mut info = LASTINPUTINFO {
        cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
        dwTime: 0,
    };
    // SAFETY: `info` is a local with its size set, and `GetTickCount64` takes no arguments.
    unsafe {
        GetLastInputInfo(&mut info)
            .as_bool()
            .then(|| crate::saver::idle_from_ticks(GetTickCount64(), info.dwTime))
    }
}

/// A full-screen app or a locked session: the screensaver does not open then.
pub fn saver_blocked() -> bool {
    fullscreen_app() || locked()
}
