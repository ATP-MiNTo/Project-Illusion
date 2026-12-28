//! Keeps the display awake while the app shows. On macOS the app holds an IOKit power assertion
//! itself (a WKWebView refuses `navigator.wakeLock`), in both modes. On Windows the window mode
//! page takes its own wake lock, but the wallpaper's page cannot (a window behind the icons is
//! never "visible" to it), so in background mode the app holds a display power request. On other
//! systems nothing is held. The page reads the truth through `GET /api/wake`
//! (`{"held":true|false}`).
//!
//! One hold at most. It is taken when something shows (`sync` for the window mode's window,
//! `sync_wallpaper` for background mode while the session is not locked) and the page wants the
//! screen kept awake; dropping it releases it, and so does `dispose` at exit. The page's "Screen
//! awake" switch reaches it as `POST /api/wake/on` and `/api/wake/off` (`set_wanted`, on by
//! default). The screensaver window never adds a hold. The flag the server reads is flipped only
//! after the hold was taken or released. Nothing about it is logged.
#![cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

/// What the server reads: whether an assertion is held right now.
pub type Held = Arc<AtomicBool>;

pub fn new_flag() -> Held {
    Arc::new(AtomicBool::new(false))
}

#[cfg(target_os = "macos")]
mod iokit {
    use objc2_core_foundation::CFString;

    // IOPMLib.h (IOKit/pwr_mgt): `IOReturn` is `kern_return_t` (a C `int`), `IOPMAssertionID` and
    // `IOPMAssertionLevel` are `uint32_t`, and the strings are `CFStringRef`.
    //   IOReturn IOPMAssertionCreateWithName(CFStringRef AssertionType,
    //       IOPMAssertionLevel AssertionLevel, CFStringRef AssertionName,
    //       IOPMAssertionID *AssertionID);
    //   IOReturn IOPMAssertionRelease(IOPMAssertionID AssertionID);
    #[link(name = "IOKit", kind = "framework")]
    extern "C" {
        fn IOPMAssertionCreateWithName(
            assertion_type: *const CFString,
            assertion_level: u32,
            assertion_name: *const CFString,
            assertion_id: *mut u32,
        ) -> i32;
        fn IOPMAssertionRelease(assertion_id: u32) -> i32;
    }

    /// `kIOPMAssertionLevelOn`.
    const LEVEL_ON: u32 = 255;
    /// `kIOReturnSuccess`.
    const SUCCESS: i32 = 0;
    /// `kIOPMAssertionTypePreventUserIdleDisplaySleep`: keeps the display on, and so the system.
    const KIND: &str = "PreventUserIdleDisplaySleep";
    const NAME: &str = "Project Illusion is showing the illusion";

    /// One power assertion. Dropping it releases it.
    pub struct Assertion(u32);

    impl Assertion {
        pub fn take() -> Option<Self> {
            let kind = CFString::from_str(KIND);
            let name = CFString::from_str(NAME);
            let mut id = 0u32;
            // SAFETY: both strings are valid `CFString`s that outlive the call (IOKit retains what
            // it keeps) and `id` is a valid place for one `u32`.
            let status = unsafe { IOPMAssertionCreateWithName(&*kind, LEVEL_ON, &*name, &mut id) };
            (status == SUCCESS).then_some(Assertion(id))
        }
    }

    impl Drop for Assertion {
        fn drop(&mut self) {
            // SAFETY: the id came from a successful create and is released exactly once, here.
            unsafe { IOPMAssertionRelease(self.0) };
        }
    }
}

#[cfg(windows)]
mod power {
    use windows::core::PWSTR;
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::System::Power::{
        PowerClearRequest, PowerCreateRequest, PowerRequestDisplayRequired, PowerSetRequest,
    };
    use windows::Win32::System::Threading::{
        POWER_REQUEST_CONTEXT_SIMPLE_STRING, REASON_CONTEXT, REASON_CONTEXT_0,
    };

    /// `POWER_REQUEST_CONTEXT_VERSION`.
    const VERSION: u32 = 0;
    const REASON: &str = "Project Illusion is showing the illusion";

    /// One display power request (the handle as a number, so it can move between threads).
    /// Dropping it clears and closes it.
    pub struct Request(isize);

    fn handle(raw: isize) -> HANDLE {
        HANDLE(raw as *mut std::ffi::c_void)
    }

    impl Request {
        pub fn take() -> Option<Self> {
            let mut reason: Vec<u16> = REASON.encode_utf16().chain([0]).collect();
            let context = REASON_CONTEXT {
                Version: VERSION,
                Flags: POWER_REQUEST_CONTEXT_SIMPLE_STRING,
                Reason: REASON_CONTEXT_0 {
                    SimpleReasonString: PWSTR(reason.as_mut_ptr()),
                },
            };
            // SAFETY: the context and its string live past the call, which copies the string.
            let request = unsafe { PowerCreateRequest(&context) }.ok()?;
            let request = Self(request.0 as isize);
            // SAFETY: the handle was just created. On failure the drop closes it.
            unsafe { PowerSetRequest(handle(request.0), PowerRequestDisplayRequired) }.ok()?;
            Some(request)
        }
    }

    impl Drop for Request {
        fn drop(&mut self) {
            // SAFETY: the handle came from `PowerCreateRequest` and is closed once, here.
            unsafe {
                let _ = PowerClearRequest(handle(self.0), PowerRequestDisplayRequired);
                let _ = CloseHandle(handle(self.0));
            }
        }
    }
}

/// Takes one hold, or `None` when it cannot (or when there is nothing to take).
#[cfg(windows)]
fn platform_take() -> Option<power::Request> {
    power::Request::take()
}

#[cfg(target_os = "macos")]
fn platform_take() -> Option<iokit::Assertion> {
    iokit::Assertion::take()
}

#[cfg(not(any(windows, target_os = "macos")))]
fn platform_take() -> Option<()> {
    None
}

struct State<A> {
    assertion: Option<A>,
    disposed: bool,
    /// The page's wish: false while its "Screen awake" setting is off.
    wanted: bool,
    /// The last `showing` the window code reported.
    showing: bool,
    /// Background mode's wallpaper shows (kept apart from `showing`, so a late event of the
    /// window mode's destroyed window cannot let go of it).
    wallpaper: bool,
}

/// What the server calls when the page turns the setting on or off.
pub trait WakeControl: Send + Sync {
    /// Sets the page's wish and applies it at once, with the last known window state.
    fn set_wanted(&self, wanted: bool);
}

impl<A: Send + 'static> WakeControl for WakeHold<A> {
    fn set_wanted(&self, wanted: bool) {
        WakeHold::set_wanted(self, wanted);
    }
}

/// The one hold of the app, made by `take` and held in `State`.
pub struct WakeHold<A> {
    take: fn() -> Option<A>,
    state: Mutex<State<A>>,
    held: Held,
}

#[cfg(target_os = "macos")]
pub type Platform = iokit::Assertion;
#[cfg(windows)]
pub type Platform = power::Request;
#[cfg(not(any(windows, target_os = "macos")))]
pub type Platform = ();

impl WakeHold<Platform> {
    pub fn new(held: Held) -> Self {
        Self::with_source(platform_take, held)
    }
}

impl<A> WakeHold<A> {
    fn with_source(take: fn() -> Option<A>, held: Held) -> Self {
        WakeHold {
            take,
            state: Mutex::new(State {
                assertion: None,
                disposed: false,
                wanted: true,
                showing: false,
                wallpaper: false,
            }),
            held,
        }
    }

    fn lock(&self) -> MutexGuard<'_, State<A>> {
        self.state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Hold while the window is `showing` (visible and not minimised) and the page wants it,
    /// release otherwise. Safe to call as often as events arrive: it never makes a second
    /// assertion.
    pub fn sync(&self, showing: bool) {
        let mut state = self.lock();
        state.showing = showing;
        self.apply(&mut state);
    }

    /// Whether background mode's wallpaper shows (false in window mode).
    pub fn sync_wallpaper(&self, showing: bool) {
        let mut state = self.lock();
        state.wallpaper = showing;
        self.apply(&mut state);
    }

    /// The page turned its "Screen awake" setting on or off. Applies it to what shows now.
    pub fn set_wanted(&self, wanted: bool) {
        let mut state = self.lock();
        state.wanted = wanted;
        self.apply(&mut state);
    }

    fn apply(&self, state: &mut State<A>) {
        if state.disposed {
            return;
        }
        if (state.showing || state.wallpaper) && state.wanted {
            if state.assertion.is_none() {
                state.assertion = (self.take)();
            }
        } else {
            state.assertion = None;
        }
        self.held.store(state.assertion.is_some(), Ordering::SeqCst);
    }

    /// Releases for good (the app is exiting).
    pub fn dispose(&self) {
        let mut state = self.lock();
        state.disposed = true;
        state.assertion = None;
        self.held.store(false, Ordering::SeqCst);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    static LIVE: AtomicUsize = AtomicUsize::new(0);
    static MADE: AtomicUsize = AtomicUsize::new(0);

    struct Fake;
    impl Drop for Fake {
        fn drop(&mut self) {
            LIVE.fetch_sub(1, Ordering::SeqCst);
        }
    }

    fn make() -> Option<Fake> {
        MADE.fetch_add(1, Ordering::SeqCst);
        LIVE.fetch_add(1, Ordering::SeqCst);
        Some(Fake)
    }

    fn refuse() -> Option<Fake> {
        None
    }

    // The counters are shared statics, so every check runs in this one test.
    #[test]
    fn one_assertion_follows_the_window() {
        let held = new_flag();
        let hold = WakeHold::with_source(make, Arc::clone(&held));
        assert!(!held.load(Ordering::SeqCst));

        hold.sync(true);
        hold.sync(true);
        hold.sync(true);
        assert!(held.load(Ordering::SeqCst));
        assert_eq!(
            (MADE.load(Ordering::SeqCst), LIVE.load(Ordering::SeqCst)),
            (1, 1)
        );

        hold.sync(false);
        hold.sync(false);
        assert!(!held.load(Ordering::SeqCst));
        assert_eq!(LIVE.load(Ordering::SeqCst), 0);

        hold.sync(true);
        assert!(held.load(Ordering::SeqCst));
        assert_eq!(
            (MADE.load(Ordering::SeqCst), LIVE.load(Ordering::SeqCst)),
            (2, 1)
        );

        hold.dispose();
        hold.dispose();
        assert!(!held.load(Ordering::SeqCst));
        assert_eq!(LIVE.load(Ordering::SeqCst), 0);
        hold.sync(true);
        assert!(
            !held.load(Ordering::SeqCst),
            "nothing is taken after dispose"
        );
        assert_eq!(MADE.load(Ordering::SeqCst), 2);
    }

    // Its own counters: the other test shares statics and runs on another thread.
    static LIVE2: AtomicUsize = AtomicUsize::new(0);
    static MADE2: AtomicUsize = AtomicUsize::new(0);

    struct Fake2;
    impl Drop for Fake2 {
        fn drop(&mut self) {
            LIVE2.fetch_sub(1, Ordering::SeqCst);
        }
    }

    fn make2() -> Option<Fake2> {
        MADE2.fetch_add(1, Ordering::SeqCst);
        LIVE2.fetch_add(1, Ordering::SeqCst);
        Some(Fake2)
    }

    #[test]
    fn the_page_can_turn_the_assertion_off_and_on() {
        let held = new_flag();
        let hold = WakeHold::with_source(make2, Arc::clone(&held));

        // Wanted by default, so a showing window holds.
        hold.sync(true);
        assert!(held.load(Ordering::SeqCst));
        assert_eq!(LIVE2.load(Ordering::SeqCst), 1);

        // Off releases at once and stays released as window events arrive.
        hold.set_wanted(false);
        assert!(!held.load(Ordering::SeqCst));
        assert_eq!(LIVE2.load(Ordering::SeqCst), 0);
        hold.sync(true);
        hold.sync(true);
        assert!(!held.load(Ordering::SeqCst));
        assert_eq!(MADE2.load(Ordering::SeqCst), 1, "nothing taken while off");

        // On takes it again with the last known window state (showing).
        hold.set_wanted(true);
        assert!(held.load(Ordering::SeqCst));
        assert_eq!(
            (MADE2.load(Ordering::SeqCst), LIVE2.load(Ordering::SeqCst)),
            (2, 1)
        );
        hold.set_wanted(true);
        assert_eq!(MADE2.load(Ordering::SeqCst), 2, "never a second one");

        // On while the window is hidden holds nothing, and off before any window event too.
        hold.sync(false);
        assert!(!held.load(Ordering::SeqCst));
        hold.set_wanted(false);
        hold.set_wanted(true);
        assert!(!held.load(Ordering::SeqCst));
        assert_eq!(LIVE2.load(Ordering::SeqCst), 0);

        // After dispose nothing changes.
        hold.sync(true);
        hold.dispose();
        hold.set_wanted(false);
        hold.set_wanted(true);
        assert!(!held.load(Ordering::SeqCst));
        assert_eq!(LIVE2.load(Ordering::SeqCst), 0);
    }

    fn make3() -> Option<()> {
        Some(())
    }

    #[test]
    fn the_wallpaper_holds_on_its_own_while_wanted() {
        let held = new_flag();
        let hold = WakeHold::with_source(make3, Arc::clone(&held));
        let is = || held.load(Ordering::SeqCst);
        hold.sync_wallpaper(true);
        assert!(is());
        // A late event of the window mode's destroyed window changes nothing.
        hold.sync(false);
        assert!(is());
        hold.set_wanted(false);
        assert!(!is());
        hold.set_wanted(true);
        assert!(is());
        hold.sync_wallpaper(false);
        assert!(!is(), "locked, or window mode");
        hold.sync(true);
        assert!(is(), "the window mode's window");
    }

    #[test]
    fn a_refused_assertion_is_reported_as_not_held() {
        let held = new_flag();
        let hold = WakeHold::with_source(refuse, Arc::clone(&held));
        hold.sync(true);
        assert!(!held.load(Ordering::SeqCst));
    }
}
