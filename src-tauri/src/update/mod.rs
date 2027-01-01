//! In-app updates for the desktop app: the state the page reads, the one shared check, the
//! download (now, or for the next start) and the install. The page never reaches GitHub; only this
//! backend does, through the official updater plugin (see `tauri_backend`), which accepts nothing
//! that is not signed with the app's updater key. Nothing about the user is sent, and no notes,
//! address or key is ever logged.
//!
//! A check is single-flight: concurrent requests share one fetch, which runs as its own task so a
//! page that leaves does not strand the state in "checking". A second fetch is refused for 60 s
//! after the last one finished (success or failure) and the cached state answers instead. The
//! fetch has a 20 s limit. Offline or any failure is the quiet state "error", except over an offered
//! update: that stays offered.
//!
//! Phases: `idle`, `checking`, `none`, `available`, then `downloading` (mode `now` or `next`),
//! `ready` (downloaded, in memory, mode `now`), `deferred` (saved to the app data directory for the
//! next start, mode `next`), `installing` and `error`. A check fetches from every phase but
//! `downloading`, `installing` and a `ready` update being saved. A `ready` or `deferred` update is
//! replaced (back to `available`) only by a release newer than it; it keeps its phase while the
//! fetch runs and on any other result. Download progress lives in two atomics, so a chunk takes no
//! lock.
//!
//! Under HomeBase the app never installs itself, with one exception: a *managed* run (HomeBase set
//! `HOMEBASE_DESKTOP_UPDATE=1` and gave a hub address and token, see `hub`). There "Update now"
//! saves and verifies the update, then asks HomeBase once, through its hub, to stop the app and
//! run it with `--install-update` (see `crate::install`). HomeBase answering 202 leaves the state
//! `installing` (the app is about to be stopped); any other outcome ends `deferred` with mode
//! `next`. The result is decided at the next start by comparing the running version with the saved
//! update.

mod hub;
mod notes;
pub mod store;
mod tauri_backend;

pub use hub::{managed_port, HubClient, LoopbackHub};
pub use notes::{bounded_notes, compare_versions, parse_notes, Entry};
#[cfg(test)]
pub use tauri_backend::Unsupported;
pub use tauri_backend::{
    platform_backend, updater_config_enabled, updater_pubkey, verify_signature,
};

use crate::media::BoxFut;
use crate::util::{json_opt_str, json_str, Clock};
use std::cmp::Ordering;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering as AtomicOrdering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;
use tokio::sync::watch;

/// The least time between two fetches, in milliseconds.
const MIN_GAP_MS: u64 = 60_000;
/// How long one fetch may take.
const CHECK_TIMEOUT: Duration = Duration::from_secs(20);
/// How long the start-up look at a saved update may wait for its check.
const APPLY_TIMEOUT: Duration = Duration::from_secs(15);

/// What a successful check found: a version newer than the installed one and its notes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Release {
    pub version: String,
    pub notes: Option<String>,
    /// The release signature (base64 of the minisign text), saved with a deferred update so
    /// install mode can verify the saved file without the network.
    pub signature: String,
}

/// Progress callback: bytes downloaded so far and the total, when the server said it.
pub type Progress<'a> = dyn Fn(u64, Option<u64>) + Send + Sync + 'a;

/// The seam to the updater. The real one wraps `tauri-plugin-updater`; tests use a fake.
pub trait UpdateBackend: Send + Sync {
    /// Whether updates are configured (an updater config with a real public key).
    fn supported(&self) -> bool;
    /// One request to the release endpoint. `Ok(None)` means up to date.
    fn check(&self) -> BoxFut<'_, Result<Option<Release>, ()>>;
    /// Takes the release the last check returned as the one to download, verify and install. Until
    /// then those keep using the one taken before, so a fetch cannot swap it under them.
    fn accept(&self);
    /// Downloads the accepted release and verifies its signature. Reports the bytes
    /// so far through `progress`.
    fn download<'a>(&'a self, progress: &'a Progress<'a>) -> BoxFut<'a, Result<Vec<u8>, ()>>;
    /// Whether `bytes` carry a valid signature, made with the app's updater key, for the accepted
    /// release.
    fn verify(&self, bytes: &[u8]) -> bool;
    /// Installs the verified installer, then restarts. It returns only when that failed (or the
    /// app did not restart).
    fn install(&self, bytes: Arc<Vec<u8>>) -> BoxFut<'_, bool>;
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Phase {
    Idle,
    Checking,
    None,
    Available,
    Downloading,
    Ready,
    Deferred,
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
            Phase::Downloading => "downloading",
            Phase::Ready => "ready",
            Phase::Deferred => "deferred",
            Phase::Installing => "installing",
            Phase::Error => "error",
        }
    }

    /// A downloaded update is held (in memory or on disk): only a newer release replaces it.
    fn is_held(self) -> bool {
        matches!(self, Phase::Ready | Phase::Deferred)
    }
}

/// When the download is meant to be installed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Mode {
    /// The person clicked "Update now": install as soon as it is ready.
    Now,
    /// "Update on next start": keep it on disk and install at the next launch.
    Next,
}

impl Mode {
    fn name(self) -> &'static str {
        match self {
            Mode::Now => "now",
            Mode::Next => "next",
        }
    }
}

/// The notes of the update that was just installed, until the page says it has seen them.
struct WhatsNew {
    from: String,
    entries: Vec<Entry>,
}

struct State {
    phase: Phase,
    latest: Option<String>,
    entries: Vec<Entry>,
    /// The raw notes of the release found (bounded); saved with a deferred update and the marker.
    raw_notes: Option<String>,
    mode: Option<Mode>,
    /// The release signature of the release found, saved beside a deferred update.
    signature: Option<String>,
    /// The verified installer of a `ready` update. A `deferred` one lives on disk only.
    bytes: Option<Arc<Vec<u8>>>,
    /// True while a ready update is being written to disk.
    saving: bool,
    whats_new: Option<WhatsNew>,
    /// When the last fetch finished (the clock's milliseconds).
    last_fetch: Option<u64>,
    /// Set while a fetch runs; callers wait on it.
    inflight: Option<watch::Receiver<bool>>,
    /// True once HomeBase accepted an install request this run (an accepted run never asks
    /// again; a refusal leaves it false so a later retry sends a new request).
    hub_requested: bool,
}

impl State {
    /// A download, a save or an install owns the state: a check answers from the cache and a
    /// finishing fetch leaves it alone.
    fn is_busy(&self) -> bool {
        matches!(self.phase, Phase::Downloading | Phase::Installing)
            || (self.phase == Phase::Ready && self.saving)
    }

    /// A check that ends with nothing to offer.
    fn withdraw(&mut self, phase: Phase) {
        self.phase = phase;
        self.latest = None;
        self.entries = Vec::new();
        self.raw_notes = None;
    }
}

pub struct UpdateService {
    backend: Arc<dyn UpdateBackend>,
    clock: Clock,
    current: &'static str,
    /// True when HomeBase started the app: an update may be found and shown, never installed
    /// by the app itself.
    homebase: bool,
    /// Set only on a managed HomeBase run: the way to ask HomeBase to install.
    hub: Option<Arc<dyn HubClient>>,
    /// `<app data>/update`: where a deferred update and the what's-new marker are kept.
    store: Option<PathBuf>,
    /// Bytes downloaded so far, and the total (0 when unknown). Written per chunk, read per body.
    done: AtomicU64,
    total: AtomicU64,
    state: Mutex<State>,
}

fn entries_json(entries: &[Entry]) -> String {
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
    entries.join(",")
}

impl UpdateService {
    /// `store` is the update folder in the app data directory; with `None` nothing is kept on disk
    /// (no deferred update, no what's-new). A marker there that targets this version is read now.
    #[cfg(test)]
    pub fn new(
        backend: Arc<dyn UpdateBackend>,
        clock: Clock,
        current: &'static str,
        homebase: bool,
        store: Option<PathBuf>,
    ) -> Arc<Self> {
        Self::with_hub(backend, clock, current, homebase, None, store)
    }

    /// As [`new`](Self::new), with the hub client of a managed HomeBase run (`None` otherwise; it
    /// counts only under `homebase`). A saved update that is not newer than `current` is the
    /// result of an install that took: its files are removed here.
    pub fn with_hub(
        backend: Arc<dyn UpdateBackend>,
        clock: Clock,
        current: &'static str,
        homebase: bool,
        hub: Option<Arc<dyn HubClient>>,
        store: Option<PathBuf>,
    ) -> Arc<Self> {
        if let Some(dir) = store.as_deref().filter(|_| backend.supported()) {
            clear_installed(dir, current);
        }
        let hub = hub.filter(|_| homebase);
        let whats_new = store
            .as_deref()
            .filter(|_| backend.supported())
            .and_then(|dir| store::take_whats_new(dir, current))
            .filter(|(from, _)| notes::parse_version(from).is_some())
            .map(|(from, notes)| WhatsNew {
                entries: parse_notes(&notes, &from, current),
                from,
            });
        Arc::new(Self {
            backend,
            clock,
            current,
            homebase,
            hub,
            store,
            done: AtomicU64::new(0),
            total: AtomicU64::new(0),
            state: Mutex::new(State {
                phase: Phase::Idle,
                latest: None,
                entries: Vec::new(),
                raw_notes: None,
                signature: None,
                mode: None,
                bytes: None,
                saving: false,
                whats_new,
                last_fetch: None,
                inflight: None,
                hub_requested: false,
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

    /// Whether this is a managed HomeBase run: HomeBase installs the update when asked.
    pub fn managed(&self) -> bool {
        self.homebase && self.hub.is_some()
    }

    /// Whether this copy may download and install an update: supported, and either not started by
    /// HomeBase or a managed run.
    pub fn installable(&self) -> bool {
        self.supported() && (!self.homebase || self.managed())
    }

    /// The cached state as JSON. Never starts a fetch.
    /// `{"supported":bool,"installable":bool,"state":"...","current":"x.y.z","latest":"x.y.z"|null,
    /// "entries":[...],"mode":"now"|"next"|null,"progress":{"done":N,"total":N|null}|null,
    /// "whatsNew":{"from":"x.y.z","entries":[...]}|null,"homebase":bool}`; `homebase` is true on a
    /// managed run.
    pub fn body(&self) -> String {
        let supported = self.supported();
        let installable = self.installable();
        let managed = self.managed();
        let state = self.lock();
        let (phase, latest, entries, mode, whats_new) = if supported {
            (
                state.phase,
                state.latest.as_deref(),
                state.entries.as_slice(),
                state.mode,
                state.whats_new.as_ref(),
            )
        } else {
            (Phase::Idle, None, &[][..], None, None)
        };
        let progress = if phase == Phase::Downloading {
            let done = self.done.load(AtomicOrdering::Relaxed);
            let total = self.total.load(AtomicOrdering::Relaxed);
            let total = if total == 0 {
                "null".to_string()
            } else {
                total.to_string()
            };
            format!("{{\"done\":{done},\"total\":{total}}}")
        } else {
            "null".to_string()
        };
        let whats_new = whats_new.map_or_else(
            || "null".to_string(),
            |w| {
                format!(
                    "{{\"from\":{},\"entries\":[{}]}}",
                    json_str(&w.from),
                    entries_json(&w.entries)
                )
            },
        );
        format!(
            "{{\"supported\":{supported},\"installable\":{installable},\"state\":{},\"current\":{},\"latest\":{},\"entries\":[{}],\"mode\":{},\"progress\":{progress},\"whatsNew\":{whats_new},\"homebase\":{managed}}}",
            json_str(phase.name()),
            json_str(self.current),
            json_opt_str(latest),
            entries_json(entries),
            json_opt_str(mode.map(Mode::name)),
        )
    }

    /// Runs the check, or joins the one running, or answers from the cache (a fetch finished under
    /// 60 s ago, a download, save or install owns the state, or updates are not supported).
    /// Returns the state JSON.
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
            if state.is_busy() || (fresh && state.inflight.is_none()) {
                None
            } else if let Some(rx) = state.inflight.clone() {
                Some(rx)
            } else {
                let (tx, rx) = watch::channel(false);
                state.inflight = Some(rx.clone());
                // A found or downloaded update stays shown while it is looked up again.
                if state.phase != Phase::Available && !state.phase.is_held() {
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
        // A download started while this fetch ran owns the state now.
        if state.is_busy() {
            return;
        }
        let result = result.unwrap_or(Err(()));
        if result.is_err() {
            // Quiet: nothing about the answer or the address is kept.
            eprintln!("update: check failed");
        }
        let held = state.phase.is_held();
        match result {
            Ok(Some(release)) if is_newer(&release.version, self.current) => {
                let offered = state.latest.as_deref().unwrap_or_default();
                if !held || is_newer(&release.version, offered) {
                    self.adopt(&mut state, release);
                }
            }
            // A held update stays, whatever else the answer was.
            _ if held => {}
            Ok(None) => state.withdraw(Phase::None),
            // A failure, or a version that is not a plain newer x.y.z: an offer stays, else error.
            _ if state.phase == Phase::Available => {}
            _ => state.withdraw(Phase::Error),
        }
    }

    /// Offers a fetched release, dropping any downloaded one. Called under the state lock, so what
    /// the backend downloads and verifies always matches the state.
    fn adopt(&self, state: &mut State, release: Release) {
        state.entries = release
            .notes
            .as_deref()
            .map(|n| parse_notes(n, self.current, &release.version))
            .unwrap_or_default();
        state.raw_notes = release
            .notes
            .as_deref()
            .map(|n| bounded_notes(n).to_owned());
        state.signature = Some(release.signature);
        state.latest = Some(release.version);
        state.phase = Phase::Available;
        state.mode = None;
        state.bytes = None;
        self.backend.accept();
    }

    /// "Update now": from `available`, downloads (mode now) and ends `ready`. Returns whether it
    /// started. On failure the state goes back to `available`.
    pub fn download(self: &Arc<Self>) -> bool {
        self.start_download(Mode::Now)
    }

    /// "Update on next start": from `available`, downloads (mode next) and saves the installer,
    /// ending `deferred`; from `ready`, saves the installer it holds. Returns whether it started.
    pub fn defer(self: &Arc<Self>) -> bool {
        if !self.installable() || self.store.is_none() {
            return false;
        }
        {
            let mut state = self.lock();
            if state.phase == Phase::Ready && !state.saving {
                state.saving = true;
                drop(state);
                let service = Arc::clone(self);
                tokio::spawn(async move { service.save_ready().await });
                return true;
            }
        }
        self.start_download(Mode::Next)
    }

    fn start_download(self: &Arc<Self>, mode: Mode) -> bool {
        // Under HomeBase the app never installs or restarts itself; the user updates it outside.
        if !self.installable() {
            return false;
        }
        {
            let mut state = self.lock();
            if state.phase != Phase::Available {
                return false;
            }
            state.phase = Phase::Downloading;
            state.mode = Some(mode);
            self.done.store(0, AtomicOrdering::Relaxed);
            self.total.store(0, AtomicOrdering::Relaxed);
        }
        let service = Arc::clone(self);
        tokio::spawn(async move {
            let progress = |done: u64, total: Option<u64>| {
                service.done.store(done, AtomicOrdering::Relaxed);
                service
                    .total
                    .store(total.unwrap_or(0), AtomicOrdering::Relaxed);
            };
            let result = service.backend.download(&progress).await;
            match result {
                Ok(bytes) => service.downloaded(bytes, mode).await,
                Err(()) => {
                    eprintln!("update: download failed");
                    service.back_to_available();
                }
            }
        });
        true
    }

    fn back_to_available(&self) {
        let mut state = self.lock();
        if state.phase == Phase::Downloading {
            state.phase = Phase::Available;
            state.mode = None;
        }
    }

    /// The download finished and verified: keep it in memory (now) or on disk (next).
    async fn downloaded(self: &Arc<Self>, bytes: Vec<u8>, mode: Mode) {
        match mode {
            Mode::Now => {
                let mut state = self.lock();
                if state.phase == Phase::Downloading {
                    state.bytes = Some(Arc::new(bytes));
                    state.phase = Phase::Ready;
                }
            }
            Mode::Next => {
                let saved = self.save(Arc::new(bytes)).await;
                let mut state = self.lock();
                if state.phase == Phase::Downloading {
                    if saved {
                        state.phase = Phase::Deferred;
                    } else {
                        eprintln!("update: could not save the update");
                        state.phase = Phase::Available;
                        state.mode = None;
                    }
                }
            }
        }
    }

    /// Writes the installer to the app data directory (off the async threads).
    async fn save(&self, bytes: Arc<Vec<u8>>) -> bool {
        let Some(dir) = self.store.clone() else {
            return false;
        };
        let (version, notes, signature) = {
            let state = self.lock();
            (
                state.latest.clone().unwrap_or_default(),
                state.raw_notes.clone().unwrap_or_default(),
                state.signature.clone().unwrap_or_default(),
            )
        };
        tokio::task::spawn_blocking(move || {
            store::save_pending(&dir, &version, &notes, &signature, &bytes)
        })
        .await
        .unwrap_or(false)
    }

    /// A `ready` update goes to disk and becomes `deferred`.
    async fn save_ready(self: &Arc<Self>) {
        let bytes = self.lock().bytes.clone();
        let saved = match bytes {
            Some(bytes) => self.save(bytes).await,
            None => false,
        };
        let mut state = self.lock();
        state.saving = false;
        if state.phase == Phase::Ready {
            if saved {
                state.phase = Phase::Deferred;
                state.mode = Some(Mode::Next);
                state.bytes = None;
            } else {
                eprintln!("update: could not save the update");
            }
        }
    }

    /// Installs a `ready` or `deferred` update in the background and restarts. Returns whether it
    /// started. On failure the state goes back to where it was.
    pub fn install(self: &Arc<Self>) -> bool {
        if !self.installable() {
            return false;
        }
        let (previous, bytes, version, notes) = {
            let mut state = self.lock();
            let previous = state.phase;
            if state.saving || !matches!(previous, Phase::Ready | Phase::Deferred) {
                return false;
            }
            state.phase = Phase::Installing;
            (
                previous,
                state.bytes.clone(),
                state.latest.clone().unwrap_or_default(),
                state.raw_notes.clone().unwrap_or_default(),
            )
        };
        let service = Arc::clone(self);
        tokio::spawn(async move {
            if service.managed() {
                service.install_managed(previous, bytes, &version).await;
                return;
            }
            // Only a failure returns here: a success restarts the app.
            let files_bad = service.run_install(bytes, &version, &notes).await;
            eprintln!("update: install did not complete");
            let mut state = service.lock();
            if state.phase == Phase::Installing {
                if files_bad {
                    // The saved file is gone or does not verify: offer the update again.
                    state.phase = Phase::Available;
                    state.mode = None;
                } else {
                    state.phase = previous;
                }
            }
        });
        true
    }

    /// The managed install: makes sure the update is saved, verifies the saved file and asks
    /// HomeBase to stop the app and run `--install-update`. HomeBase accepting (202) leaves the
    /// state `installing` and no second request is sent this run; anything else (a refusal, a
    /// timeout, no connection) ends `deferred` with mode `next`. A managed run does not apply a
    /// saved update at start, so the person retries with "Restart and update now", which sends a
    /// new request. The app does not install anything itself here.
    async fn install_managed(&self, previous: Phase, bytes: Option<Arc<Vec<u8>>>, version: &str) {
        let back_to = |phase: Phase, mode: Option<Mode>| {
            let mut state = self.lock();
            if state.phase == Phase::Installing {
                state.phase = phase;
                state.mode = mode;
                state.bytes = None;
            }
        };
        if let Some(bytes) = bytes {
            if !self.save(bytes).await {
                eprintln!("update: could not save the update");
                let mut state = self.lock();
                if state.phase == Phase::Installing {
                    state.phase = previous;
                }
                return;
            }
            // The copy on disk is the one that counts now.
            self.lock().bytes = None;
        }
        // The saved file is read back and verified; the bytes themselves are not needed here.
        if self.load_saved().await.is_none() {
            if let Some(dir) = self.store.clone() {
                let _ = tokio::task::spawn_blocking(move || store::clear_pending(&dir)).await;
            }
            back_to(Phase::Available, None);
            return;
        }
        let first = !self.lock().hub_requested;
        let accepted = match (&self.hub, first) {
            (Some(hub), true) => hub.request_update(version).await,
            _ => false,
        };
        if accepted {
            self.lock().hub_requested = true;
            // HomeBase stops the app next; the state stays `installing`.
            eprintln!("update: homebase request accepted");
        } else {
            eprintln!("update: homebase request refused");
            back_to(Phase::Deferred, Some(Mode::Next));
        }
    }

    /// Gets the installer (memory, or the verified saved file), writes the what's-new marker and
    /// installs. Returns only on failure: `true` when the saved file was unusable.
    async fn run_install(&self, bytes: Option<Arc<Vec<u8>>>, version: &str, notes: &str) -> bool {
        let bytes = match bytes {
            Some(bytes) => bytes,
            None => match self.load_saved().await {
                Some(bytes) => bytes,
                None => {
                    if let Some(dir) = self.store.clone() {
                        let _ =
                            tokio::task::spawn_blocking(move || store::clear_pending(&dir)).await;
                    }
                    return true;
                }
            },
        };
        self.install_bytes(bytes, version, notes).await;
        false
    }

    /// The saved installer, read and verified against the found update's signature.
    async fn load_saved(&self) -> Option<Arc<Vec<u8>>> {
        let dir = self.store.clone()?;
        let backend = Arc::clone(&self.backend);
        tokio::task::spawn_blocking(move || {
            let bytes = store::load_pending_bytes(&dir)?;
            backend.verify(&bytes).then(|| Arc::new(bytes))
        })
        .await
        .ok()
        .flatten()
    }

    /// Writes the marker, installs, and removes the marker again when the install returns.
    async fn install_bytes(&self, bytes: Arc<Vec<u8>>, version: &str, notes: &str) {
        if let Some(dir) = &self.store {
            let _ = store::write_whats_new(dir, self.current, version, notes);
        }
        let _ = self.backend.install(bytes).await;
        if let Some(dir) = &self.store {
            store::clear_whats_new(dir);
        }
    }

    /// The page has shown the what's-new dialog.
    pub fn seen(&self) {
        self.lock().whats_new = None;
    }

    /// At start, before the window: when an update was saved for the next start, looks for the
    /// release again (15 s at most) and, if it is the same version and the saved file verifies,
    /// installs it and restarts. A different version or a file that is gone or does not verify
    /// deletes the saved files; offline keeps them. Returns when the app should start normally.
    pub async fn apply_pending(self: &Arc<Self>) {
        // Never under HomeBase, managed or not: there the install is HomeBase's to run.
        let Some(dir) = self
            .store
            .clone()
            .filter(|_| self.installable() && !self.homebase)
        else {
            return;
        };
        let saved = {
            let dir = dir.clone();
            tokio::task::spawn_blocking(move || {
                store::has_pending(&dir).then(|| store::pending_version(&dir))
            })
            .await
            .ok()
            .flatten()
        };
        let Some(saved) = saved else {
            return;
        };
        let clear = || {
            let dir = dir.clone();
            async move {
                let _ = tokio::task::spawn_blocking(move || store::clear_pending(&dir)).await;
            }
        };
        // A record that cannot be read is no use: no look-up for it.
        let Some(saved) = saved else {
            clear().await;
            return;
        };
        if tokio::time::timeout(APPLY_TIMEOUT, self.check())
            .await
            .is_err()
        {
            return;
        }
        let (found, notes) = {
            let state = self.lock();
            match state.phase {
                // Offline or a bad answer: keep the files for another start.
                Phase::Error => return,
                Phase::Available => (state.latest.clone(), state.raw_notes.clone()),
                _ => (None, None),
            }
        };
        if found.as_deref() != Some(saved.as_str()) {
            clear().await;
            return;
        }
        let Some(bytes) = self.load_saved().await else {
            clear().await;
            return;
        };
        {
            let mut state = self.lock();
            if state.phase != Phase::Available {
                return;
            }
            state.phase = Phase::Installing;
            state.mode = Some(Mode::Next);
        }
        // The saved files go first, so a failed install is not retried at every start.
        clear().await;
        self.install_bytes(
            bytes,
            found.as_deref().unwrap_or_default(),
            notes.as_deref().unwrap_or_default(),
        )
        .await;
        eprintln!("update: install did not complete");
        let mut state = self.lock();
        if state.phase == Phase::Installing {
            state.phase = Phase::Available;
            state.mode = None;
        }
    }
}

/// Whether `version` is a plain `x.y.z` above `than`.
fn is_newer(version: &str, than: &str) -> bool {
    compare_versions(version, than) == Some(Ordering::Greater)
}

/// Removes the saved update (and the Windows installer copy) when it is not newer than the running
/// version: the install that was meant for it took. A newer one stays for the apply or the offer.
fn clear_installed(dir: &std::path::Path, current: &str) {
    if let Some(saved) = store::pending_version(dir) {
        if compare_versions(&saved, current) != Some(Ordering::Greater) {
            store::clear_pending(dir);
        }
    }
}

/// A fresh folder in the system temp dir, for tests of other modules (they remove it).
#[cfg(test)]
pub fn test_dir() -> PathBuf {
    store::tests::TempDir::new().into_path_keep()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering as AtomicOrdering};
    use store::tests::TempDir;
    use tokio::sync::Notify;

    const NOTES: &str = "## [0.16.0] - 2027-01-02\n\n### Added\n\n- New.\n\n## [0.15.0] - 2026-12-15\n\n### Added\n\n- Old.\n";

    struct Fake {
        supported: bool,
        result: Mutex<Result<Option<Release>, ()>>,
        checks: AtomicUsize,
        accepts: AtomicUsize,
        installs: AtomicUsize,
        /// When set, a check or an install waits for this before it answers.
        gate: Option<Arc<Notify>>,
        hang: bool,
        /// What a download returns, and a gate it waits on after reporting 10 bytes.
        download: Mutex<Result<Vec<u8>, ()>>,
        dl_gate: Option<Arc<Notify>>,
        dl_total: Option<u64>,
        downloads: AtomicUsize,
        verify_ok: bool,
        /// The bytes each install was given.
        installed: Mutex<Vec<Vec<u8>>>,
    }

    impl Fake {
        fn new(result: Result<Option<Release>, ()>) -> Self {
            Fake {
                supported: true,
                result: Mutex::new(result),
                checks: AtomicUsize::new(0),
                accepts: AtomicUsize::new(0),
                installs: AtomicUsize::new(0),
                gate: None,
                hang: false,
                download: Mutex::new(Ok(b"installer".to_vec())),
                dl_gate: None,
                dl_total: Some(100),
                downloads: AtomicUsize::new(0),
                verify_ok: true,
                installed: Mutex::new(Vec::new()),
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
        fn accept(&self) {
            self.accepts.fetch_add(1, AtomicOrdering::SeqCst);
        }
        fn download<'a>(&'a self, progress: &'a Progress<'a>) -> BoxFut<'a, Result<Vec<u8>, ()>> {
            self.downloads.fetch_add(1, AtomicOrdering::SeqCst);
            Box::pin(async move {
                progress(10, self.dl_total);
                if let Some(gate) = &self.dl_gate {
                    gate.notified().await;
                }
                self.download.lock().unwrap().clone()
            })
        }
        fn verify(&self, _bytes: &[u8]) -> bool {
            self.verify_ok
        }
        fn install(&self, bytes: Arc<Vec<u8>>) -> BoxFut<'_, bool> {
            self.installs.fetch_add(1, AtomicOrdering::SeqCst);
            self.installed.lock().unwrap().push((*bytes).clone());
            Box::pin(async move {
                if let Some(gate) = &self.gate {
                    gate.notified().await;
                }
                false
            })
        }
    }

    fn release() -> Result<Option<Release>, ()> {
        Ok(Some(Release {
            version: "0.16.0".into(),
            notes: Some(NOTES.into()),
            signature: "c2ln".into(),
        }))
    }

    fn clock_at(now: &Arc<AtomicU64>) -> Clock {
        let now = Arc::clone(now);
        Arc::new(move || now.load(AtomicOrdering::SeqCst))
    }

    fn service_in(
        fake: Fake,
        dir: Option<PathBuf>,
    ) -> (Arc<UpdateService>, Arc<Fake>, Arc<AtomicU64>) {
        let fake = Arc::new(fake);
        let now = Arc::new(AtomicU64::new(1_000_000));
        (
            UpdateService::new(fake.clone(), clock_at(&now), "0.15.0", false, dir),
            fake,
            now,
        )
    }

    fn service(fake: Fake) -> (Arc<UpdateService>, Arc<Fake>, Arc<AtomicU64>) {
        service_in(fake, None)
    }

    fn json(body: &str) -> serde_json::Value {
        serde_json::from_str(body).unwrap()
    }

    /// Waits (real time, up to 5 s) until the state is `want`; blocking file work runs on threads.
    async fn until(s: &Arc<UpdateService>, want: &str) -> serde_json::Value {
        for _ in 0..5000 {
            let v = json(&s.body());
            if v["state"] == want {
                return v;
            }
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
        panic!("never reached {want}: {}", s.body());
    }

    async fn settle() {
        for _ in 0..20 {
            tokio::task::yield_now().await;
        }
    }

    #[tokio::test]
    async fn starts_idle_and_reading_never_fetches() {
        let (s, fake, _) = service(Fake::new(release()));
        let v = json(&s.body());
        assert_eq!(
            v,
            serde_json::json!({"supported":true,"installable":true,"state":"idle","current":"0.15.0","latest":null,"entries":[],"mode":null,"progress":null,"whatsNew":null,"homebase":false})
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
        assert_eq!(v["mode"], serde_json::Value::Null);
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
                signature: "c2ln".into(),
            }))));
            assert_eq!(json(&s.check().await)["state"], "error", "{version}");
        }
        // No notes still offers the update, with no entries.
        let (s, _, _) = service(Fake::new(Ok(Some(Release {
            version: "0.16.0".into(),
            notes: None,
            signature: "c2ln".into(),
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
        settle().await;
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
        settle().await;
        first.abort();
        gate.notify_one();
        settle().await;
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
    async fn download_install_and_defer_need_the_right_phase() {
        let dir = TempDir::new();
        let (s, fake, _) = service_in(Fake::new(Ok(None)), Some(dir.0.clone()));
        assert!(!s.download(), "idle");
        assert!(!s.defer(), "idle");
        assert!(!s.install(), "idle");
        s.check().await;
        assert!(!s.download(), "none");
        assert!(!s.defer(), "none");
        assert!(!s.install(), "none");
        assert_eq!(fake.downloads.load(AtomicOrdering::SeqCst), 0);
        assert_eq!(fake.installs.load(AtomicOrdering::SeqCst), 0);

        // An available update cannot be installed before it is downloaded.
        let (s, fake, _) = service_in(Fake::new(release()), Some(dir.0.clone()));
        s.check().await;
        assert!(!s.install(), "available");
        assert_eq!(fake.installs.load(AtomicOrdering::SeqCst), 0);
    }

    #[tokio::test]
    async fn under_homebase_an_update_is_shown_but_never_downloaded_or_installed() {
        let dir = TempDir::new();
        let fake = Arc::new(Fake::new(release()));
        let clock: Clock = Arc::new(|| 1_000_000);
        let s = UpdateService::new(fake.clone(), clock, "0.15.0", true, Some(dir.0.clone()));
        assert!(!s.installable());
        assert_eq!(json(&s.body())["installable"], false);
        // Checking and showing still work.
        let v = json(&s.check().await);
        assert_eq!(
            (v["state"].as_str(), v["latest"].as_str()),
            (Some("available"), Some("0.16.0"))
        );
        assert_eq!(v["installable"], false);
        assert!(!s.download(), "refused under HomeBase");
        assert!(!s.defer(), "refused under HomeBase");
        assert!(!s.install(), "refused under HomeBase");
        settle().await;
        assert_eq!(fake.downloads.load(AtomicOrdering::SeqCst), 0);
        assert_eq!(fake.installs.load(AtomicOrdering::SeqCst), 0);
        assert_eq!(json(&s.body())["state"], "available");
    }

    #[tokio::test]
    async fn outside_homebase_a_supported_copy_is_installable() {
        let (s, _, _) = service(Fake::new(release()));
        assert!(s.installable());
        assert_eq!(json(&s.body())["installable"], true);
        s.check().await;
        assert!(s.download());
    }

    #[tokio::test]
    async fn a_download_reports_progress_and_ends_ready_with_mode_now() {
        let gate = Arc::new(Notify::new());
        let mut fake = Fake::new(release());
        fake.dl_gate = Some(Arc::clone(&gate));
        let (s, fake, _) = service(fake);
        s.check().await;
        assert!(s.download());
        assert!(!s.download(), "one download at a time");
        assert!(!s.defer(), "no store, and not available");
        settle().await;
        let v = json(&s.body());
        assert_eq!(v["state"], "downloading");
        assert_eq!(v["mode"], "now");
        assert_eq!(v["progress"], serde_json::json!({"done":10,"total":100}));
        assert_eq!(v["latest"], "0.16.0");

        gate.notify_one();
        let v = until(&s, "ready").await;
        assert_eq!(v["mode"], "now");
        assert_eq!(v["progress"], serde_json::Value::Null);
        assert_eq!(fake.downloads.load(AtomicOrdering::SeqCst), 1);
        assert_eq!(fake.installs.load(AtomicOrdering::SeqCst), 0, "not yet");
        assert!(!s.download(), "ready");
    }

    #[tokio::test]
    async fn an_unknown_total_is_null() {
        let gate = Arc::new(Notify::new());
        let mut fake = Fake::new(release());
        fake.dl_gate = Some(Arc::clone(&gate));
        fake.dl_total = None;
        let (s, _, _) = service(fake);
        s.check().await;
        s.download();
        settle().await;
        assert_eq!(
            json(&s.body())["progress"],
            serde_json::json!({"done":10,"total":null})
        );
        gate.notify_one();
        until(&s, "ready").await;
    }

    #[tokio::test]
    async fn a_failed_download_returns_to_available() {
        let mut fake = Fake::new(release());
        fake.download = Mutex::new(Err(()));
        let (s, _, _) = service(fake);
        s.check().await;
        assert!(s.download());
        let v = until(&s, "available").await;
        assert_eq!(v["mode"], serde_json::Value::Null);
        assert_eq!(v["progress"], serde_json::Value::Null);
        assert!(s.download(), "can be tried again");
    }

    #[tokio::test]
    async fn a_check_while_a_download_owns_the_state_fetches_nothing() {
        let gate = Arc::new(Notify::new());
        let mut fake = Fake::new(release());
        fake.dl_gate = Some(Arc::clone(&gate));
        let (s, fake, now) = service(fake);
        s.check().await;
        s.download();
        settle().await;
        now.fetch_add(120_000, AtomicOrdering::SeqCst);
        assert_eq!(json(&s.check().await)["state"], "downloading");
        assert_eq!(fake.checks.load(AtomicOrdering::SeqCst), 1);
        gate.notify_one();
        until(&s, "ready").await;
        // A downloaded update is looked up again, and the same version leaves it ready.
        assert_eq!(json(&s.check().await)["state"], "ready");
        assert_eq!(fake.checks.load(AtomicOrdering::SeqCst), 2);
        assert_eq!(fake.accepts.load(AtomicOrdering::SeqCst), 1);
    }

    #[tokio::test]
    async fn a_fetch_that_ends_after_a_download_started_leaves_it_alone() {
        let gate = Arc::new(Notify::new());
        let dl_gate = Arc::new(Notify::new());
        let mut fake = Fake::new(release());
        fake.gate = Some(Arc::clone(&gate));
        fake.dl_gate = Some(Arc::clone(&dl_gate));
        let (s, fake, now) = service(fake);
        let first = tokio::spawn({
            let s = Arc::clone(&s);
            async move { s.check().await }
        });
        settle().await;
        gate.notify_one();
        first.await.unwrap();
        // A second look-up of the offered update is in flight when the download starts.
        now.fetch_add(120_000, AtomicOrdering::SeqCst);
        let again = tokio::spawn({
            let s = Arc::clone(&s);
            async move { s.check().await }
        });
        settle().await;
        assert!(s.download());
        *fake.result.lock().unwrap() = Ok(None);
        gate.notify_one();
        again.await.unwrap();
        assert_eq!(json(&s.body())["state"], "downloading", "not clobbered");
        assert_eq!(fake.accepts.load(AtomicOrdering::SeqCst), 1);
        dl_gate.notify_one();
        until(&s, "ready").await;
    }

    #[tokio::test]
    async fn install_from_ready_runs_once_and_a_failure_returns_to_ready() {
        let gate = Arc::new(Notify::new());
        let mut fake = Fake::new(release());
        fake.gate = Some(Arc::clone(&gate));
        let (s, fake, _) = service(fake);
        let check = tokio::spawn({
            let s = Arc::clone(&s);
            async move { s.check().await }
        });
        settle().await;
        gate.notify_one();
        check.await.unwrap();
        assert!(s.download());
        until(&s, "ready").await;

        assert!(s.install());
        assert!(!s.install(), "one in flight");
        assert!(!s.download());
        settle().await;
        assert_eq!(json(&s.body())["state"], "installing");
        assert_eq!(
            fake.installed.lock().unwrap().as_slice(),
            &[b"installer".to_vec()]
        );

        gate.notify_one();
        let v = until(&s, "ready").await;
        assert_eq!(
            (
                v["state"].as_str(),
                v["latest"].as_str(),
                v["mode"].as_str()
            ),
            (Some("ready"), Some("0.16.0"), Some("now"))
        );
        assert_eq!(fake.installs.load(AtomicOrdering::SeqCst), 1);
        assert!(s.install(), "can be tried again");
    }

    #[tokio::test]
    async fn defer_from_available_downloads_then_saves_for_the_next_start() {
        let dir = TempDir::new();
        let gate = Arc::new(Notify::new());
        let mut fake = Fake::new(release());
        fake.dl_gate = Some(Arc::clone(&gate));
        let (s, fake, _) = service_in(fake, Some(dir.0.clone()));
        s.check().await;
        assert!(s.defer());
        settle().await;
        let v = json(&s.body());
        assert_eq!(
            (v["state"].as_str(), v["mode"].as_str()),
            (Some("downloading"), Some("next"))
        );
        assert_eq!(v["progress"]["done"], 10);
        gate.notify_one();
        let v = until(&s, "deferred").await;
        assert_eq!(v["mode"], "next");
        assert_eq!(v["latest"], "0.16.0");
        assert_eq!(store::pending_version(&dir.0).as_deref(), Some("0.16.0"));
        assert_eq!(
            store::load_pending_bytes(&dir.0),
            Some(b"installer".to_vec())
        );
        assert!(!s.defer(), "already deferred");
        assert!(!s.download(), "already deferred");
        assert_eq!(
            fake.installs.load(AtomicOrdering::SeqCst),
            0,
            "installs only at start"
        );
    }

    #[tokio::test]
    async fn defer_from_ready_saves_what_it_holds() {
        let dir = TempDir::new();
        let (s, fake, _) = service_in(Fake::new(release()), Some(dir.0.clone()));
        s.check().await;
        s.download();
        until(&s, "ready").await;
        assert!(s.defer());
        let v = until(&s, "deferred").await;
        assert_eq!(v["mode"], "next");
        assert_eq!(store::pending_version(&dir.0).as_deref(), Some("0.16.0"));
        // The installer was downloaded once, not again.
        assert_eq!(fake.downloads.load(AtomicOrdering::SeqCst), 1);
    }

    #[tokio::test]
    async fn defer_needs_a_folder_and_a_save_that_fails_returns_to_available() {
        let (s, _, _) = service(Fake::new(release()));
        s.check().await;
        assert!(!s.defer(), "no folder to keep it in");
        assert_eq!(json(&s.body())["state"], "available");

        // A folder that cannot be created (a file is in the way).
        let dir = TempDir::new();
        std::fs::write(&dir.0, b"x").unwrap();
        let (s, _, _) = service_in(Fake::new(release()), Some(dir.0.join("update")));
        s.check().await;
        assert!(s.defer());
        let v = until(&s, "available").await;
        assert_eq!(v["mode"], serde_json::Value::Null);
        let _ = std::fs::remove_file(&dir.0);
    }

    #[tokio::test]
    async fn install_from_deferred_reads_and_verifies_the_saved_file() {
        let dir = TempDir::new();
        let gate = Arc::new(Notify::new());
        let mut fake = Fake::new(release());
        fake.gate = Some(Arc::clone(&gate));
        let (s, fake, _) = service_in(fake, Some(dir.0.clone()));
        let check = tokio::spawn({
            let s = Arc::clone(&s);
            async move { s.check().await }
        });
        settle().await;
        gate.notify_one();
        check.await.unwrap();
        assert!(s.defer());
        until(&s, "deferred").await;

        assert!(s.install());
        assert_eq!(json(&s.body())["state"], "installing");
        for _ in 0..5000 {
            if fake.installs.load(AtomicOrdering::SeqCst) == 1 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
        assert_eq!(
            fake.installed.lock().unwrap().as_slice(),
            &[b"installer".to_vec()]
        );
        // The marker is written before the install starts.
        assert_eq!(
            store::take_whats_new(&dir.0, "0.16.0"),
            Some(("0.15.0".into(), NOTES.into()))
        );
        // A failed install returns to deferred, with the saved file still there.
        gate.notify_one();
        until(&s, "deferred").await;
        assert!(store::has_pending(&dir.0));
        assert!(
            !dir.0.join("whatsnew.json").exists(),
            "marker removed again"
        );
    }

    #[tokio::test]
    async fn a_saved_file_that_does_not_verify_is_deleted_and_the_update_offered_again() {
        let dir = TempDir::new();
        let mut fake = Fake::new(release());
        fake.verify_ok = false;
        let (s, fake, _) = service_in(fake, Some(dir.0.clone()));
        s.check().await;
        s.defer();
        until(&s, "deferred").await;
        assert!(s.install());
        let v = until(&s, "available").await;
        assert_eq!(v["mode"], serde_json::Value::Null);
        assert!(!store::has_pending(&dir.0));
        assert_eq!(
            fake.installs.load(AtomicOrdering::SeqCst),
            0,
            "never installed"
        );
    }

    #[tokio::test]
    async fn the_marker_becomes_whats_new_after_the_restart_and_seen_clears_it() {
        let dir = TempDir::new();
        assert!(store::write_whats_new(&dir.0, "0.15.0", "0.16.0", NOTES));
        let fake = Arc::new(Fake::new(Ok(None)));
        let now = Arc::new(AtomicU64::new(1));
        let s = UpdateService::new(
            fake.clone(),
            clock_at(&now),
            "0.16.0",
            false,
            Some(dir.0.clone()),
        );
        let v = json(&s.body());
        assert_eq!(v["whatsNew"]["from"], "0.15.0");
        assert_eq!(
            v["whatsNew"]["entries"],
            serde_json::json!([{"version":"0.16.0","date":"2027-01-02","groups":[{"title":"Added","items":["New."]}]}])
        );
        assert!(!dir.0.join("whatsnew.json").exists(), "read once");
        // It stays in the body until the page says it saw it.
        assert!(!json(&s.body())["whatsNew"].is_null());
        s.seen();
        assert!(json(&s.body())["whatsNew"].is_null());
    }

    #[tokio::test]
    async fn a_marker_for_another_version_or_a_bad_one_is_dropped() {
        let dir = TempDir::new();
        assert!(store::write_whats_new(&dir.0, "0.15.0", "0.17.0", NOTES));
        let (s, _, _) = service_in(Fake::new(Ok(None)), Some(dir.0.clone()));
        assert!(json(&s.body())["whatsNew"].is_null());
        assert!(!dir.0.join("whatsnew.json").exists());

        assert!(store::write_whats_new(
            &dir.0,
            "not a version",
            "0.15.0",
            NOTES
        ));
        let (s, _, _) = service_in(Fake::new(Ok(None)), Some(dir.0.clone()));
        assert!(json(&s.body())["whatsNew"].is_null());
    }

    #[tokio::test]
    async fn unsupported_reports_so_and_does_nothing() {
        let mut fake = Fake::new(release());
        fake.supported = false;
        let (s, fake, _) = service(fake);
        let expected = serde_json::json!({"supported":false,"installable":false,"state":"idle","current":"0.15.0","latest":null,"entries":[],"mode":null,"progress":null,"whatsNew":null,"homebase":false});
        assert_eq!(json(&s.body()), expected);
        assert_eq!(json(&s.check().await), expected);
        assert!(!s.download());
        assert!(!s.defer());
        assert!(!s.install());
        assert_eq!(fake.checks.load(AtomicOrdering::SeqCst), 0);
    }

    // ---- a newer release after one was found ----

    const NEWER_NOTES: &str = "## [0.17.0] - 2027-01-09\n\n### Fixed\n\n- Newest.\n\n## [0.16.0] - 2027-01-02\n\n### Added\n\n- New.\n";

    fn release_of(version: &str) -> Result<Option<Release>, ()> {
        Ok(Some(Release {
            version: version.into(),
            notes: Some(NEWER_NOTES.into()),
            signature: "bmV3".into(),
        }))
    }

    /// Publishes `result` and checks after the 60 s gap.
    async fn check_later(
        s: &Arc<UpdateService>,
        fake: &Fake,
        now: &Arc<AtomicU64>,
        result: Result<Option<Release>, ()>,
    ) -> serde_json::Value {
        *fake.result.lock().unwrap() = result;
        now.fetch_add(MIN_GAP_MS, AtomicOrdering::SeqCst);
        json(&s.check().await)
    }

    fn versions(v: &serde_json::Value) -> Vec<&str> {
        let entries = v["entries"].as_array().unwrap();
        entries
            .iter()
            .map(|e| e["version"].as_str().unwrap())
            .collect()
    }

    /// A service with 0.16.0 taken as far as `phase`.
    async fn held_at(
        phase: &str,
        dir: &TempDir,
    ) -> (Arc<UpdateService>, Arc<Fake>, Arc<AtomicU64>) {
        let (s, fake, now) = service_in(Fake::new(release()), Some(dir.0.clone()));
        s.check().await;
        match phase {
            "ready" => assert!(s.download()),
            "deferred" => assert!(s.defer()),
            _ => {}
        }
        until(&s, phase).await;
        (s, fake, now)
    }

    #[tokio::test]
    async fn a_newer_release_replaces_an_available_ready_or_deferred_one() {
        for phase in ["available", "ready", "deferred"] {
            let dir = TempDir::new();
            let (s, fake, now) = held_at(phase, &dir).await;
            let v = check_later(&s, &fake, &now, release_of("0.17.0")).await;
            assert_eq!(v["state"], "available", "{phase}");
            assert_eq!(v["latest"], "0.17.0", "{phase}");
            assert_eq!(v["mode"], serde_json::Value::Null, "{phase}");
            assert_eq!(versions(&v), ["0.17.0", "0.16.0"], "{phase}");
            assert_eq!(fake.accepts.load(AtomicOrdering::SeqCst), 2, "{phase}");
            assert!(!s.install(), "the old download is dropped: {phase}");
            assert!(s.download(), "{phase}");
            until(&s, "ready").await;
        }
    }

    #[tokio::test]
    async fn the_same_version_none_or_a_failure_leaves_a_downloaded_update_alone() {
        for phase in ["ready", "deferred"] {
            let dir = TempDir::new();
            let (s, fake, now) = held_at(phase, &dir).await;
            let before = json(&s.body());
            for result in [release(), release_of("0.15.5"), Ok(None), Err(())] {
                let checks = fake.checks.load(AtomicOrdering::SeqCst);
                let v = check_later(&s, &fake, &now, result).await;
                assert_eq!(v, before, "{phase}");
                assert_eq!(fake.checks.load(AtomicOrdering::SeqCst), checks + 1);
            }
            assert_eq!(fake.accepts.load(AtomicOrdering::SeqCst), 1, "{phase}");
            assert!(s.install(), "{phase}");
        }
    }

    #[tokio::test]
    async fn a_downloaded_update_stays_shown_while_it_is_looked_up_again() {
        let gate = Arc::new(Notify::new());
        let mut fake = Fake::new(release());
        fake.gate = Some(Arc::clone(&gate));
        let (s, _, now) = service(fake);
        gate.notify_one();
        s.check().await;
        s.download();
        until(&s, "ready").await;
        now.fetch_add(MIN_GAP_MS, AtomicOrdering::SeqCst);
        let again = tokio::spawn({
            let s = Arc::clone(&s);
            async move { s.check().await }
        });
        settle().await;
        assert_eq!(json(&s.body())["state"], "ready");
        gate.notify_one();
        again.await.unwrap();
    }

    #[tokio::test]
    async fn a_failed_second_look_keeps_the_offer() {
        let (s, fake, now) = service(Fake::new(release()));
        s.check().await;
        let before = json(&s.body());
        for result in [Err(()), release_of("0.15.0"), release_of("0.17.0-rc.1")] {
            assert_eq!(check_later(&s, &fake, &now, result).await, before);
        }
        assert_eq!(fake.accepts.load(AtomicOrdering::SeqCst), 1);
        // The release being gone is an answer, not a failure.
        let v = check_later(&s, &fake, &now, Ok(None)).await;
        assert_eq!(v["state"], "none");
    }

    #[tokio::test]
    async fn a_fetch_that_ends_during_an_install_is_not_accepted() {
        let gate = Arc::new(Notify::new());
        let mut fake = Fake::new(release());
        fake.gate = Some(Arc::clone(&gate));
        let (s, fake, now) = service(fake);
        gate.notify_one();
        s.check().await;
        s.download();
        until(&s, "ready").await;
        *fake.result.lock().unwrap() = release_of("0.17.0");
        now.fetch_add(MIN_GAP_MS, AtomicOrdering::SeqCst);
        let again = tokio::spawn({
            let s = Arc::clone(&s);
            async move { s.check().await }
        });
        settle().await;
        assert!(s.install());
        // The check was first in line for the gate, the install second.
        gate.notify_one();
        again.await.unwrap();
        assert_eq!(json(&s.body())["state"], "installing");
        assert_eq!(json(&s.body())["latest"], "0.16.0");
        assert_eq!(fake.accepts.load(AtomicOrdering::SeqCst), 1);
        gate.notify_one();
        until(&s, "ready").await;
    }

    // ---- the start-up look at a saved update ----

    async fn saved(dir: &TempDir, version: &str) {
        assert!(store::save_pending(
            &dir.0,
            version,
            NOTES,
            "c2ln",
            b"saved installer"
        ));
    }

    #[tokio::test]
    async fn at_start_a_saved_update_of_the_found_version_is_installed() {
        let dir = TempDir::new();
        saved(&dir, "0.16.0").await;
        let (s, fake, _) = service_in(Fake::new(release()), Some(dir.0.clone()));
        s.apply_pending().await;
        assert_eq!(
            fake.installed.lock().unwrap().as_slice(),
            &[b"saved installer".to_vec()]
        );
        assert!(!store::has_pending(&dir.0), "deleted before the install");
        // The marker for the next start was written (the fake install returns, so it is removed
        // again; a real install restarts and leaves it).
        assert!(!dir.0.join("whatsnew.json").exists());
        // The fake returned, so the app starts normally and offers the update again.
        assert_eq!(json(&s.body())["state"], "available");
    }

    #[tokio::test]
    async fn at_start_the_marker_is_there_while_the_install_runs() {
        let dir = TempDir::new();
        saved(&dir, "0.16.0").await;
        let gate = Arc::new(Notify::new());
        let mut fake = Fake::new(release());
        fake.gate = Some(Arc::clone(&gate));
        let (s, _, _) = service_in(fake, Some(dir.0.clone()));
        let run = tokio::spawn({
            let s = Arc::clone(&s);
            async move { s.apply_pending().await }
        });
        // The fake's check also waits on the gate.
        settle().await;
        gate.notify_one();
        for _ in 0..5000 {
            if dir.0.join("whatsnew.json").exists() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
        assert_eq!(
            store::take_whats_new(&dir.0, "0.16.0"),
            Some(("0.15.0".into(), NOTES.into()))
        );
        assert_eq!(json(&s.body())["state"], "installing");
        run.abort();
    }

    #[tokio::test]
    async fn at_start_another_version_deletes_the_saved_files() {
        let dir = TempDir::new();
        saved(&dir, "0.15.5").await;
        let (s, fake, _) = service_in(Fake::new(release()), Some(dir.0.clone()));
        s.apply_pending().await;
        assert!(!store::has_pending(&dir.0));
        assert_eq!(fake.installs.load(AtomicOrdering::SeqCst), 0);
        // The check it made is shown to the page.
        assert_eq!(json(&s.body())["state"], "available");
    }

    #[tokio::test]
    async fn at_start_up_to_date_deletes_the_saved_files() {
        let dir = TempDir::new();
        saved(&dir, "0.16.0").await;
        let (s, fake, _) = service_in(Fake::new(Ok(None)), Some(dir.0.clone()));
        s.apply_pending().await;
        assert!(!store::has_pending(&dir.0));
        assert_eq!(fake.installs.load(AtomicOrdering::SeqCst), 0);
    }

    #[tokio::test]
    async fn at_start_a_bad_signature_or_unreadable_file_deletes_the_saved_files() {
        let dir = TempDir::new();
        saved(&dir, "0.16.0").await;
        let mut fake = Fake::new(release());
        fake.verify_ok = false;
        let (s, fake, _) = service_in(fake, Some(dir.0.clone()));
        s.apply_pending().await;
        assert!(!store::has_pending(&dir.0));
        assert_eq!(fake.installs.load(AtomicOrdering::SeqCst), 0);

        // The installer file is gone, only the json is left.
        saved(&dir, "0.16.0").await;
        std::fs::remove_file(dir.0.join("pending.bin")).unwrap();
        let (s, fake, _) = service_in(Fake::new(release()), Some(dir.0.clone()));
        s.apply_pending().await;
        assert!(!store::has_pending(&dir.0));
        assert_eq!(fake.installs.load(AtomicOrdering::SeqCst), 0);

        // The json is unreadable.
        saved(&dir, "0.16.0").await;
        std::fs::write(dir.0.join("pending.json"), b"nope").unwrap();
        let (s, fake, _) = service_in(Fake::new(release()), Some(dir.0.clone()));
        s.apply_pending().await;
        assert!(!store::has_pending(&dir.0));
        assert_eq!(
            fake.checks.load(AtomicOrdering::SeqCst),
            0,
            "no look-up for a bad record"
        );
    }

    #[tokio::test]
    async fn at_start_offline_keeps_the_saved_files_and_starts_idle_or_errored() {
        let dir = TempDir::new();
        saved(&dir, "0.16.0").await;
        let (s, fake, _) = service_in(Fake::new(Err(())), Some(dir.0.clone()));
        s.apply_pending().await;
        assert!(store::has_pending(&dir.0));
        assert_eq!(fake.installs.load(AtomicOrdering::SeqCst), 0);
    }

    #[tokio::test(start_paused = true)]
    async fn at_start_a_check_that_hangs_gives_up_after_15_seconds_and_keeps_the_files() {
        let dir = TempDir::new();
        saved(&dir, "0.16.0").await;
        let mut fake = Fake::new(release());
        fake.hang = true;
        let (s, fake, _) = service_in(fake, Some(dir.0.clone()));
        s.apply_pending().await;
        assert!(store::has_pending(&dir.0));
        assert_eq!(fake.installs.load(AtomicOrdering::SeqCst), 0);
    }

    #[tokio::test]
    async fn at_start_nothing_saved_means_no_look_up_and_homebase_never_installs() {
        let dir = TempDir::new();
        let (s, fake, _) = service_in(Fake::new(release()), Some(dir.0.clone()));
        s.apply_pending().await;
        assert_eq!(fake.checks.load(AtomicOrdering::SeqCst), 0);

        saved(&dir, "0.16.0").await;
        let fake = Arc::new(Fake::new(release()));
        let clock: Clock = Arc::new(|| 1_000_000);
        let s = UpdateService::new(fake.clone(), clock, "0.15.0", true, Some(dir.0.clone()));
        s.apply_pending().await;
        assert_eq!(fake.checks.load(AtomicOrdering::SeqCst), 0);
        assert_eq!(fake.installs.load(AtomicOrdering::SeqCst), 0);
        assert!(store::has_pending(&dir.0), "HomeBase leaves it alone");
    }

    // ---- managed HomeBase runs ----

    type OnDisk = (Option<String>, Option<Vec<u8>>);

    /// A hub that records the versions asked for and what was on disk at that moment.
    struct FakeHub {
        accept: AtomicBool,
        requests: Mutex<Vec<String>>,
        /// `(signature saved in pending.json, pending.bin bytes)` seen at each request.
        on_disk: Mutex<Vec<OnDisk>>,
        dir: Option<PathBuf>,
    }

    impl FakeHub {
        fn new(accept: bool, dir: Option<PathBuf>) -> Arc<Self> {
            Arc::new(FakeHub {
                accept: AtomicBool::new(accept),
                requests: Mutex::new(Vec::new()),
                on_disk: Mutex::new(Vec::new()),
                dir,
            })
        }
        fn count(&self) -> usize {
            self.requests.lock().unwrap().len()
        }
        fn set_accept(&self, accept: bool) {
            self.accept.store(accept, AtomicOrdering::SeqCst);
        }
    }

    impl HubClient for FakeHub {
        fn request_update(&self, version: &str) -> BoxFut<'_, bool> {
            self.requests.lock().unwrap().push(version.to_owned());
            if let Some(dir) = &self.dir {
                self.on_disk.lock().unwrap().push((
                    store::load_pending(dir).map(|p| p.signature),
                    store::load_pending_bytes(dir),
                ));
            }
            let accept = self.accept.load(AtomicOrdering::SeqCst);
            Box::pin(async move { accept })
        }
    }

    fn managed_in(
        fake: Fake,
        hub: &Arc<FakeHub>,
        dir: Option<PathBuf>,
    ) -> (Arc<UpdateService>, Arc<Fake>) {
        let fake = Arc::new(fake);
        let now = Arc::new(AtomicU64::new(1_000_000));
        let hub: Arc<dyn HubClient> = hub.clone();
        (
            UpdateService::with_hub(fake.clone(), clock_at(&now), "0.15.0", true, Some(hub), dir),
            fake,
        )
    }

    #[tokio::test]
    async fn managed_is_installable_and_says_so_while_plain_homebase_is_not() {
        let hub = FakeHub::new(true, None);
        let (s, _) = managed_in(Fake::new(release()), &hub, None);
        assert!(s.managed() && s.installable());
        let v = json(&s.body());
        assert_eq!(
            (v["installable"].clone(), v["homebase"].clone()),
            (true.into(), true.into())
        );

        // HomeBase without a hub client (the flag is off): today's behaviour.
        let fake = Arc::new(Fake::new(release()));
        let clock: Clock = Arc::new(|| 1_000_000);
        let plain = UpdateService::with_hub(fake, clock, "0.15.0", true, None, None);
        assert!(!plain.managed() && !plain.installable());
        let v = json(&plain.body());
        assert_eq!(
            (v["installable"].clone(), v["homebase"].clone()),
            (false.into(), false.into())
        );

        // A hub client without HomeBase is ignored.
        let fake = Arc::new(Fake::new(release()));
        let clock: Clock = Arc::new(|| 1_000_000);
        let hub2: Arc<dyn HubClient> = FakeHub::new(true, None);
        let off = UpdateService::with_hub(fake, clock, "0.15.0", false, Some(hub2), None);
        assert!(!off.managed() && off.installable());
        assert_eq!(json(&off.body())["homebase"], false);

        // Managed but updates not supported: nothing is installable.
        let mut fake = Fake::new(release());
        fake.supported = false;
        let (s, _) = managed_in(fake, &hub, None);
        assert!(!s.installable());
    }

    #[tokio::test]
    async fn managed_update_now_saves_verifies_and_asks_homebase_once() {
        let dir = TempDir::new();
        let hub = FakeHub::new(true, Some(dir.0.clone()));
        let (s, fake) = managed_in(Fake::new(release()), &hub, Some(dir.0.clone()));
        s.check().await;
        assert!(s.download());
        until(&s, "ready").await;
        assert!(!store::has_pending(&dir.0), "not saved before the click");

        assert!(s.install());
        for _ in 0..5000 {
            if hub.count() == 1 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
        assert_eq!(hub.requests.lock().unwrap().as_slice(), ["0.16.0"]);
        // The update was on disk, with its signature, when HomeBase was asked.
        assert_eq!(
            hub.on_disk.lock().unwrap().as_slice(),
            [(Some("c2ln".to_string()), Some(b"installer".to_vec()))]
        );
        settle().await;
        // 202: stays installing; the app does not install or restart itself.
        let v = json(&s.body());
        assert_eq!(v["state"], "installing");
        assert_eq!(fake.installs.load(AtomicOrdering::SeqCst), 0);
        assert!(store::has_pending(&dir.0), "kept for the install mode");
        assert!(
            !dir.0.join("whatsnew.json").exists(),
            "install mode writes it"
        );
        assert!(!s.install(), "one in flight");
        assert_eq!(hub.count(), 1);
    }

    #[tokio::test]
    async fn managed_update_now_from_deferred_asks_homebase_with_the_saved_file() {
        let dir = TempDir::new();
        let hub = FakeHub::new(true, Some(dir.0.clone()));
        let (s, fake) = managed_in(Fake::new(release()), &hub, Some(dir.0.clone()));
        s.check().await;
        assert!(s.defer(), "defer works as outside HomeBase");
        until(&s, "deferred").await;
        assert!(s.install());
        for _ in 0..5000 {
            if hub.count() == 1 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
        assert_eq!(hub.count(), 1);
        settle().await;
        assert_eq!(json(&s.body())["state"], "installing");
        assert_eq!(
            fake.downloads.load(AtomicOrdering::SeqCst),
            1,
            "not downloaded again"
        );
    }

    #[tokio::test]
    async fn a_refusal_ends_deferred_and_a_retry_sends_a_new_request() {
        let dir = TempDir::new();
        let hub = FakeHub::new(false, Some(dir.0.clone()));
        let (s, fake) = managed_in(Fake::new(release()), &hub, Some(dir.0.clone()));
        s.check().await;
        s.download();
        until(&s, "ready").await;
        assert!(s.install());
        let v = until(&s, "deferred").await;
        assert_eq!(v["mode"], "next");
        assert_eq!(v["latest"], "0.16.0");
        assert_eq!(hub.count(), 1);
        assert_eq!(store::pending_version(&dir.0).as_deref(), Some("0.16.0"));
        assert_eq!(fake.installs.load(AtomicOrdering::SeqCst), 0);

        // A refusal again: still deferred, and each retry sends its own request.
        assert!(s.install());
        until(&s, "deferred").await;
        settle().await;
        assert_eq!(hub.count(), 2, "a refusal does not use up the request");

        // HomeBase now says 202: the state stays installing.
        hub.set_accept(true);
        assert!(s.install());
        for _ in 0..5000 {
            if hub.count() == 3 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
        settle().await;
        assert_eq!(hub.count(), 3);
        assert_eq!(json(&s.body())["state"], "installing");
        assert!(store::has_pending(&dir.0));
    }

    #[tokio::test]
    async fn after_an_accepted_request_no_second_request_is_sent() {
        let dir = TempDir::new();
        let hub = FakeHub::new(true, Some(dir.0.clone()));
        let (s, _) = managed_in(Fake::new(release()), &hub, Some(dir.0.clone()));
        s.check().await;
        s.download();
        until(&s, "ready").await;
        assert!(s.install());
        for _ in 0..5000 {
            if hub.count() == 1 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
        settle().await;
        assert_eq!(json(&s.body())["state"], "installing");
        assert!(!s.install(), "one in flight");
        assert_eq!(hub.count(), 1, "the second request was not sent");
    }

    #[tokio::test]
    async fn a_file_that_does_not_verify_is_never_offered_to_homebase() {
        let dir = TempDir::new();
        let hub = FakeHub::new(true, None);
        let mut fake = Fake::new(release());
        fake.verify_ok = false;
        let (s, fake) = managed_in(fake, &hub, Some(dir.0.clone()));
        s.check().await;
        s.defer();
        until(&s, "deferred").await;
        assert!(s.install());
        let v = until(&s, "available").await;
        assert_eq!(v["mode"], serde_json::Value::Null);
        assert_eq!(hub.count(), 0);
        assert!(!store::has_pending(&dir.0));
        assert_eq!(fake.installs.load(AtomicOrdering::SeqCst), 0);
    }

    #[tokio::test]
    async fn a_ready_update_that_cannot_be_saved_goes_back_to_ready_without_a_request() {
        let dir = TempDir::new();
        std::fs::write(&dir.0, b"x").unwrap();
        let hub = FakeHub::new(true, None);
        let (s, _) = managed_in(Fake::new(release()), &hub, Some(dir.0.join("update")));
        s.check().await;
        s.download();
        until(&s, "ready").await;
        assert!(s.install());
        until(&s, "ready").await;
        assert_eq!(hub.count(), 0);
        let _ = std::fs::remove_file(&dir.0);
    }

    #[tokio::test]
    async fn a_managed_run_never_applies_a_saved_update_itself() {
        let dir = TempDir::new();
        saved(&dir, "0.16.0").await;
        let hub = FakeHub::new(true, None);
        let (s, fake) = managed_in(Fake::new(release()), &hub, Some(dir.0.clone()));
        s.apply_pending().await;
        assert_eq!(fake.checks.load(AtomicOrdering::SeqCst), 0);
        assert_eq!(fake.installs.load(AtomicOrdering::SeqCst), 0);
        assert_eq!(hub.count(), 0);
        assert!(store::has_pending(&dir.0));
        assert_eq!(
            json(&s.body())["state"],
            "idle",
            "the daily check offers it again"
        );
    }

    #[tokio::test]
    async fn plain_homebase_still_refuses_install_with_a_saved_update() {
        let dir = TempDir::new();
        saved(&dir, "0.16.0").await;
        let fake = Arc::new(Fake::new(release()));
        let clock: Clock = Arc::new(|| 1_000_000);
        let s = UpdateService::with_hub(
            fake.clone(),
            clock,
            "0.15.0",
            true,
            None,
            Some(dir.0.clone()),
        );
        s.check().await;
        assert!(!s.download() && !s.defer() && !s.install());
    }

    // ---- the next start after an install ----

    #[tokio::test]
    async fn a_saved_update_that_is_not_newer_than_the_running_version_is_removed_at_start() {
        for (saved_version, removed) in [("0.15.0", true), ("0.14.0", true), ("0.16.0", false)] {
            for homebase in [false, true] {
                let dir = TempDir::new();
                assert!(store::save_pending(
                    &dir.0,
                    saved_version,
                    NOTES,
                    "c2ln",
                    b"x"
                ));
                std::fs::write(dir.0.join("install.exe"), b"x").unwrap();
                let fake = Arc::new(Fake::new(Ok(None)));
                let clock: Clock = Arc::new(|| 1_000_000);
                let _ = UpdateService::new(fake, clock, "0.15.0", homebase, Some(dir.0.clone()));
                assert_eq!(
                    !store::has_pending(&dir.0),
                    removed,
                    "{saved_version} homebase={homebase}"
                );
                assert_eq!(!dir.0.join("install.exe").exists(), removed);
            }
        }
    }

    #[tokio::test]
    async fn the_start_cleanup_leaves_unreadable_records_and_unsupported_builds_alone() {
        let dir = TempDir::new();
        std::fs::create_dir_all(&dir.0).unwrap();
        std::fs::write(dir.0.join("pending.json"), b"nope").unwrap();
        let _ = service_in(Fake::new(Ok(None)), Some(dir.0.clone()));
        assert!(
            dir.0.join("pending.json").exists(),
            "apply_pending deals with it"
        );

        let dir = TempDir::new();
        assert!(store::save_pending(&dir.0, "0.15.0", "", "c2ln", b"x"));
        let mut fake = Fake::new(Ok(None));
        fake.supported = false;
        let _ = service_in(fake, Some(dir.0.clone()));
        assert!(store::has_pending(&dir.0));
    }

    #[tokio::test]
    async fn the_whats_new_marker_still_shows_after_the_install_and_the_files_are_cleared() {
        let dir = TempDir::new();
        assert!(store::save_pending(&dir.0, "0.16.0", NOTES, "c2ln", b"x"));
        assert!(store::write_whats_new(&dir.0, "0.15.0", "0.16.0", NOTES));
        let fake = Arc::new(Fake::new(Ok(None)));
        let clock: Clock = Arc::new(|| 1_000_000);
        let s = UpdateService::new(fake, clock, "0.16.0", true, Some(dir.0.clone()));
        assert!(!store::has_pending(&dir.0), "the install took");
        assert_eq!(json(&s.body())["whatsNew"]["from"], "0.15.0");
    }
}
