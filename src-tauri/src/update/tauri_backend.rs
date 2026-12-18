//! The real updater: `tauri-plugin-updater` on the Rust side only. The page gets no Tauri IPC.
//!
//! The plugin reads its endpoint, public key and Windows install mode from `plugins.updater` of the
//! Tauri config, which the build overlay `tauri.updater.conf.json` adds. A normal local build has
//! no such entry, and the plugin would then refuse to start, so it is registered only when
//! [`updater_config_enabled`] says the entry is complete and its key is not the placeholder.
//! Otherwise updates are "not supported" and nothing here ever runs.

use super::{Release, UpdateBackend};
use crate::media::BoxFut;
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

/// The backend used when updates are not supported: it never does any work.
pub struct Unsupported;

impl UpdateBackend for Unsupported {
    fn supported(&self) -> bool {
        false
    }
    fn check(&self) -> BoxFut<'_, Result<Option<Release>, ()>> {
        Box::pin(async { Err(()) })
    }
    fn install(&self) -> BoxFut<'_, bool> {
        Box::pin(async { false })
    }
}

struct Plugin {
    app: AppHandle,
    /// The update the last check found; installed as is, so nothing is fetched twice.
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
            });
            *self
                .found
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner) = update.map(Arc::new);
            Ok(release)
        })
    }

    fn install(&self) -> BoxFut<'_, bool> {
        Box::pin(async move {
            let update = self
                .found
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .clone();
            let Some(update) = update else {
                return false;
            };
            // The plugin verifies the signature against the configured key before it installs.
            if update.download_and_install(|_, _| {}, || {}).await.is_err() {
                return false;
            }
            // Windows hands over to the installer inside the call above; macOS restarts here.
            self.app.restart()
        })
    }
}

/// The updater for this app. `enabled` is [`updater_config_enabled`] of the app's config, which
/// is also what decided whether the plugin was registered.
pub fn platform_backend(app: AppHandle, enabled: bool) -> Arc<dyn UpdateBackend> {
    if enabled {
        Arc::new(Plugin {
            app,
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

    #[tokio::test]
    async fn the_unsupported_backend_does_nothing() {
        let b = Unsupported;
        assert!(!b.supported());
        assert!(b.check().await.is_err());
        assert!(!b.install().await);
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
