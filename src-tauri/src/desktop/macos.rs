//! macOS: puts the app's window at the desktop level, behind the desktop icons and on every
//! Space, and reads the three things the wallpaper polls (a full-screen app, a locked session, a
//! window covering the display). The window list is read for bounds, owner and layer only, which
//! needs no permission; no window name is read or kept. Plain C calls into CoreGraphics and
//! CoreFoundation, in-process, nothing logged.

use super::layout::{self, Rect};
use crate::appmode::Detected;
use objc2::msg_send;
use objc2::runtime::{AnyObject, Bool};
use std::ffi::{c_char, c_void, CStr};

type CfRef = *const c_void;

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct CgPoint {
    x: f64,
    y: f64,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct CgSize {
    width: f64,
    height: f64,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct CgRect {
    origin: CgPoint,
    size: CgSize,
}

// CGWindow.h, CGDisplay.h, CGSession.h. `CGWindowLevel` is `int32_t`, `CGDisplayCount` and
// `CGDirectDisplayID` are `uint32_t`, `CGError` is `int32_t`.
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGWindowLevelForKey(key: i32) -> i32;
    fn CGMainDisplayID() -> u32;
    fn CGGetActiveDisplayList(max: u32, displays: *mut u32, count: *mut u32) -> i32;
    fn CGDisplayBounds(display: u32) -> CgRect;
    fn CGWindowListCopyWindowInfo(option: u32, relative_to: u32) -> CfRef;
    fn CGRectMakeWithDictionaryRepresentation(dict: CfRef, rect: *mut CgRect) -> bool;
    fn CGSessionCopyCurrentDictionary() -> CfRef;
    fn CGEventSourceSecondsSinceLastEventType(state: i32, event_type: u32) -> f64;
    fn CGShieldingWindowLevel() -> i32;
}

// CFBase.h, CFArray.h, CFDictionary.h, CFString.h, CFNumber.h, CFBoolean (`Boolean` is `u8`).
#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFRelease(cf: CfRef);
    fn CFArrayGetCount(array: CfRef) -> isize;
    fn CFArrayGetValueAtIndex(array: CfRef, index: isize) -> CfRef;
    fn CFDictionaryGetValue(dict: CfRef, key: CfRef) -> CfRef;
    fn CFStringCreateWithCString(alloc: CfRef, text: *const c_char, encoding: u32) -> CfRef;
    fn CFNumberGetValue(number: CfRef, kind: isize, out: *mut c_void) -> bool;
    fn CFBooleanGetValue(boolean: CfRef) -> u8;
}

/// `kCGDesktopWindowLevelKey`: the level of the desktop picture, below the icons.
const DESKTOP_WINDOW_LEVEL_KEY: i32 = 2;
/// `kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements`.
const WINDOW_LIST_OPTIONS: u32 = 1 | 16;
/// `kCFStringEncodingUTF8`.
const UTF8: u32 = 0x0800_0100;
/// `kCFNumberSInt32Type`.
const SINT32: isize = 3;
/// `NSWindowCollectionBehaviorCanJoinAllSpaces | Stationary | IgnoresCycle`.
const COLLECTION_BEHAVIOUR: usize = (1 << 0) | (1 << 4) | (1 << 6);
const MAX_DISPLAYS: usize = 16;

/// Sets the window level, the Spaces behaviour and the mouse pass-through on the `NSWindow`.
/// Call it on the main thread.
///
/// # Safety
/// `ns_window` must be the live `NSWindow` pointer of this app's window.
pub unsafe fn apply(ns_window: *mut c_void) {
    if ns_window.is_null() {
        return;
    }
    let window = ns_window.cast::<AnyObject>();
    let level = isize::try_from(CGWindowLevelForKey(DESKTOP_WINDOW_LEVEL_KEY)).unwrap_or(0);
    let _: () = msg_send![window, setLevel: level];
    let _: () = msg_send![window, setCollectionBehavior: COLLECTION_BEHAVIOUR];
    let _: () = msg_send![window, setIgnoresMouseEvents: Bool::YES];
}

/// `NSWindowCollectionBehaviorCanJoinAllSpaces | FullScreenAuxiliary`.
const SAVER_COLLECTION_BEHAVIOUR: usize = (1 << 0) | (1 << 8);
/// `kCGEventSourceStateCombinedSessionState`.
const COMBINED_SESSION_STATE: i32 = 0;
/// `kCGAnyInputEventType` (`~0`).
const ANY_INPUT_EVENT: u32 = !0;

/// Puts the screensaver window above everything (the shielding level) on every Space, and lets
/// it take the mouse. Call it on the main thread.
///
/// # Safety
/// `ns_window` must be the live `NSWindow` pointer of this app's window.
pub unsafe fn apply_saver(ns_window: *mut c_void) {
    if ns_window.is_null() {
        return;
    }
    let window = ns_window.cast::<AnyObject>();
    let level = isize::try_from(CGShieldingWindowLevel()).unwrap_or(0);
    let _: () = msg_send![window, setLevel: level];
    let _: () = msg_send![window, setCollectionBehavior: SAVER_COLLECTION_BEHAVIOUR];
    let _: () = msg_send![window, setIgnoresMouseEvents: Bool::NO];
}

/// How long the person has had no keyboard or mouse input, in milliseconds.
pub fn idle_ms() -> Option<u64> {
    // SAFETY: a query with plain arguments.
    let seconds =
        unsafe { CGEventSourceSecondsSinceLastEventType(COMBINED_SESSION_STATE, ANY_INPUT_EVENT) };
    // A negative or NaN reading is not a reading. Milliseconds fit `u64` for any real value.
    (seconds.is_finite() && seconds >= 0.0).then_some((seconds * 1000.0) as u64)
}

/// A full-screen app or a locked session: the screensaver does not open then.
pub fn saver_blocked() -> bool {
    let detected = sample();
    detected.fullscreen_app || detected.locked
}

/// A CoreFoundation object that is released when dropped.
struct Owned(CfRef);

impl Owned {
    fn new(object: CfRef) -> Option<Self> {
        (!object.is_null()).then_some(Self(object))
    }
}

impl Drop for Owned {
    fn drop(&mut self) {
        // SAFETY: the object was returned by a Create or Copy call and is released once.
        unsafe { CFRelease(self.0) };
    }
}

fn key(text: &CStr) -> Option<Owned> {
    // SAFETY: `text` is a valid C string for the call.
    Owned::new(unsafe { CFStringCreateWithCString(std::ptr::null(), text.as_ptr(), UTF8) })
}

fn rect_of(r: CgRect) -> Rect {
    // Rounded to whole points; the values are far inside `i32`.
    #[allow(clippy::cast_possible_truncation)]
    let to = |v: f64| v.round() as i32;
    Rect::new(
        to(r.origin.x),
        to(r.origin.y),
        to(r.origin.x + r.size.width),
        to(r.origin.y + r.size.height),
    )
}

fn displays() -> (Vec<Rect>, Rect) {
    let mut ids = [0u32; MAX_DISPLAYS];
    let mut count = 0u32;
    // SAFETY: the buffer holds `MAX_DISPLAYS` ids and `count` is a valid out parameter.
    unsafe {
        let main = rect_of(CGDisplayBounds(CGMainDisplayID()));
        if CGGetActiveDisplayList(MAX_DISPLAYS as u32, ids.as_mut_ptr(), &mut count) != 0 {
            return (vec![main], main);
        }
        let all = ids[..(count as usize).min(MAX_DISPLAYS)]
            .iter()
            .map(|id| rect_of(CGDisplayBounds(*id)))
            .collect();
        (all, main)
    }
}

fn locked() -> bool {
    let Some(name) = key(c"CGSSessionScreenIsLocked") else {
        return false;
    };
    // SAFETY: the session dictionary is owned here; the value is read before it is released.
    unsafe {
        let Some(session) = Owned::new(CGSessionCopyCurrentDictionary()) else {
            return false;
        };
        let value = CFDictionaryGetValue(session.0, name.0);
        !value.is_null() && CFBooleanGetValue(value) != 0
    }
}

/// One walk of the on-screen windows: a full-screen window of another app, and a window of
/// another app that fills most of the main display.
fn windows() -> (bool, bool) {
    let (Some(layer_key), Some(pid_key), Some(bounds_key)) = (
        key(c"kCGWindowLayer"),
        key(c"kCGWindowOwnerPID"),
        key(c"kCGWindowBounds"),
    ) else {
        return (false, false);
    };
    let (all, main) = displays();
    let own = i32::try_from(std::process::id()).unwrap_or(-1);
    let (mut fullscreen, mut covered) = (false, false);
    // SAFETY: the list is owned here and released after the walk; every value read from it is
    // used before that, and each read is checked for null.
    unsafe {
        let Some(list) = Owned::new(CGWindowListCopyWindowInfo(WINDOW_LIST_OPTIONS, 0)) else {
            return (false, false);
        };
        for i in 0..CFArrayGetCount(list.0) {
            let window = CFArrayGetValueAtIndex(list.0, i);
            if window.is_null() {
                continue;
            }
            let number = |k: &Owned| -> Option<i32> {
                let v = CFDictionaryGetValue(window, k.0);
                let mut out = 0i32;
                (!v.is_null() && CFNumberGetValue(v, SINT32, (&mut out as *mut i32).cast()))
                    .then_some(out)
            };
            if number(&layer_key) != Some(0) || number(&pid_key).is_none_or(|pid| pid == own) {
                continue;
            }
            let dict = CFDictionaryGetValue(window, bounds_key.0);
            let mut rect = CgRect::default();
            if dict.is_null() || !CGRectMakeWithDictionaryRepresentation(dict, &mut rect) {
                continue;
            }
            let rect = rect_of(rect);
            fullscreen |= all.iter().any(|d| layout::same_bounds(rect, *d));
            covered |= layout::mostly_covers(rect, main);
        }
    }
    (fullscreen, covered)
}

/// One reading of the three things the wallpaper polls.
pub fn sample() -> Detected {
    let (fullscreen_app, covered) = windows();
    Detected {
        fullscreen_app,
        locked: locked(),
        covered,
    }
}
