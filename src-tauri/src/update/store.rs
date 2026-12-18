//! The small files the update feature keeps in the app data directory (`<data>/update/`):
//! `pending.bin` and `pending.json` (an update downloaded for the next start, with its version,
//! notes and release signature), `whatsnew.json` (written just before an install, read once by the
//! next start) and, on Windows in install mode only, `install.exe` (the verified installer that is
//! run; removed by the next start).
//! Every write goes to a temp file and is renamed, so a reader never sees half a file. Every read
//! is bounded. Nothing here is logged. Plain `std::fs`, so callers use it from a blocking task.

use super::notes::{bounded_notes, MAX_NOTES_BYTES};
use serde_json::{json, Value};
use std::fs;
use std::io::Write;
use std::path::Path;

const PENDING_BIN: &str = "pending.bin";
const PENDING_JSON: &str = "pending.json";
const WHATS_NEW: &str = "whatsnew.json";
/// The installer install mode runs on Windows.
pub const INSTALL_EXE: &str = "install.exe";

/// The largest installer kept for the next start (512 MiB).
pub const MAX_PENDING_BYTES: u64 = 512 * 1024 * 1024;
/// The JSON files hold a version and bounded notes; anything bigger is not ours.
const MAX_JSON_BYTES: u64 = MAX_NOTES_BYTES as u64 + 4096;

pub fn write_atomic(dir: &Path, name: &str, bytes: &[u8]) -> bool {
    let write = || -> std::io::Result<()> {
        fs::create_dir_all(dir)?;
        let temp = dir.join(format!("{name}.tmp"));
        let mut file = fs::File::create(&temp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temp, dir.join(name))
    };
    let ok = write().is_ok();
    if !ok {
        let _ = fs::remove_file(dir.join(format!("{name}.tmp")));
    }
    ok
}

/// Reads a file only when it is at most `limit` bytes.
fn read_bounded(path: &Path, limit: u64) -> Option<Vec<u8>> {
    let meta = fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > limit {
        return None;
    }
    fs::read(path).ok()
}

fn read_json(path: &Path) -> Option<Value> {
    serde_json::from_slice(&read_bounded(path, MAX_JSON_BYTES)?).ok()
}

/// Saves a downloaded installer and its details, with the release signature so install mode (which
/// has no network) can verify the file again. Refuses an installer over [`MAX_PENDING_BYTES`].
/// On any failure nothing is left behind.
pub fn save_pending(dir: &Path, version: &str, notes: &str, signature: &str, bytes: &[u8]) -> bool {
    if bytes.is_empty() || bytes.len() as u64 > MAX_PENDING_BYTES {
        return false;
    }
    let meta = json!({
        "version": version,
        "notes": bounded_notes(notes),
        "signature": signature,
    })
    .to_string();
    // The json goes last: its presence says the installer beside it is whole.
    let ok =
        write_atomic(dir, PENDING_BIN, bytes) && write_atomic(dir, PENDING_JSON, meta.as_bytes());
    if !ok {
        clear_pending(dir);
    }
    ok
}

/// The version of the saved update, when `pending.json` is there and well formed.
pub fn pending_version(dir: &Path) -> Option<String> {
    let value = read_json(&dir.join(PENDING_JSON))?;
    value.get("version")?.as_str().map(str::to_owned)
}

/// The details of a saved update.
#[derive(Debug, PartialEq, Eq)]
pub struct Pending {
    pub version: String,
    pub notes: String,
    pub signature: String,
}

/// `pending.json` read whole: version, notes and signature must all be strings. An update saved
/// before signatures were kept reads as nothing.
pub fn load_pending(dir: &Path) -> Option<Pending> {
    let value = read_json(&dir.join(PENDING_JSON))?;
    let text = |key: &str| value.get(key)?.as_str().map(str::to_owned);
    Some(Pending {
        version: text("version")?,
        notes: text("notes")?,
        signature: text("signature")?,
    })
}

/// The saved installer, when it is there and within the cap.
pub fn load_pending_bytes(dir: &Path) -> Option<Vec<u8>> {
    read_bounded(&dir.join(PENDING_BIN), MAX_PENDING_BYTES).filter(|b| !b.is_empty())
}

/// Whether either pending file exists.
pub fn has_pending(dir: &Path) -> bool {
    dir.join(PENDING_BIN).exists() || dir.join(PENDING_JSON).exists()
}

/// Removes the saved update and, on Windows, the installer install mode wrote.
pub fn clear_pending(dir: &Path) {
    for name in [
        PENDING_BIN,
        PENDING_JSON,
        "pending.bin.tmp",
        "pending.json.tmp",
        INSTALL_EXE,
        "install.exe.tmp",
    ] {
        let _ = fs::remove_file(dir.join(name));
    }
}

/// Writes the what's-new marker: where the app came from, where it goes and the raw notes.
pub fn write_whats_new(dir: &Path, from: &str, to: &str, notes: &str) -> bool {
    let body = json!({ "from": from, "to": to, "notes": bounded_notes(notes) }).to_string();
    write_atomic(dir, WHATS_NEW, body.as_bytes())
}

pub fn clear_whats_new(dir: &Path) {
    let _ = fs::remove_file(dir.join(WHATS_NEW));
    let _ = fs::remove_file(dir.join("whatsnew.json.tmp"));
}

/// Reads the marker and deletes it. Returns `(from, notes)` only when it targets `current`.
pub fn take_whats_new(dir: &Path, current: &str) -> Option<(String, String)> {
    let path = dir.join(WHATS_NEW);
    if !path.exists() {
        return None;
    }
    let value = read_json(&path);
    clear_whats_new(dir);
    let value = value?;
    if value.get("to")?.as_str()? != current {
        return None;
    }
    let from = value.get("from")?.as_str()?.to_owned();
    let notes = value.get("notes")?.as_str()?.to_owned();
    Some((from, notes))
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static NEXT: AtomicUsize = AtomicUsize::new(0);

    /// A fresh directory under the system temp dir, removed on drop.
    pub struct TempDir(pub PathBuf);

    impl TempDir {
        pub fn new() -> Self {
            let n = NEXT.fetch_add(1, Ordering::SeqCst);
            let path = std::env::temp_dir()
                .join(format!("illusion-update-test-{}-{n}", std::process::id()));
            let _ = fs::remove_dir_all(&path);
            TempDir(path)
        }
    }

    impl TempDir {
        /// The path, without removing the folder on drop (the caller removes it).
        pub fn into_path_keep(self) -> PathBuf {
            let path = self.0.clone();
            std::mem::forget(self);
            path
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn pending_round_trip_and_clear() {
        let t = TempDir::new();
        assert!(!has_pending(&t.0));
        assert!(save_pending(
            &t.0,
            "0.20.0",
            "## [0.20.0]\n",
            "sig",
            b"installer"
        ));
        assert!(has_pending(&t.0));
        assert_eq!(pending_version(&t.0).as_deref(), Some("0.20.0"));
        assert_eq!(load_pending_bytes(&t.0).as_deref(), Some(&b"installer"[..]));
        // No temp file is left behind.
        assert!(!t.0.join("pending.bin.tmp").exists());
        assert!(!t.0.join("pending.json.tmp").exists());
        clear_pending(&t.0);
        assert!(!has_pending(&t.0));
        assert_eq!(pending_version(&t.0), None);
        assert_eq!(load_pending_bytes(&t.0), None);
    }

    #[test]
    fn the_signature_is_saved_with_the_update_and_read_back() {
        let t = TempDir::new();
        assert!(save_pending(
            &t.0,
            "0.20.0",
            "notes",
            "c2lnbmF0dXJl",
            b"installer"
        ));
        assert_eq!(
            load_pending(&t.0),
            Some(Pending {
                version: "0.20.0".into(),
                notes: "notes".into(),
                signature: "c2lnbmF0dXJl".into(),
            })
        );
        // A record without a signature (or with a non-string one) reads as nothing.
        fs::write(
            t.0.join(PENDING_JSON),
            br#"{"version":"0.20.0","notes":""}"#,
        )
        .unwrap();
        assert_eq!(load_pending(&t.0), None);
        assert_eq!(pending_version(&t.0).as_deref(), Some("0.20.0"));
        fs::write(
            t.0.join(PENDING_JSON),
            br#"{"version":"0.20.0","notes":"","signature":3}"#,
        )
        .unwrap();
        assert_eq!(load_pending(&t.0), None);
    }

    #[test]
    fn clearing_also_removes_the_windows_installer_copy() {
        let t = TempDir::new();
        assert!(save_pending(&t.0, "0.20.0", "", "sig", b"installer"));
        fs::write(t.0.join(INSTALL_EXE), b"x").unwrap();
        fs::write(t.0.join("install.exe.tmp"), b"x").unwrap();
        fs::write(t.0.join(WHATS_NEW), b"{}").unwrap();
        clear_pending(&t.0);
        assert!(!t.0.join(INSTALL_EXE).exists());
        assert!(!t.0.join("install.exe.tmp").exists());
        assert!(t.0.join(WHATS_NEW).exists(), "the marker is not touched");
    }

    #[test]
    fn an_empty_installer_is_refused() {
        let t = TempDir::new();
        assert!(!save_pending(&t.0, "0.20.0", "", "sig", b""));
        assert!(!has_pending(&t.0));
    }

    #[test]
    fn bad_or_oversized_files_read_as_nothing() {
        let t = TempDir::new();
        fs::create_dir_all(&t.0).unwrap();
        fs::write(t.0.join(PENDING_JSON), b"not json").unwrap();
        assert_eq!(pending_version(&t.0), None);
        fs::write(t.0.join(PENDING_JSON), b"{\"version\":3}").unwrap();
        assert_eq!(pending_version(&t.0), None);
        let big = vec![b' '; MAX_JSON_BYTES as usize + 1];
        fs::write(t.0.join(PENDING_JSON), big).unwrap();
        assert_eq!(pending_version(&t.0), None);
        // A directory in place of a file is not read.
        fs::create_dir_all(t.0.join(PENDING_BIN)).unwrap();
        assert_eq!(load_pending_bytes(&t.0), None);
    }

    #[test]
    fn the_marker_is_read_once_and_only_for_its_version() {
        let t = TempDir::new();
        assert!(write_whats_new(&t.0, "0.19.0", "0.20.0", "notes"));
        assert_eq!(
            take_whats_new(&t.0, "0.20.0"),
            Some(("0.19.0".into(), "notes".into()))
        );
        assert_eq!(take_whats_new(&t.0, "0.20.0"), None, "deleted by the read");

        assert!(write_whats_new(&t.0, "0.19.0", "0.20.0", "notes"));
        assert_eq!(take_whats_new(&t.0, "0.19.0"), None, "another version");
        assert!(!t.0.join(WHATS_NEW).exists(), "deleted anyway");

        fs::write(t.0.join(WHATS_NEW), b"{}").unwrap();
        assert_eq!(take_whats_new(&t.0, "0.20.0"), None);
        assert!(!t.0.join(WHATS_NEW).exists());
    }

    #[test]
    fn the_marker_notes_are_bounded() {
        let t = TempDir::new();
        let long = "x".repeat(MAX_NOTES_BYTES + 100);
        assert!(write_whats_new(&t.0, "0.19.0", "0.20.0", &long));
        let (_, notes) = take_whats_new(&t.0, "0.20.0").unwrap();
        assert_eq!(notes.len(), MAX_NOTES_BYTES);
    }
}
