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

use super::layout::{self, Attach, DesktopWindows, Rect};
use crate::appmode::Detected;
use std::ffi::c_void;
use std::sync::atomic::{AtomicIsize, Ordering};
use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::{HANDLE, HWND, LPARAM, RECT, WPARAM};
use windows::Win32::System::StationsAndDesktops::{
    CloseDesktop, GetUserObjectInformationW, OpenInputDesktop, DESKTOP_CONTROL_FLAGS,
    DESKTOP_SWITCHDESKTOP, UOI_NAME,
};
use windows::Win32::UI::Shell::SHQueryUserNotificationState;
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, FindWindowExW, FindWindowW, GetClassNameW, GetForegroundWindow, GetParent,
    GetSystemMetrics, GetWindowLongPtrW, GetWindowRect, IsIconic, IsWindow, IsWindowVisible,
    SendMessageTimeoutW, SetParent, SetWindowLongPtrW, SetWindowPos, SystemParametersInfoW,
    GWL_STYLE, HWND_TOP, SMTO_NORMAL, SM_CXSCREEN, SM_CYSCREEN, SPI_GETWORKAREA, SWP_FRAMECHANGED,
    SWP_NOACTIVATE, SWP_SHOWWINDOW, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS, WS_CAPTION, WS_CHILD,
    WS_POPUP, WS_VISIBLE,
};

/// The parent the window was last attached to, so a poll can tell it has gone (Explorer restarted).
static PARENT: AtomicIsize = AtomicIsize::new(0);

/// How far a maximised window's frame reaches past the work area.
const COVER_TOLERANCE: i32 = 12;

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

/// The primary monitor's rectangle. Its top-left is always the screen's origin.
fn primary_rect() -> Rect {
    // SAFETY: plain metric reads.
    let (w, h) = unsafe { (GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN)) };
    Rect::new(0, 0, w, h)
}

/// Makes `window` a child of the desktop layer and sizes it to the primary monitor. Returns
/// whether it worked (it does not while Explorer is restarting).
pub fn attach(window: isize) -> bool {
    let window = hwnd(window);
    let (parent, insert_after) = match layout::decide_attach(&find_desktop()) {
        Attach::Missing => return false,
        Attach::WorkerW { parent } => (hwnd(parent), HWND_TOP),
        Attach::Progman { parent, below } => (hwnd(parent), hwnd(below)),
    };
    let Some(parent_rect) = window_rect(parent) else {
        return false;
    };
    let target = layout::rect_in_parent(primary_rect(), (parent_rect.left, parent_rect.top));
    // SAFETY: calls on this app's window and on the desktop's windows found just above.
    unsafe {
        if SetParent(window, Some(parent)).is_err() {
            return false;
        }
        let style = GetWindowLongPtrW(window, GWL_STYLE) as u32;
        let style = (style & !(WS_POPUP.0 | WS_CAPTION.0)) | WS_CHILD.0 | WS_VISIBLE.0;
        SetWindowLongPtrW(window, GWL_STYLE, style as isize);
        let placed = SetWindowPos(
            window,
            Some(insert_after),
            target.left,
            target.top,
            target.width(),
            target.height(),
            SWP_FRAMECHANGED | SWP_NOACTIVATE | SWP_SHOWWINDOW,
        );
        if placed.is_err() {
            return false;
        }
    }
    PARENT.store(raw(parent), Ordering::SeqCst);
    true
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

/// The foreground window, when it is an ordinary window that covers the primary monitor's work
/// area (not the shell, not minimised).
fn covered() -> bool {
    // SAFETY: handle reads and one system query into a local.
    unsafe {
        let front = GetForegroundWindow();
        if front.0.is_null() || !IsWindowVisible(front).as_bool() || IsIconic(front).as_bool() {
            return false;
        }
        if matches!(
            class_name(front).as_str(),
            "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd"
        ) {
            return false;
        }
        let Some(window) = window_rect(front) else {
            return false;
        };
        let mut work = RECT::default();
        if SystemParametersInfoW(
            SPI_GETWORKAREA,
            0,
            Some(&mut work as *mut RECT as *mut c_void),
            SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
        )
        .is_err()
        {
            return false;
        }
        layout::covers(window, rect_of(work), COVER_TOLERANCE)
    }
}

/// One reading of the three things the wallpaper polls.
pub fn sample() -> Detected {
    Detected {
        fullscreen_app: fullscreen_app(),
        locked: locked(),
        covered: covered(),
    }
}
