//! Whether a normal copy of the app is open, found the way `tauri-plugin-single-instance` 2.5.5
//! (without its `semver` feature, which this app does not enable) makes it, and without becoming
//! the instance:
//!
//! - Windows: the plugin creates the named mutex `<identifier>-sim` (and an event window of class
//!   `<identifier>-sic`). A second copy sees `ERROR_ALREADY_EXISTS`. Here the mutex is only
//!   opened (`OpenMutexW`, synchronise access), never created, so nothing is held or signalled.
//!   Access denied also counts as "open".
//! - macOS: the plugin listens on the Unix socket `/tmp/<identifier with . and - as _>_si.sock`
//!   and a second copy connects to it. Here the socket is connected to and closed at once
//!   without sending anything; a connection means a copy is open. The running copy sees an empty
//!   message and brings its window forward, which is harmless. A leftover socket file of a crashed
//!   copy refuses the connection, so it does not count.
//!
//! A normal launch that starts while install mode runs is not blocked (install mode holds
//! nothing the plugin looks at): on Windows the installer's Restart Manager closes it before the
//! copy (the installer checks the main executable), on macOS the swap renames the bundle under it
//! and the window of that copy keeps running from the old files until it is closed.

#[cfg(any(unix, test))]
use std::path::PathBuf;

/// The mutex the plugin names for `identifier` on Windows.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn mutex_name(identifier: &str) -> String {
    format!("{identifier}-sim")
}

/// The socket the plugin listens on for `identifier` on macOS and other Unix systems.
#[cfg(any(unix, test))]
pub fn socket_path(identifier: &str) -> PathBuf {
    PathBuf::from(format!(
        "/tmp/{}_si.sock",
        identifier.replace(['.', '-'], "_")
    ))
}

/// Whether something accepts connections on the Unix socket at `path`.
#[cfg(unix)]
fn socket_answers(path: &std::path::Path) -> bool {
    std::os::unix::net::UnixStream::connect(path).is_ok()
}

/// Whether another copy of the app is open. Where it cannot be told (other platforms), `false`.
pub fn another_copy_open(identifier: &str) -> bool {
    #[cfg(windows)]
    {
        mutex_exists(&mutex_name(identifier))
    }
    #[cfg(unix)]
    {
        socket_answers(&socket_path(identifier))
    }
    #[cfg(not(any(windows, unix)))]
    {
        let _ = identifier;
        false
    }
}

#[cfg(windows)]
fn mutex_exists(name: &str) -> bool {
    use windows::core::HSTRING;
    use windows::Win32::Foundation::{CloseHandle, ERROR_ACCESS_DENIED};
    use windows::Win32::System::Threading::{OpenMutexW, SYNCHRONIZATION_ACCESS_RIGHTS};

    // SYNCHRONIZE (0x00100000): enough to open the mutex, not to change it.
    const SYNCHRONIZE: SYNCHRONIZATION_ACCESS_RIGHTS = SYNCHRONIZATION_ACCESS_RIGHTS(0x0010_0000);
    // SAFETY: opens a handle to a named kernel object by a valid, NUL-terminated name; the handle
    // is closed straight away and nothing else is done with it.
    unsafe {
        match OpenMutexW(SYNCHRONIZE, false, &HSTRING::from(name)) {
            Ok(handle) => {
                let _ = CloseHandle(handle);
                true
            }
            Err(e) => e.code() == ERROR_ACCESS_DENIED.to_hresult(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_names_match_the_plugin() {
        assert_eq!(
            mutex_name("com.atpminto.illusion"),
            "com.atpminto.illusion-sim"
        );
        assert_eq!(
            socket_path("com.atpminto.illusion"),
            PathBuf::from("/tmp/com_atpminto_illusion_si.sock")
        );
        assert_eq!(socket_path("a-b.c"), PathBuf::from("/tmp/a_b_c_si.sock"));
    }

    #[cfg(unix)]
    #[test]
    fn a_listening_socket_is_a_running_copy_and_a_leftover_file_is_not() {
        let dir = crate::update::test_dir();
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("si.sock");
        assert!(!socket_answers(&path), "nothing there");
        let listener = std::os::unix::net::UnixListener::bind(&path).unwrap();
        assert!(socket_answers(&path));
        drop(listener);
        assert!(path.exists(), "the file stays after the listener is gone");
        assert!(!socket_answers(&path), "refused: a crashed copy's leftover");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
