//! Keeps the display awake while the app's window is showing. macOS only: a WKWebView refuses
//! `navigator.wakeLock`, so the app holds an IOKit power assertion itself and tells the page
//! through `GET /api/wake` (`{"held":true|false}`). On other systems nothing is held and the
//! answer is always `false` (WebView2 grants the page's own wake lock).
//!
//! One assertion at most. `WakeHold::sync(showing)` takes it when the window shows and drops it
//! when the window is minimised or hidden; dropping releases it, and so does `dispose` at exit.
//! The flag the server reads is flipped only after the assertion was taken or released. Nothing
//! about the assertion is logged.
#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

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

/// Takes one assertion, or `None` when it cannot (or when there is nothing to take).
#[cfg(target_os = "macos")]
fn platform_take() -> Option<iokit::Assertion> {
    iokit::Assertion::take()
}

#[cfg(not(target_os = "macos"))]
fn platform_take() -> Option<()> {
    None
}

struct State<A> {
    assertion: Option<A>,
    disposed: bool,
}

/// The one assertion of the app, made by `take` and held in `State`.
pub struct WakeHold<A> {
    take: fn() -> Option<A>,
    state: Mutex<State<A>>,
    held: Held,
}

#[cfg(target_os = "macos")]
pub type Platform = iokit::Assertion;
#[cfg(not(target_os = "macos"))]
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
            }),
            held,
        }
    }

    fn lock(&self) -> MutexGuard<'_, State<A>> {
        self.state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Hold while the window is `showing` (visible and not minimised), release otherwise. Safe to
    /// call as often as events arrive: it never makes a second assertion.
    pub fn sync(&self, showing: bool) {
        let mut state = self.lock();
        if state.disposed {
            return;
        }
        if showing {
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

    #[test]
    fn a_refused_assertion_is_reported_as_not_held() {
        let held = new_flag();
        let hold = WakeHold::with_source(refuse, Arc::clone(&held));
        hold.sync(true);
        assert!(!held.load(Ordering::SeqCst));
    }
}
