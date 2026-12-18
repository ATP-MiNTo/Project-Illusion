//! Install mode: `Project Illusion --install-update`. HomeBase runs it after it has stopped the
//! app (see `update::hub`), to install the update the app saved and verified before it asked.
//!
//! Install mode has no window, no server, no network, no hub call and no settings or credential
//! store. It reads `<app data>/update/pending.bin` and `pending.json`, verifies the installer
//! against the built-in updater key with the release signature saved beside it, writes the
//! what's-new marker and hands over: on Windows it starts the verified installer (`/P /UPDATE`,
//! see `windows_handoff`) and exits; on macOS it swaps the `.app` bundle in place (see `bundle`).
//! It never relaunches the app (HomeBase does) and never asks for an administrator. Its only
//! output is a few fixed lines (`install: started`, `verified`, `handed off`, `failed`); no
//! path, network data, note or secret is ever printed.
//!
//! Exit codes (the contract with HomeBase):
//! - 0: the install ran or was handed to the installer.
//! - 75: another copy of the app is open (see `instance`); nothing was touched.
//! - 76: nothing to install, or the saved file does not verify (the saved files are removed).
//! - 1: failed before anything was installed (also: not run by HomeBase, or no updates here).
//!
//! `pending.bin` and `pending.json` are kept after a hand-off: the app decides the result at its
//! next start by comparing its own version with the saved one (`UpdateService`).

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
mod bundle;
mod instance;
#[cfg_attr(not(windows), allow(dead_code))]
mod windows_handoff;

use crate::update::{compare_versions, store, verify_signature};
use std::cmp::Ordering;
use std::path::{Path, PathBuf};

pub const EXIT_OK: i32 = 0;
pub const EXIT_FAILED: i32 = 1;
pub const EXIT_ALREADY_OPEN: i32 = 75;
pub const EXIT_NOTHING_TO_INSTALL: i32 = 76;

const FLAG: &str = "--install-update";

/// Whether the command line asks for install mode: the flag, anywhere after the program name.
pub fn is_install_request(args: &[String]) -> bool {
    args.iter().skip(1).any(|a| a == FLAG)
}

/// `<app data>/update` without a Tauri app: what `app.path().app_data_dir()` is (`dirs::data_dir()`
/// joined with the bundle identifier; the app sets no directory override) plus `update`.
pub fn update_dir(identifier: &str) -> Option<PathBuf> {
    Some(dirs::data_dir()?.join(identifier).join("update"))
}

/// The platform-independent part: decides what to do with the saved update in `dir`. Returns the
/// exit code. `current` is the running version, `pubkey` the updater key. `hand_off` gets the
/// update folder, the verified installer bytes and a check that bytes are still the signed ones,
/// and returns whether the install ran or was handed on.
pub fn install_saved(
    dir: &Path,
    current: &str,
    pubkey: &str,
    hand_off: impl FnOnce(&Path, &[u8], &dyn Fn(&[u8]) -> bool) -> bool,
) -> i32 {
    let nothing = || {
        store::clear_pending(dir);
        eprintln!("install: nothing to install");
        EXIT_NOTHING_TO_INSTALL
    };
    let Some(pending) = store::load_pending(dir) else {
        return nothing();
    };
    if compare_versions(&pending.version, current) != Some(Ordering::Greater) {
        return nothing();
    }
    let Some(bytes) = store::load_pending_bytes(dir) else {
        return nothing();
    };
    let verify = |data: &[u8]| verify_signature(data, &pending.signature, pubkey);
    if !verify(&bytes) {
        return nothing();
    }
    eprintln!("install: verified");
    // The marker the next start shows once; a failed write only loses the dialog.
    let _ = store::write_whats_new(dir, current, &pending.version, &pending.notes);
    if hand_off(dir, &bytes, &verify) {
        eprintln!("install: handed off");
        EXIT_OK
    } else {
        store::clear_whats_new(dir);
        eprintln!("install: failed");
        EXIT_FAILED
    }
}

/// Runs install mode and returns the process exit code. `pubkey` is the updater key, `None` when
/// this build has no complete updater config. Call before any Tauri app or port exists.
pub fn run(homebase: bool, identifier: &str, pubkey: Option<&str>) -> i32 {
    eprintln!("install: started");
    if !homebase || !cfg!(any(windows, target_os = "macos")) {
        eprintln!("install: failed");
        return EXIT_FAILED;
    }
    let (Some(pubkey), Some(dir)) = (pubkey, update_dir(identifier)) else {
        eprintln!("install: failed");
        return EXIT_FAILED;
    };
    if instance::another_copy_open(identifier) {
        eprintln!("install: another copy is open");
        return EXIT_ALREADY_OPEN;
    }
    install_saved(&dir, env!("CARGO_PKG_VERSION"), pubkey, platform_hand_off)
}

/// The real hand-off.
fn platform_hand_off(dir: &Path, bytes: &[u8], verify: &dyn Fn(&[u8]) -> bool) -> bool {
    #[cfg(windows)]
    {
        windows_handoff::start_installer(dir, bytes, verify)
    }
    #[cfg(target_os = "macos")]
    {
        let _ = (dir, verify);
        std::env::current_exe()
            .ok()
            .and_then(|exe| bundle::bundle_from_exe(&exe))
            .is_some_and(|installed| bundle::install_archive(bytes, &installed).is_ok())
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = (dir, bytes, verify);
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::update::store::tests::TempDir;
    use std::cell::{Cell, RefCell};

    // The sample key, signature and data of the `minisign-verify` documentation, wrapped the way
    // the updater config and `latest.json` carry them (base64 of the minisign text).
    const KEY_LINE: &str = "RWQf6LRCGA9i53mlYecO4IzT51TGPpvWucNSCh1CBM0QTaLn73Y7GFO3";
    const SIG_TEXT: &str = "untrusted comment: signature from minisign secret key\nRUQf6LRCGA9i559r3g7V1qNyJDApGip8MfqcadIgT9CuhV3EMhHoN1mGTkUidF/z7SrlQgXdy8ofjb7bNJJylDOocrCo8KLzZwo=\ntrusted comment: timestamp:1633700835\tfile:test\tprehashed\nwLMDjy9FLAuxZ3q4NlEvkgtyhrr0gtTu6KC4KBJdITbbOeAi1zBIYo0v4iTgt8jJpIidRJnp94ABQkJAgAooBQ==";

    fn b64(text: &str) -> String {
        use base64::Engine;
        base64::engine::general_purpose::STANDARD.encode(text)
    }

    fn key() -> String {
        b64(&format!(
            "untrusted comment: minisign public key\n{KEY_LINE}\n"
        ))
    }

    /// Saves the documentation's signed sample ("test") as the pending update.
    fn save(dir: &Path, version: &str, bytes: &[u8]) {
        assert!(store::save_pending(
            dir,
            version,
            "the notes",
            &b64(SIG_TEXT),
            bytes
        ));
    }

    /// Runs `install_saved` with a hand-off that records its call and answers `ok`.
    fn run_with(dir: &Path, current: &str, ok: bool) -> (i32, Option<Vec<u8>>) {
        let seen = RefCell::new(None);
        let code = install_saved(dir, current, &key(), |_dir, bytes, verify| {
            assert!(
                verify(bytes),
                "the hand-off can verify the same bytes again"
            );
            assert!(!verify(b"other"));
            *seen.borrow_mut() = Some(bytes.to_vec());
            ok
        });
        (code, seen.into_inner())
    }

    #[test]
    fn the_flag_is_found_after_the_program_name_only() {
        let args = |l: &[&str]| l.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert!(is_install_request(&args(&["app", "--install-update"])));
        assert!(is_install_request(&args(&[
            "app",
            "--port",
            "1",
            "--install-update"
        ])));
        assert!(!is_install_request(&args(&["app"])));
        assert!(
            !is_install_request(&args(&["--install-update"])),
            "that is the program name"
        );
        assert!(!is_install_request(&args(&["app", "--install-updates"])));
        assert!(!is_install_request(&args(&["app", "--install-update=1"])));
        assert!(!is_install_request(&args(&["app", "install-update"])));
    }

    #[test]
    fn the_update_folder_follows_the_tauri_app_data_dir() {
        let dir = update_dir("com.atpminto.illusion").unwrap();
        assert!(dir.ends_with("com.atpminto.illusion/update"));
        assert_eq!(dir.parent().unwrap().parent(), dirs::data_dir().as_deref());
    }

    #[test]
    fn a_verified_newer_update_is_handed_off_and_the_files_are_kept() {
        let t = TempDir::new();
        save(&t.0, "0.21.0", b"test");
        let (code, seen) = run_with(&t.0, "0.20.0", true);
        assert_eq!(code, EXIT_OK);
        assert_eq!(seen.as_deref(), Some(&b"test"[..]));
        assert!(store::has_pending(&t.0), "kept: the next start decides");
        assert_eq!(
            store::take_whats_new(&t.0, "0.21.0"),
            Some(("0.20.0".into(), "the notes".into())),
            "the marker is written before the hand-off"
        );
    }

    #[test]
    fn a_failed_hand_off_is_exit_1_and_removes_only_the_marker() {
        let t = TempDir::new();
        save(&t.0, "0.21.0", b"test");
        let (code, seen) = run_with(&t.0, "0.20.0", false);
        assert_eq!(code, EXIT_FAILED);
        assert!(seen.is_some());
        assert!(store::has_pending(&t.0));
        assert_eq!(store::take_whats_new(&t.0, "0.21.0"), None);
    }

    #[test]
    fn nothing_saved_is_76() {
        let t = TempDir::new();
        let (code, seen) = run_with(&t.0, "0.20.0", true);
        assert_eq!((code, seen), (EXIT_NOTHING_TO_INSTALL, None));
    }

    #[test]
    fn a_version_that_is_not_newer_is_76_and_clears_the_files() {
        for saved in ["0.20.0", "0.19.9", "0.21.0-rc.1", "x"] {
            let t = TempDir::new();
            save(&t.0, saved, b"test");
            std::fs::write(t.0.join("install.exe"), b"old").unwrap();
            let (code, seen) = run_with(&t.0, "0.20.0", true);
            assert_eq!((code, seen), (EXIT_NOTHING_TO_INSTALL, None), "{saved}");
            assert!(!store::has_pending(&t.0), "{saved}");
            assert!(!t.0.join("install.exe").exists(), "{saved}");
        }
    }

    #[test]
    fn a_missing_or_unreadable_file_is_76_and_clears_the_files() {
        // The installer is gone.
        let t = TempDir::new();
        save(&t.0, "0.21.0", b"test");
        std::fs::remove_file(t.0.join("pending.bin")).unwrap();
        assert_eq!(run_with(&t.0, "0.20.0", true).0, EXIT_NOTHING_TO_INSTALL);
        assert!(!store::has_pending(&t.0));
        // The record is not JSON, or has no signature (saved by an older app).
        for record in [&b"nope"[..], &br#"{"version":"0.21.0","notes":""}"#[..]] {
            let t = TempDir::new();
            save(&t.0, "0.21.0", b"test");
            std::fs::write(t.0.join("pending.json"), record).unwrap();
            assert_eq!(run_with(&t.0, "0.20.0", true).0, EXIT_NOTHING_TO_INSTALL);
            assert!(!store::has_pending(&t.0));
        }
    }

    #[test]
    fn a_signature_that_does_not_verify_is_76_and_nothing_is_handed_off() {
        // Changed installer bytes.
        let t = TempDir::new();
        save(&t.0, "0.21.0", b"tesT");
        let called = Cell::new(false);
        let code = install_saved(&t.0, "0.20.0", &key(), |_, _, _| {
            called.set(true);
            true
        });
        assert_eq!(code, EXIT_NOTHING_TO_INSTALL);
        assert!(!called.get());
        assert!(!store::has_pending(&t.0));
        assert_eq!(
            store::take_whats_new(&t.0, "0.21.0"),
            None,
            "no marker either"
        );

        // A wrong key, and a bad signature text.
        let t = TempDir::new();
        save(&t.0, "0.21.0", b"test");
        let other = b64("untrusted comment: minisign public key\nRWQ0000000000000000000000000000000000000000000000000000000000000\n");
        assert_eq!(
            install_saved(&t.0, "0.20.0", &other, |_, _, _| true),
            EXIT_NOTHING_TO_INSTALL
        );
        let t = TempDir::new();
        assert!(store::save_pending(&t.0, "0.21.0", "", "!!!", b"test"));
        assert_eq!(
            install_saved(&t.0, "0.20.0", &key(), |_, _, _| true),
            EXIT_NOTHING_TO_INSTALL
        );
    }

    #[test]
    fn not_run_by_homebase_or_without_a_key_fails_with_1_before_touching_anything() {
        assert_eq!(run(false, "com.atpminto.illusion", Some("k")), EXIT_FAILED);
        assert_eq!(run(true, "com.atpminto.illusion", None), EXIT_FAILED);
        // Linux has no updater: failed (1), whatever else is set.
        if !cfg!(any(windows, target_os = "macos")) {
            assert_eq!(run(true, "com.atpminto.illusion", Some("k")), EXIT_FAILED);
        }
    }
}
