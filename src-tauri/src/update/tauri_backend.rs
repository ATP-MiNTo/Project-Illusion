//! The real updater: `tauri-plugin-updater` on the Rust side only. The page gets no Tauri IPC.
//!
//! The plugin reads its endpoint, public key and Windows install mode from `plugins.updater` of the
//! Tauri config, which the build overlay `tauri.updater.conf.json` adds. A normal local build has
//! no such entry, and the plugin would then refuse to start, so it is registered only when
//! [`updater_config_enabled`] says the entry is complete and its key is not the placeholder.
//! Otherwise updates are "not supported" and nothing here ever runs.

use super::{Progress, Release, UpdateBackend};
use crate::media::BoxFut;
use base64::Engine;
use minisign_verify::{PublicKey, Signature};
use serde_json::Value;
use std::sync::{Arc, Mutex};
use tauri::AppHandle;
use tauri_plugin_updater::{Update, UpdaterExt};

/// What `tauri.updater.conf.json` holds until the owner pastes the real public key.
pub const PUBKEY_PLACEHOLDER: &str = "REPLACE_WITH_UPDATER_PUBLIC_KEY";

/// Whether the `plugins.updater` entry is complete: it parses as the plugin's own config (an
/// `https` endpoint list and a key) and the key is not empty or the placeholder. Updates exist only
/// on Windows and macOS.
pub fn updater_config_enabled(entry: Option<&Value>) -> bool {
    if !cfg!(any(windows, target_os = "macos")) {
        return false;
    }
    config_complete(entry)
}

fn config_complete(entry: Option<&Value>) -> bool {
    let Some(entry) = entry else {
        return false;
    };
    let key = entry.get("pubkey").and_then(Value::as_str).unwrap_or("");
    if key.trim().is_empty() || key.contains(PUBKEY_PLACEHOLDER) {
        return false;
    }
    serde_json::from_value::<tauri_plugin_updater::Config>(entry.clone()).is_ok_and(|c| {
        // The plugin allows plain http in a debug build; this app never does.
        !c.endpoints.is_empty() && c.endpoints.iter().all(|e| e.scheme() == "https")
    })
}

/// The updater public key of a complete `plugins.updater` entry (see [`updater_config_enabled`]),
/// or `None` when updates are not enabled. Install mode verifies the saved file against it.
pub fn updater_pubkey(entry: Option<&Value>) -> Option<String> {
    if !updater_config_enabled(entry) {
        return None;
    }
    Some(pubkey_of(entry))
}

fn pubkey_of(entry: Option<&Value>) -> String {
    entry
        .and_then(|e| e.get("pubkey"))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

/// The backend used when updates are not supported: it never does any work.
pub struct Unsupported;

impl UpdateBackend for Unsupported {
    fn supported(&self) -> bool {
        false
    }
    fn check(&self) -> BoxFut<'_, Result<Option<Release>, ()>> {
        Box::pin(async { Err(()) })
    }
    fn accept(&self) {}
    fn download<'a>(&'a self, _progress: &'a Progress<'a>) -> BoxFut<'a, Result<Vec<u8>, ()>> {
        Box::pin(async { Err(()) })
    }
    fn verify(&self, _bytes: &[u8]) -> bool {
        false
    }
    fn install(&self, _bytes: Arc<Vec<u8>>) -> BoxFut<'_, bool> {
        Box::pin(async { false })
    }
}

/// Whether `bytes` carry a valid minisign signature made with the key `pubkey`. Both strings are
/// as the updater config and `latest.json` hold them: the base64 of the minisign text. Anything
/// that does not decode, or does not match, is `false`.
pub fn verify_signature(bytes: &[u8], signature: &str, pubkey: &str) -> bool {
    fn text(b64: &str) -> Option<String> {
        let raw = base64::engine::general_purpose::STANDARD
            .decode(b64.trim())
            .ok()?;
        String::from_utf8(raw).ok()
    }
    let (Some(key), Some(sig)) = (text(pubkey), text(signature)) else {
        return false;
    };
    let (Ok(key), Ok(sig)) = (PublicKey::decode(&key), Signature::decode(&sig)) else {
        return false;
    };
    key.verify(bytes, &sig, true).is_ok()
}

struct Plugin {
    app: AppHandle,
    /// `plugins.updater.pubkey` of the app's config.
    pubkey: String,
    /// The update the last check found, until the service accepts it.
    candidate: Mutex<Option<Arc<Update>>>,
    /// The accepted update; installed as is, so nothing is fetched twice.
    found: Mutex<Option<Arc<Update>>>,
}

impl UpdateBackend for Plugin {
    fn supported(&self) -> bool {
        true
    }

    fn check(&self) -> BoxFut<'_, Result<Option<Release>, ()>> {
        Box::pin(async move {
            let updater = self.app.updater().map_err(|_| ())?;
            let update = updater.check().await.map_err(|_| ())?;
            let release = update.as_ref().map(|u| Release {
                version: u.version.clone(),
                notes: u.body.clone(),
                signature: u.signature.clone(),
            });
            *self
                .candidate
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner) = update.map(Arc::new);
            Ok(release)
        })
    }

    fn accept(&self) {
        let candidate = self
            .candidate
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take();
        if candidate.is_some() {
            *self
                .found
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner) = candidate;
        }
    }

    fn download<'a>(&'a self, progress: &'a Progress<'a>) -> BoxFut<'a, Result<Vec<u8>, ()>> {
        Box::pin(async move {
            let update = self.found().ok_or(())?;
            let mut done = 0u64;
            // The plugin verifies the signature against the configured key before it returns.
            update
                .download(
                    |chunk, total| {
                        done = done.saturating_add(chunk as u64);
                        progress(done, total);
                    },
                    || {},
                )
                .await
                .map_err(|_| ())
        })
    }

    fn verify(&self, bytes: &[u8]) -> bool {
        let Some(update) = self.found() else {
            return false;
        };
        verify_signature(bytes, &update.signature, &self.pubkey) && update.verify(bytes).is_ok()
    }

    fn install(&self, bytes: Arc<Vec<u8>>) -> BoxFut<'_, bool> {
        Box::pin(async move {
            let Some(update) = self.found() else {
                return false;
            };
            // The plugin verifies the signature again before it installs.
            if update.install(&bytes[..]).is_err() {
                return false;
            }
            // Windows hands over to the installer inside the call above; macOS restarts here.
            self.app.restart()
        })
    }
}

impl Plugin {
    /// The accepted update.
    fn found(&self) -> Option<Arc<Update>> {
        self.found
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }
}

/// The updater for this app. `enabled` is [`updater_config_enabled`] of the app's config, which
/// is also what decided whether the plugin was registered.
pub fn platform_backend(app: AppHandle, enabled: bool) -> Arc<dyn UpdateBackend> {
    if enabled {
        let pubkey = pubkey_of(app.config().plugins.0.get("updater"));
        Arc::new(Plugin {
            app,
            pubkey,
            candidate: Mutex::new(None),
            found: Mutex::new(None),
        })
    } else {
        Arc::new(Unsupported)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn entry(pubkey: &str) -> Value {
        json!({
            "pubkey": pubkey,
            "endpoints": ["https://github.com/ATP-MiNTo/Project-Illusion/releases/latest/download/latest.json"],
            "windows": { "installMode": "passive" }
        })
    }

    #[test]
    fn a_complete_entry_with_a_real_key_is_enabled() {
        assert!(config_complete(Some(&entry("dW50cnVzdGVkIGNvbW1lbnQ="))));
    }

    #[test]
    fn missing_placeholder_or_incomplete_is_not() {
        assert!(!config_complete(None));
        assert!(!config_complete(Some(&entry(PUBKEY_PLACEHOLDER))));
        assert!(!config_complete(Some(&entry(""))));
        assert!(!config_complete(Some(&entry("  "))));
        assert!(!config_complete(Some(&json!({ "pubkey": "k" }))));
        assert!(!config_complete(Some(
            &json!({ "pubkey": "k", "endpoints": [] })
        )));
        assert!(!config_complete(Some(
            &json!({ "endpoints": ["https://a.test/x.json"] })
        )));
        assert!(!config_complete(Some(&json!(null))));
        // An insecure endpoint is refused by the plugin's own config.
        assert!(!config_complete(Some(&json!({
            "pubkey": "k", "endpoints": ["http://a.test/x.json"]
        }))));
    }

    #[test]
    fn the_pubkey_is_read_only_from_a_complete_entry() {
        let e = entry("dW50cnVzdGVkIGNvbW1lbnQ=");
        assert_eq!(pubkey_of(Some(&e)), "dW50cnVzdGVkIGNvbW1lbnQ=");
        assert_eq!(pubkey_of(None), "");
        // `updater_pubkey` also needs a platform with updates (Windows or macOS).
        if cfg!(any(windows, target_os = "macos")) {
            assert_eq!(
                updater_pubkey(Some(&e)).as_deref(),
                Some("dW50cnVzdGVkIGNvbW1lbnQ=")
            );
        } else {
            assert_eq!(updater_pubkey(Some(&e)), None);
        }
        assert_eq!(updater_pubkey(Some(&entry(PUBKEY_PLACEHOLDER))), None);
        assert_eq!(updater_pubkey(None), None);
    }

    #[tokio::test]
    async fn the_unsupported_backend_does_nothing() {
        let b = Unsupported;
        assert!(!b.supported());
        assert!(b.check().await.is_err());
        let progress = |_: u64, _: Option<u64>| {};
        assert!(b.download(&progress).await.is_err());
        assert!(!b.verify(b"x"));
        assert!(!b.install(Arc::new(b"x".to_vec())).await);
    }

    // The sample key, signature and data of the `minisign-verify` documentation, wrapped the way
    // the updater config and `latest.json` carry them (base64 of the minisign text).
    const KEY_LINE: &str = "RWQf6LRCGA9i53mlYecO4IzT51TGPpvWucNSCh1CBM0QTaLn73Y7GFO3";
    const SIG_TEXT: &str = "untrusted comment: signature from minisign secret key\nRUQf6LRCGA9i559r3g7V1qNyJDApGip8MfqcadIgT9CuhV3EMhHoN1mGTkUidF/z7SrlQgXdy8ofjb7bNJJylDOocrCo8KLzZwo=\ntrusted comment: timestamp:1633700835\tfile:test\tprehashed\nwLMDjy9FLAuxZ3q4NlEvkgtyhrr0gtTu6KC4KBJdITbbOeAi1zBIYo0v4iTgt8jJpIidRJnp94ABQkJAgAooBQ==";

    fn b64(text: &str) -> String {
        base64::engine::general_purpose::STANDARD.encode(text)
    }

    fn good_key() -> String {
        b64(&format!(
            "untrusted comment: minisign public key\n{KEY_LINE}\n"
        ))
    }

    #[test]
    fn a_valid_signature_verifies() {
        assert!(verify_signature(b"test", &b64(SIG_TEXT), &good_key()));
    }

    #[test]
    fn changed_bytes_are_rejected() {
        assert!(!verify_signature(b"tesT", &b64(SIG_TEXT), &good_key()));
        assert!(!verify_signature(b"", &b64(SIG_TEXT), &good_key()));
    }

    #[test]
    fn bad_input_is_rejected_without_a_panic() {
        let sig = b64(SIG_TEXT);
        let key = good_key();
        // Not base64, empty, not UTF-8, not minisign text.
        assert!(!verify_signature(b"test", "!!!", &key));
        assert!(!verify_signature(b"test", &sig, "!!!"));
        assert!(!verify_signature(b"test", "", &key));
        assert!(!verify_signature(b"test", &sig, ""));
        let not_utf8 = base64::engine::general_purpose::STANDARD.encode([0xff, 0xfe, 0xfd]);
        assert!(!verify_signature(b"test", &not_utf8, &key));
        assert!(!verify_signature(b"test", &sig, &not_utf8));
        assert!(!verify_signature(b"test", &b64("hello"), &key));
        assert!(!verify_signature(b"test", &sig, &b64("hello")));
        // The key and the signature swapped, and a signature from another key.
        assert!(!verify_signature(b"test", &key, &sig));
        let other = b64(
            "untrusted comment: minisign public key\nRWQ0000000000000000000000000000000000000000000000000000000000000\n",
        );
        assert!(!verify_signature(b"test", &sig, &other));
        // A damaged signature body.
        let damaged = SIG_TEXT.replace("RUQf6LRC", "RUQf6LRD");
        assert!(!verify_signature(b"test", &b64(&damaged), &key));
    }
}

#[cfg(test)]
mod overlay_tests {
    use super::*;

    /// The shipped overlay carries the owner's real public key (not the placeholder) and is a
    /// complete entry, so the plugin is registered in a release build.
    #[test]
    fn the_shipped_overlay_carries_the_owners_key() {
        let overlay: Value =
            serde_json::from_str(include_str!("../../tauri.updater.conf.json")).unwrap();
        let entry = &overlay["plugins"]["updater"];
        let key = entry["pubkey"].as_str().unwrap();
        assert!(!key.trim().is_empty());
        assert!(!key.contains(PUBKEY_PLACEHOLDER));
        assert!(config_complete(Some(entry)));
        let mut with_placeholder = entry.clone();
        with_placeholder["pubkey"] = Value::from(PUBKEY_PLACEHOLDER);
        assert!(!config_complete(Some(&with_placeholder)));
        assert_eq!(overlay["bundle"]["createUpdaterArtifacts"], true);
        assert_eq!(entry["windows"]["installMode"], "passive");
    }
}
