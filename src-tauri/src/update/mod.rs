//! In-app updates for the desktop app: the state the page reads, the one shared check and the one
//! install. The page never reaches GitHub; only this backend does, through the official updater
//! plugin (see `tauri_backend`), which accepts nothing that is not signed with the app's updater
//! key. Nothing about the user is sent, and no notes, address or key is ever logged.
//!
//! A check is single-flight: concurrent requests share one fetch, which runs as its own task so a
//! page that leaves does not strand the state in "checking". A second fetch is refused for 60 s
//! after the last one finished (success or failure) and the cached state answers instead. The
//! fetch has a 20 s limit. Offline or any failure is the quiet state "error".

mod notes;
mod tauri_backend;

pub use notes::{compare_versions, parse_notes, Entry};
#[cfg(test)]
pub use tauri_backend::Unsupported;
pub use tauri_backend::{platform_backend, updater_config_enabled};

use crate::media::BoxFut;
use crate::util::{json_opt_str, json_str, Clock};
use std::cmp::Ordering;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;
use tokio::sync::watch;

/// The least time between two fetches, in milliseconds.
const MIN_GAP_MS: u64 = 60_000;
/// How long one fetch may take.
const CHECK_TIMEOUT: Duration = Duration::from_secs(20);

/// What a successful check found: a version newer than the installed one and its notes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Release {
    pub version: String,
    pub notes: Option<String>,
}

/// The seam to the updater. The real one wraps `tauri-plugin-updater`; tests use a fake.
pub trait UpdateBackend: Send + Sync {
    /// Whether updates are configured (an updater config with a real public key).
    fn supported(&self) -> bool;
    /// One request to the release endpoint. `Ok(None)` means up to date.
    fn check(&self) -> BoxFut<'_, Result<Option<Release>, ()>>;
    /// Downloads, verifies and installs the release found by the last check, then restarts. It
    /// returns only when that failed (or the app did not restart).
    fn install(&self) -> BoxFut<'_, bool>;
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Phase {
    Idle,
    Checking,
    None,
    Available,
    Installing,
    Error,
}

impl Phase {
    fn name(self) -> &'static str {
        match self {
            Phase::Idle => "idle",
            Phase::Checking => "checking",
            Phase::None => "none",
            Phase::Available => "available",
            Phase::Installing => "installing",
            Phase::Error => "error",
        }
    }
}

struct State {
    phase: Phase,
    latest: Option<String>,
    entries: Vec<Entry>,
    /// When the last fetch finished (the clock's milliseconds).
    last_fetch: Option<u64>,
    /// Set while a fetch runs; callers wait on it.
    inflight: Option<watch::Receiver<bool>>,
}

pub struct UpdateService {
    backend: Arc<dyn UpdateBackend>,
    clock: Clock,
    current: &'static str,
    /// True when HomeBase started the app: an update may be found and shown, never installed.
    homebase: bool,
    state: Mutex<State>,
}

impl UpdateService {
    pub fn new(
        backend: Arc<dyn UpdateBackend>,
        clock: Clock,
        current: &'static str,
        homebase: bool,
    ) -> Arc<Self> {
        Arc::new(Self {
            backend,
            clock,
            current,
            homebase,
            state: Mutex::new(State {
                phase: Phase::Idle,
                latest: None,
                entries: Vec::new(),
                last_fetch: None,
                inflight: None,
            }),
        })
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub fn supported(&self) -> bool {
        self.backend.supported()
    }

    /// Whether this copy may install an update: supported, and not started by HomeBase.
    pub fn installable(&self) -> bool {
        self.supported() && !self.homebase
    }

    /// The cached state as JSON. Never starts a fetch.
    /// `{"supported":bool,"installable":bool,"state":"...","current":"x.y.z","latest":"x.y.z"|null,"entries":[...]}`
    pub fn body(&self) -> String {
        let supported = self.supported();
        let installable = self.installable();
        let state = self.lock();
        let (phase, latest, entries) = if supported {
            (
                state.phase,
                state.latest.as_deref(),
                state.entries.as_slice(),
            )
        } else {
            (Phase::Idle, None, &[][..])
        };
        let entries = entries
            .iter()
            .map(|e| {
                let groups = e
                    .groups
                    .iter()
                    .map(|g| {
                        let items = g.items.iter().map(|i| json_str(i)).collect::<Vec<_>>();
                        format!(
                            "{{\"title\":{},\"items\":[{}]}}",
                            json_str(&g.title),
                            items.join(",")
                        )
                    })
                    .collect::<Vec<_>>();
                format!(
                    "{{\"version\":{},\"date\":{},\"groups\":[{}]}}",
                    json_str(&e.version),
                    json_str(&e.date),
                    groups.join(",")
                )
            })
            .collect::<Vec<_>>();
        format!(
            "{{\"supported\":{supported},\"installable\":{installable},\"state\":{},\"current\":{},\"latest\":{},\"entries\":[{}]}}",
            json_str(phase.name()),
            json_str(self.current),
            json_opt_str(latest),
            entries.join(","),
        )
    }

    /// Runs the check, or joins the one running, or answers from the cache (a fetch finished under
    /// 60 s ago, an install is running, or updates are not supported). Returns the state JSON.
    pub async fn check(self: &Arc<Self>) -> String {
        if !self.supported() {
            return self.body();
        }
        let now = (self.clock)();
        let waiting = {
            let mut state = self.lock();
            let fresh = state
                .last_fetch
                .is_some_and(|at| now.saturating_sub(at) < MIN_GAP_MS);
            if state.phase == Phase::Installing || (fresh && state.inflight.is_none()) {
                None
            } else if let Some(rx) = state.inflight.clone() {
                Some(rx)
            } else {
                let (tx, rx) = watch::channel(false);
                state.inflight = Some(rx.clone());
                // A found update stays offered while it is looked up again.
                if state.phase != Phase::Available {
                    state.phase = Phase::Checking;
                }
                let service = Arc::clone(self);
                tokio::spawn(async move {
                    service.fetch().await;
                    let _ = tx.send(true);
                });
                Some(rx)
            }
        };
        if let Some(mut rx) = waiting {
            // Ends when the fetch task sends, or drops the sender.
            let _ = rx.wait_for(|done| *done).await;
        }
        self.body()
    }

    /// One fetch and the state it leads to.
    async fn fetch(&self) {
        let result = tokio::time::timeout(CHECK_TIMEOUT, self.backend.check()).await;
        let finished = (self.clock)();
        let mut state = self.lock();
        state.inflight = None;
        state.last_fetch = Some(finished);
        if state.phase == Phase::Installing {
            return;
        }
        match result {
            Ok(Ok(None)) => {
                state.phase = Phase::None;
                state.latest = None;
                state.entries = Vec::new();
            }
            Ok(Ok(Some(release))) => {
                let newer =
                    compare_versions(&release.version, self.current) == Some(Ordering::Greater);
                if newer {
                    state.entries = release
                        .notes
                        .as_deref()
                        .map(|n| parse_notes(n, self.current, &release.version))
                        .unwrap_or_default();
                    state.latest = Some(release.version);
                    state.phase = Phase::Available;
                } else {
                    // A version that is not a plain newer x.y.z is not offered.
                    state.phase = Phase::Error;
                    state.latest = None;
                    state.entries = Vec::new();
                }
            }
            Ok(Err(())) | Err(_) => {
                // Quiet: nothing about the answer or the address is kept.
                eprintln!("update: check failed");
                state.phase = Phase::Error;
                state.latest = None;
                state.entries = Vec::new();
            }
        }
    }

    /// Starts the install in the background when an update is available and none is installing.
    /// Returns whether it started. On failure the state goes back to "available".
    pub fn install(self: &Arc<Self>) -> bool {
        // Under HomeBase the app never installs or restarts itself; the user updates it outside.
        if !self.installable() {
            return false;
        }
        {
            let mut state = self.lock();
            if state.phase != Phase::Available {
                return false;
            }
            state.phase = Phase::Installing;
        }
        let service = Arc::clone(self);
        tokio::spawn(async move {
            // Only a failure returns here: a success restarts the app. Either way the offer
            // stays, so the page can try again.
            let _ = service.backend.install().await;
            eprintln!("update: install did not complete");
            let mut state = service.lock();
            if state.phase == Phase::Installing {
                state.phase = Phase::Available;
            }
        });
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering as AtomicOrdering};
    use tokio::sync::Notify;

    const NOTES: &str = "## [0.16.0] - 2027-01-02\n\n### Added\n\n- New.\n\n## [0.15.0] - 2026-12-15\n\n### Added\n\n- Old.\n";

    struct Fake {
        supported: bool,
        result: Mutex<Result<Option<Release>, ()>>,
        checks: AtomicUsize,
        installs: AtomicUsize,
        install_ok: bool,
        /// When set, a check waits for this before it answers.
        gate: Option<Arc<Notify>>,
        hang: bool,
    }

    impl Fake {
        fn new(result: Result<Option<Release>, ()>) -> Self {
            Fake {
                supported: true,
                result: Mutex::new(result),
                checks: AtomicUsize::new(0),
                installs: AtomicUsize::new(0),
                install_ok: false,
                gate: None,
                hang: false,
            }
        }
    }

    impl UpdateBackend for Fake {
        fn supported(&self) -> bool {
            self.supported
        }
        fn check(&self) -> BoxFut<'_, Result<Option<Release>, ()>> {
            self.checks.fetch_add(1, AtomicOrdering::SeqCst);
            Box::pin(async move {
                if self.hang {
                    std::future::pending::<()>().await;
                }
                if let Some(gate) = &self.gate {
                    gate.notified().await;
                }
                self.result.lock().unwrap().clone()
            })
        }
        fn install(&self) -> BoxFut<'_, bool> {
            self.installs.fetch_add(1, AtomicOrdering::SeqCst);
            let ok = self.install_ok;
            Box::pin(async move {
                if let Some(gate) = &self.gate {
                    gate.notified().await;
                }
                ok
            })
        }
    }

    fn release() -> Result<Option<Release>, ()> {
        Ok(Some(Release {
            version: "0.16.0".into(),
            notes: Some(NOTES.into()),
        }))
    }

    fn service(fake: Fake) -> (Arc<UpdateService>, Arc<Fake>, Arc<AtomicU64>) {
        let fake = Arc::new(fake);
        let now = Arc::new(AtomicU64::new(1_000_000));
        let clock: Clock = {
            let now = Arc::clone(&now);
            Arc::new(move || now.load(AtomicOrdering::SeqCst))
        };
        (
            UpdateService::new(fake.clone(), clock, "0.15.0", false),
            fake,
            now,
        )
    }

    fn json(body: &str) -> serde_json::Value {
        serde_json::from_str(body).unwrap()
    }

    #[tokio::test]
    async fn starts_idle_and_reading_never_fetches() {
        let (s, fake, _) = service(Fake::new(release()));
        let v = json(&s.body());
        assert_eq!(
            v,
            serde_json::json!({"supported":true,"installable":true,"state":"idle","current":"0.15.0","latest":null,"entries":[]})
        );
        s.body();
        assert_eq!(fake.checks.load(AtomicOrdering::SeqCst), 0);
    }

    #[tokio::test]
    async fn an_available_update_carries_the_filtered_entries() {
        let (s, _, _) = service(Fake::new(release()));
        let v = json(&s.check().await);
        assert_eq!(v["state"], "available");
        assert_eq!(v["latest"], "0.16.0");
        assert_eq!(
            v["entries"],
            serde_json::json!([{"version":"0.16.0","date":"2027-01-02","groups":[{"title":"Added","items":["New."]}]}])
        );
    }

    #[tokio::test]
    async fn up_to_date_and_failure_states() {
        let (s, _, _) = service(Fake::new(Ok(None)));
        let v = json(&s.check().await);
        assert_eq!(
            (v["state"].as_str(), v["latest"].is_null()),
            (Some("none"), true)
        );

        let (s, _, _) = service(Fake::new(Err(())));
        let v = json(&s.check().await);
        assert_eq!(v["state"], "error");
        assert_eq!(v["entries"], serde_json::json!([]));

        // A version that is not newer, or not plain x.y.z, is never offered.
        for version in ["0.15.0", "0.14.0", "0.16.0-rc.1", "v0.16.0"] {
            let (s, _, _) = service(Fake::new(Ok(Some(Release {
                version: version.into(),
                notes: None,
            }))));
            assert_eq!(json(&s.check().await)["state"], "error", "{version}");
        }
        // No notes still offers the update, with no entries.
        let (s, _, _) = service(Fake::new(Ok(Some(Release {
            version: "0.16.0".into(),
            notes: None,
        }))));
        let v = json(&s.check().await);
        assert_eq!(
            (v["state"].as_str(), v["entries"].clone()),
            (Some("available"), serde_json::json!([]))
        );
    }

    #[tokio::test]
    async fn a_second_check_within_a_minute_uses_the_cache() {
        let (s, fake, now) = service(Fake::new(release()));
        s.check().await;
        now.fetch_add(59_999, AtomicOrdering::SeqCst);
        let v = json(&s.check().await);
        assert_eq!(v["state"], "available");
        assert_eq!(fake.checks.load(AtomicOrdering::SeqCst), 1);
        now.fetch_add(1, AtomicOrdering::SeqCst);
        s.check().await;
        assert_eq!(fake.checks.load(AtomicOrdering::SeqCst), 2);
    }

    #[tokio::test]
    async fn a_failed_fetch_is_cached_too() {
        let (s, fake, _) = service(Fake::new(Err(())));
        s.check().await;
        s.check().await;
        assert_eq!(fake.checks.load(AtomicOrdering::SeqCst), 1);
    }

    #[tokio::test]
    async fn concurrent_checks_share_one_fetch() {
        let gate = Arc::new(Notify::new());
        let mut fake = Fake::new(release());
        fake.gate = Some(Arc::clone(&gate));
        let (s, fake, _) = service(fake);
        let a = tokio::spawn({
            let s = Arc::clone(&s);
            async move { s.check().await }
        });
        let b = tokio::spawn({
            let s = Arc::clone(&s);
            async move { s.check().await }
        });
        for _ in 0..20 {
            tokio::task::yield_now().await;
        }
        assert_eq!(json(&s.body())["state"], "checking");
        gate.notify_one();
        let (a, b) = (a.await.unwrap(), b.await.unwrap());
        assert_eq!(json(&a)["state"], "available");
        assert_eq!(a, b);
        assert_eq!(fake.checks.load(AtomicOrdering::SeqCst), 1);
    }

    #[tokio::test]
    async fn a_page_that_leaves_does_not_strand_the_check() {
        let gate = Arc::new(Notify::new());
        let mut fake = Fake::new(release());
        fake.gate = Some(Arc::clone(&gate));
        let (s, _, _) = service(fake);
        let first = tokio::spawn({
            let s = Arc::clone(&s);
            async move { s.check().await }
        });
        for _ in 0..20 {
            tokio::task::yield_now().await;
        }
        first.abort();
        gate.notify_one();
        for _ in 0..20 {
            tokio::task::yield_now().await;
        }
        assert_eq!(json(&s.body())["state"], "available");
    }

    #[tokio::test(start_paused = true)]
    async fn a_fetch_that_hangs_ends_as_error_after_20_seconds() {
        let mut fake = Fake::new(release());
        fake.hang = true;
        let (s, _, _) = service(fake);
        let body = s.check().await;
        assert_eq!(json(&body)["state"], "error");
    }

    #[tokio::test]
    async fn install_only_when_available() {
        let (s, fake, _) = service(Fake::new(Ok(None)));
        assert!(!s.install(), "idle");
        s.check().await;
        assert!(!s.install(), "none");
        assert_eq!(fake.installs.load(AtomicOrdering::SeqCst), 0);
    }

    #[tokio::test]
    async fn under_homebase_an_update_is_shown_but_never_installed() {
        let fake = Arc::new(Fake::new(release()));
        let clock: Clock = Arc::new(|| 1_000_000);
        let s = UpdateService::new(fake.clone(), clock, "0.15.0", true);
        assert!(!s.installable());
        assert_eq!(json(&s.body())["installable"], false);
        // Checking and showing still work.
        let v = json(&s.check().await);
        assert_eq!(
            (v["state"].as_str(), v["latest"].as_str()),
            (Some("available"), Some("0.16.0"))
        );
        assert_eq!(v["installable"], false);
        assert!(!s.install(), "refused under HomeBase");
        for _ in 0..20 {
            tokio::task::yield_now().await;
        }
        assert_eq!(fake.installs.load(AtomicOrdering::SeqCst), 0);
        assert_eq!(json(&s.body())["state"], "available");
    }

    #[tokio::test]
    async fn outside_homebase_a_supported_copy_is_installable() {
        let (s, _, _) = service(Fake::new(release()));
        assert!(s.installable());
        assert_eq!(json(&s.body())["installable"], true);
        s.check().await;
        assert!(s.install());
    }

    #[tokio::test]
    async fn install_runs_once_and_a_failure_returns_to_available() {
        let gate = Arc::new(Notify::new());
        let mut fake = Fake::new(release());
        fake.gate = Some(Arc::clone(&gate));
        let (s, fake, now) = service(fake);
        let check = tokio::spawn({
            let s = Arc::clone(&s);
            async move { s.check().await }
        });
        for _ in 0..20 {
            tokio::task::yield_now().await;
        }
        gate.notify_one();
        check.await.unwrap();

        assert!(s.install());
        assert!(!s.install(), "one in flight");
        for _ in 0..20 {
            tokio::task::yield_now().await;
        }
        assert_eq!(json(&s.body())["state"], "installing");
        // A check while installing is answered from the state, with no fetch.
        now.fetch_add(120_000, AtomicOrdering::SeqCst);
        assert_eq!(json(&s.check().await)["state"], "installing");
        assert_eq!(fake.checks.load(AtomicOrdering::SeqCst), 1);

        gate.notify_one();
        for _ in 0..20 {
            tokio::task::yield_now().await;
        }
        let v = json(&s.body());
        assert_eq!(
            (v["state"].as_str(), v["latest"].as_str()),
            (Some("available"), Some("0.16.0"))
        );
        assert_eq!(fake.installs.load(AtomicOrdering::SeqCst), 1);
        assert!(s.install(), "can be tried again");
    }

    #[tokio::test]
    async fn unsupported_reports_so_and_does_nothing() {
        let mut fake = Fake::new(release());
        fake.supported = false;
        let (s, fake, _) = service(fake);
        let expected = serde_json::json!({"supported":false,"installable":false,"state":"idle","current":"0.15.0","latest":null,"entries":[]});
        assert_eq!(json(&s.body()), expected);
        assert_eq!(json(&s.check().await), expected);
        assert!(!s.install());
        assert_eq!(fake.checks.load(AtomicOrdering::SeqCst), 0);
    }
}
