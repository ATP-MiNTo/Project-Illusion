//! The one outside address the app opens: the project's source page, shown as a link on the About
//! page. The page has no Tauri IPC, so it cannot open anything itself. The navigation guard
//! refuses every address except the app's own page, and for exactly this constant it also asks
//! the system to open it in the person's browser (Windows `ShellExecuteW` with the constant wide
//! string and "open"; macOS `/usr/bin/open` by absolute path, the constant as its only argument,
//! no shell). Nothing from the request reaches the call, and at most one open runs in 2 s.

use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::Url;

/// The address of the link on the About page, and the only one this module ever opens.
pub const PROJECT_URL: &str = "https://github.com/ATP-MiNTo/Project-Illusion";
/// The least time between two opens.
const MIN_GAP: Duration = Duration::from_secs(2);

/// What the guard does with a navigation.
#[derive(Debug, PartialEq, Eq)]
pub enum Decision {
    /// The app's own page: let the webview go there.
    Allow,
    /// The project link: stay on the page and open it in the system browser.
    Open,
    /// Anything else: stay on the page.
    Refuse,
}

/// The decision for one navigation. `Open` only for exactly `PROJECT_URL` (no other path, query,
/// fragment, port, user or host spelling).
pub fn decide(url: &Url, port: u16) -> Decision {
    if url.scheme() == "http" && url.host_str() == Some("127.0.0.1") && url.port() == Some(port) {
        Decision::Allow
    } else if url.as_str() == PROJECT_URL {
        Decision::Open
    } else {
        Decision::Refuse
    }
}

/// Whether an open may run now, and if so records it.
fn due(last: &mut Option<Instant>, now: Instant) -> bool {
    if last.is_some_and(|t| now.saturating_duration_since(t) < MIN_GAP) {
        return false;
    }
    *last = Some(now);
    true
}

static LAST_OPEN: Mutex<Option<Instant>> = Mutex::new(None);

/// Opens `PROJECT_URL` in the system browser, at most once in 2 s. Does nothing elsewhere than
/// Windows and macOS.
pub fn open_project() {
    let Ok(mut last) = LAST_OPEN.lock() else {
        return;
    };
    if !due(&mut last, Instant::now()) {
        return;
    }
    drop(last);
    open_now();
}

#[cfg(windows)]
fn open_now() {
    use windows::core::w;
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    // The wide string is the same address as `PROJECT_URL` (checked by a test).
    // SAFETY: both strings are constant, null-terminated wide strings; no window, no parameters.
    let _ = unsafe {
        ShellExecuteW(
            None,
            w!("open"),
            w!("https://github.com/ATP-MiNTo/Project-Illusion"),
            None,
            None,
            SW_SHOWNORMAL,
        )
    };
}

#[cfg(target_os = "macos")]
fn open_now() {
    // A thread, so the page never waits for the command.
    std::thread::spawn(|| {
        let _ = crate::macos_exec::run("/usr/bin/open", &[PROJECT_URL]);
    });
}

#[cfg(not(any(windows, target_os = "macos")))]
fn open_now() {}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(s: &str) -> Url {
        s.parse().expect("test url")
    }

    #[test]
    fn the_own_page_is_allowed() {
        assert_eq!(
            decide(&url("http://127.0.0.1:5173/"), 5173),
            Decision::Allow
        );
        assert_eq!(
            decide(&url("http://127.0.0.1:5173/?view=settings"), 5173),
            Decision::Allow
        );
        assert_eq!(
            decide(&url("http://127.0.0.1:5174/"), 5173),
            Decision::Refuse
        );
        assert_eq!(
            decide(&url("http://localhost:5173/"), 5173),
            Decision::Refuse
        );
    }

    #[test]
    fn only_the_exact_project_url_opens() {
        assert_eq!(decide(&url(PROJECT_URL), 5173), Decision::Open);
        for other in [
            "https://github.com/ATP-MiNTo/Project-Illusion/",
            "https://github.com/ATP-MiNTo/Project-Illusion/issues",
            "https://github.com/ATP-MiNTo/Project-Illusion?x=1",
            "https://github.com/ATP-MiNTo/Project-Illusion#readme",
            "https://github.com/ATP-MiNTo/Project-Illusion2",
            "https://github.com/ATP-MiNTo/Project",
            "https://github.com/ATP-MiNTo",
            "https://github.com/atp-minto/project-illusion",
            "http://github.com/ATP-MiNTo/Project-Illusion",
            "https://github.com:444/ATP-MiNTo/Project-Illusion",
            "https://user@github.com/ATP-MiNTo/Project-Illusion",
            "https://www.github.com/ATP-MiNTo/Project-Illusion",
            "https://github.com.evil.example/ATP-MiNTo/Project-Illusion",
            "https://evil.example/https://github.com/ATP-MiNTo/Project-Illusion",
            "https://example.com/",
            "file:///etc/passwd",
        ] {
            assert_eq!(decide(&url(other), 5173), Decision::Refuse, "{other}");
        }
    }

    #[test]
    fn opens_are_at_least_two_seconds_apart() {
        let start = Instant::now();
        let mut last = None;
        assert!(due(&mut last, start));
        assert!(!due(&mut last, start + Duration::from_millis(1999)));
        assert!(due(&mut last, start + Duration::from_secs(2)));
        assert!(!due(&mut last, start + Duration::from_secs(3)));
    }

    #[test]
    fn the_wide_string_matches_the_constant() {
        // Keep the Windows literal in `open_now` in step with the constant.
        let source = include_str!("outside.rs");
        let literal = format!("w!(\"{PROJECT_URL}\")");
        assert!(source.contains(&literal));
    }
}
