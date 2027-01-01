//! The loopback HTTP server: the built web bundle and every helper route. Every request passes
//! the checks of its route, in a fixed order, failing closed. No `Access-Control-*` header is
//! ever sent, no request data reaches a command line, and nothing about the media, the audio or
//! the notices is logged.

use crate::appmode::{AppService, Change, Mode, Switch};
use crate::assets;
use crate::audio::{AudioFrame, AudioService, AudioSink, AudioSource};
use crate::guard::{
    check_request, deny_text, host_ok, is_app_path, is_audio_path, is_media_path,
    is_notify_api_path, is_update_path, is_wake_path, path_of, ActionLimiter, GuardInput, Route,
    SYSTEM_PATH,
};
use crate::http::{self, full, json, json_error, no_content, stream, Body, Overflow, StreamWriter};
use crate::media::MediaBackend;
use crate::notify::hub::NoticeHub;
use crate::notify::signature::is_valid_token;
use crate::notify::stream::NotifyStreams;
use crate::notify::webhook::{is_notify_path, Abort, Webhook};
use crate::system::{SystemReader, SystemSource};
use crate::update::{HubClient, UpdateBackend, UpdateService};
use crate::util::Clock;
use crate::wake::{Held, WakeControl};
use bytes::Bytes;
use hyper::body::{Body as HttpBody, Incoming};
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::{Request, Response};
use hyper_util::rt::{TokioIo, TokioTimer};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::net::TcpListener;
use tokio::sync::{watch, Semaphore};

/// Most connections served at once. A page needs a handful.
const MAX_CONNECTIONS: usize = 64;
const HEADER_TIMEOUT: Duration = Duration::from_secs(10);
/// Keeps what hyper buffers for a slow socket small, so a slow stream drops lines early.
const MAX_BUF: usize = 16 * 1024;

pub struct Ctx {
    port: u16,
    clock: Clock,
    system: SystemReader,
    media: Arc<dyn MediaBackend>,
    limiter: Mutex<ActionLimiter>,
    audio: Arc<AudioService>,
    wake: Held,
    wake_control: Arc<dyn WakeControl>,
    update: Arc<UpdateService>,
    notify: Arc<NotifyStreams>,
    webhook: Webhook,
    app: Arc<AppService>,
}

/// Where the platform pieces come from. Tests pass fakes.
pub struct Backends {
    pub system: Arc<dyn SystemSource>,
    pub media: Arc<dyn MediaBackend>,
    pub audio: Arc<dyn AudioSource>,
    /// Whether the app holds a display-sleep assertion; flipped by the window code.
    pub wake: Held,
    /// What the page's "Screen awake" switch calls (`POST /api/wake/on` and `/off`).
    pub wake_control: Arc<dyn WakeControl>,
    /// Where a deferred update and the what's-new marker are kept (`<app data>/update`).
    pub update_dir: Option<std::path::PathBuf>,
    /// The updater. Not supported unless the build carries a complete updater config.
    pub update: Arc<dyn UpdateBackend>,
    /// The way to ask HomeBase to install an update; set only on a managed HomeBase run.
    pub update_hub: Option<Arc<dyn HubClient>>,
    /// The app mode, what the wallpaper detects and the tray's commands.
    pub app: Arc<AppService>,
}

impl Backends {
    pub fn platform(
        clock: &Clock,
        wake: Held,
        wake_control: Arc<dyn WakeControl>,
        update: Arc<dyn UpdateBackend>,
        update_hub: Option<Arc<dyn HubClient>>,
        update_dir: Option<std::path::PathBuf>,
        app: Arc<AppService>,
    ) -> Self {
        Self {
            system: crate::system::platform_source(),
            media: crate::media::platform_backend(Arc::clone(clock)),
            audio: crate::audio::platform_source(),
            wake,
            wake_control,
            update_dir,
            update,
            update_hub,
            app,
        }
    }
}

impl Ctx {
    /// `token` is the HomeBase token read once at start. It is validated here and never logged.
    pub fn new(
        port: u16,
        token: Option<&str>,
        homebase: bool,
        backends: Backends,
        clock: Clock,
    ) -> Arc<Self> {
        let token = token.filter(|t| is_valid_token(t)).map(str::to_owned);
        let hub = Arc::new(NoticeHub::new(Arc::clone(&clock)));
        let notify = Arc::new(NotifyStreams::new(Arc::clone(&hub), token.is_some()));
        Arc::new(Self {
            port,
            system: SystemReader::new(backends.system, Arc::clone(&clock)),
            media: backends.media,
            limiter: Mutex::new(ActionLimiter::default()),
            audio: AudioService::new(backends.audio, Arc::clone(&clock)),
            wake: backends.wake,
            wake_control: backends.wake_control,
            update: UpdateService::with_hub(
                backends.update,
                Arc::clone(&clock),
                env!("CARGO_PKG_VERSION"),
                homebase,
                backends.update_hub,
                backends.update_dir,
            ),
            webhook: Webhook::new(token, hub, Arc::clone(&clock)),
            notify,
            app: backends.app,
            clock,
        })
    }

    /// The update service, for the start-up look at a saved update.
    pub fn update(&self) -> &Arc<UpdateService> {
        &self.update
    }

    /// Ends the open streams and stops the media and audio work. Safe to call twice.
    pub fn dispose(&self) {
        self.media.dispose();
        self.audio.dispose();
        self.notify.dispose();
        self.app.dispose();
    }
}

fn denied(d: crate::guard::Deny) -> Response<Body> {
    json_error(d.status, deny_text(d.status), d.allow)
}

/// Sends frames into a stream. A frame that cannot be taken now is dropped, never queued.
struct FrameSink(StreamWriter);

impl AudioSink for FrameSink {
    fn frame(&self, frame: AudioFrame) {
        self.0.push(Bytes::from(frame.to_line()));
    }

    fn end(&self) {
        self.0.end();
    }
}

/// Frees the one command slot even when the client leaves while the command runs.
struct Slot<'a>(&'a Mutex<ActionLimiter>);

impl Drop for Slot<'_> {
    fn drop(&mut self) {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .finish();
    }
}

async fn system_route(
    ctx: &Ctx,
    method: &str,
    target: &str,
    headers: &hyper::HeaderMap,
) -> Response<Body> {
    if !host_ok(headers, ctx.port) {
        return json_error(403, "forbidden", None);
    }
    if method != "GET" {
        return json_error(405, "method not allowed", Some("GET"));
    }
    if target != SYSTEM_PATH {
        return json_error(400, "no parameters", None);
    }
    json(200, ctx.system.read().await.to_body(), None)
}

async fn media_route(ctx: &Ctx, route: Route) -> Response<Body> {
    match route {
        Route::State => json(200, ctx.media.read().await.to_body(), None),
        Route::Action(action) => {
            let started = ctx
                .limiter
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .try_start((ctx.clock)());
            if !started {
                return json(429, "{\"ok\":false}", None);
            }
            let _slot = Slot(&ctx.limiter);
            if ctx.media.command(action).await {
                no_content()
            } else {
                json(503, "{\"ok\":false}", None)
            }
        }
        _ => json_error(404, "not found", None),
    }
}

fn audio_route(ctx: &Ctx, route: Route) -> Response<Body> {
    match route {
        Route::Audio => json(200, ctx.audio.availability().to_body(), None),
        Route::AudioStream => {
            let (writer, body) = stream(1, Overflow::DropNew);
            let session = ctx.audio.open(Arc::new(FrameSink(writer)));
            http::ndjson_response(body.on_close(move || session.close()).boxed_body())
        }
        _ => json_error(404, "not found", None),
    }
}

/// `{"held":true|false}`: whether the app keeps the display awake. Nothing else, no parameters.
/// `POST /api/wake/on` and `/api/wake/off` pass the page's setting on and answer the same way.
fn wake_route(ctx: &Ctx, route: Route) -> Response<Body> {
    match route {
        Route::Wake => {}
        Route::WakeOn => ctx.wake_control.set_wanted(true),
        Route::WakeOff => ctx.wake_control.set_wanted(false),
        _ => return json_error(404, "not found", None),
    }
    json(
        200,
        if ctx.wake.load(Ordering::SeqCst) {
            "{\"held\":true}"
        } else {
            "{\"held\":false}"
        },
        None,
    )
}

/// `202 {"ok":true}` when the work started, otherwise `409 {"ok":false}`.
fn started(ok: bool) -> Response<Body> {
    if ok {
        json(202, "{\"ok\":true}", None)
    } else {
        json(409, "{\"ok\":false}", None)
    }
}

/// The update routes. A read answers the cached state and never fetches. A check shares one
/// fetch. Download, defer and install start background work only from the phase that allows them
/// (`202`), otherwise `409`. "Seen" clears the what's-new notes (`204`).
async fn update_route(ctx: &Ctx, route: Route) -> Response<Body> {
    match route {
        Route::Update => json(200, ctx.update.body(), None),
        Route::UpdateCheck => json(200, ctx.update.check().await, None),
        Route::UpdateDownload => started(ctx.update.download()),
        Route::UpdateDefer => started(ctx.update.defer()),
        Route::UpdateInstall => started(ctx.update.install()),
        Route::UpdateSeen => {
            ctx.update.seen();
            no_content()
        }
        _ => json_error(404, "not found", None),
    }
}

fn notify_route(ctx: &Ctx, route: Route) -> Response<Body> {
    match route {
        Route::Notify => json(200, ctx.notify.availability_body(), None),
        Route::NotifyStream => {
            if ctx.notify.is_available() {
                ctx.notify.open()
            } else {
                json_error(503, "unavailable", None)
            }
        }
        _ => json_error(404, "not found", None),
    }
}

fn changed(change: Change) -> Response<Body> {
    match change {
        Change::Done => started(true),
        Change::TooSoon => json(429, "{\"ok\":false}", None),
        Change::Unavailable => started(false),
    }
}

/// `GET /api/app` and its stream, the two mode switches (`202`, `429` when one happened under
/// 2 s ago, `409` when background mode is not available), the settings opener (`202`), the
/// choice, shortcut and overlay requests (`202`, `429` when too soon, `409` when refused) and the
/// delete-data request (`202`, `409` when refused).
fn app_route(ctx: &Ctx, route: Route) -> Response<Body> {
    let mode = match route {
        Route::App => return json(200, ctx.app.body(), None),
        Route::AppStream => return ctx.app.open(),
        Route::AppSettings => return started(ctx.app.open_settings()),
        Route::AppPref(pref) => return changed(ctx.app.set_pref(pref)),
        Route::AppShortcut(request) => return changed(ctx.app.shortcut(request)),
        Route::AppOverlayClose => return changed(ctx.app.close_overlay()),
        Route::AppOverlayDrag => return changed(ctx.app.drag_overlay()),
        Route::AppDeleteData => return started(ctx.app.delete_data() == Change::Done),
        Route::AppModeWindow => Mode::Window,
        Route::AppModeBackground => Mode::Background,
        _ => return json_error(404, "not found", None),
    };
    match ctx.app.switch(mode) {
        Switch::Started | Switch::Same => started(true),
        Switch::TooSoon => json(429, "{\"ok\":false}", None),
        Switch::Unavailable => started(false),
    }
}

fn static_route(
    ctx: &Ctx,
    method: &str,
    target: &str,
    headers: &hyper::HeaderMap,
) -> Response<Body> {
    if !host_ok(headers, ctx.port) {
        return json_error(403, "forbidden", None);
    }
    if method != "GET" && method != "HEAD" {
        return json_error(405, "method not allowed", Some("GET, HEAD"));
    }
    let Some(asset) = assets::lookup(path_of(target)) else {
        return json_error(404, "not found", None);
    };
    Response::builder()
        .status(200)
        .header("Content-Type", asset.content_type)
        .header("Cache-Control", asset.cache_control)
        .header("X-Content-Type-Options", "nosniff")
        .body(full(Bytes::from_static(asset.bytes)))
        .unwrap_or_else(|_| json_error(500, "internal error", None))
}

/// Routes one request. The order follows the Node helper: `/api/system`, media, audio, HomeBase's
/// webhook, the notice routes, then the web bundle.
pub async fn handle<B>(ctx: Arc<Ctx>, req: Request<B>) -> Result<Response<Body>, Abort>
where
    B: HttpBody<Data = Bytes> + Unpin,
{
    // An absolute-form target (a proxy request) is nothing this server answers.
    if req.uri().authority().is_some() {
        return Ok(json_error(404, "not found", None));
    }
    let target = req
        .uri()
        .path_and_query()
        .map_or_else(|| req.uri().path().to_owned(), |p| p.as_str().to_owned());
    let method = req.method().as_str().to_owned();
    let path = path_of(&target);

    if path == SYSTEM_PATH {
        return Ok(system_route(&ctx, &method, &target, req.headers()).await);
    }
    let guarded = is_media_path(&target)
        || is_audio_path(&target)
        || is_wake_path(&target)
        || is_update_path(&target)
        || is_notify_api_path(&target)
        || is_app_path(&target);
    if guarded {
        let input = GuardInput {
            method: &method,
            target: &target,
            headers: req.headers(),
            port: ctx.port,
        };
        let route = match check_request(&input) {
            Ok(route) => route,
            Err(d) => return Ok(denied(d)),
        };
        return Ok(if is_media_path(&target) {
            media_route(&ctx, route).await
        } else if is_audio_path(&target) {
            audio_route(&ctx, route)
        } else if is_wake_path(&target) {
            wake_route(&ctx, route)
        } else if is_update_path(&target) {
            update_route(&ctx, route).await
        } else if is_app_path(&target) {
            app_route(&ctx, route)
        } else {
            notify_route(&ctx, route)
        });
    }
    if is_notify_path(&target) {
        return ctx.webhook.handle(req, ctx.port).await;
    }
    Ok(static_route(&ctx, &method, &target, req.headers()))
}

/// Accepts connections until `shutdown` changes, then ends the streams and stops the work.
pub async fn serve(listener: TcpListener, ctx: Arc<Ctx>, mut shutdown: watch::Receiver<bool>) {
    let permits = Arc::new(Semaphore::new(MAX_CONNECTIONS));
    loop {
        let permit = tokio::select! {
            p = Arc::clone(&permits).acquire_owned() => match p { Ok(p) => p, Err(_) => break },
            _ = shutdown.changed() => break,
        };
        let (socket, _) = tokio::select! {
            r = listener.accept() => match r { Ok(v) => v, Err(_) => continue },
            _ = shutdown.changed() => break,
        };
        let _ = socket.set_nodelay(true);
        let ctx = Arc::clone(&ctx);
        tokio::spawn(async move {
            let service = service_fn(move |req: Request<Incoming>| handle(Arc::clone(&ctx), req));
            let conn = http1::Builder::new()
                .timer(TokioTimer::new())
                .header_read_timeout(HEADER_TIMEOUT)
                .max_buf_size(MAX_BUF)
                .serve_connection(TokioIo::new(socket), service);
            let _ = conn.await;
            drop(permit);
        });
    }
    ctx.dispose();
}

/// Reads `HOMEBASE_HUB_TOKEN` once, then removes it from the process environment so no child
/// process inherits it. Call it before any thread exists. Never logged.
pub fn take_token_from_env() -> Option<String> {
    let token = std::env::var("HOMEBASE_HUB_TOKEN")
        .ok()
        .filter(|t| is_valid_token(t));
    // Only sound before any thread exists (`run()` calls this first), so none reads the
    // environment at the same time.
    std::env::remove_var("HOMEBASE_HUB_TOKEN");
    token
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio::{Availability, CaptureHandle, EndFn, FrameFn, NoAudio, Reason};
    use crate::guard::MediaAction;
    use crate::media::{BoxFut, MediaState};
    use crate::notify::signature::sign;
    use crate::system::Power;
    use http_body_util::{BodyExt, Full};
    use std::sync::atomic::{AtomicUsize, Ordering};

    const PORT: u16 = 5173;
    const TOKEN: &str = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ";
    const NOW: u64 = 1_800_000_000_000;

    struct FakeSystem;
    impl SystemSource for FakeSystem {
        fn cpu_times(&self) -> Option<crate::system::parsers::CpuTimes> {
            None
        }
        fn memory_percent(&self) -> Option<u8> {
            Some(61)
        }
        fn power(&self) -> Power {
            Power::Battery
        }
    }

    struct FakeMedia {
        commands: AtomicUsize,
        ok: bool,
    }
    impl MediaBackend for FakeMedia {
        fn read(&self) -> BoxFut<'_, MediaState> {
            Box::pin(async {
                MediaState {
                    available: true,
                    active: true,
                    playing: true,
                    title: Some("T".into()),
                    artist: None,
                    app: Some("Spotify".into()),
                    position: Some(1.0),
                    duration: Some(2.0),
                    can_seek: false,
                }
            })
        }
        fn command(&self, _: MediaAction) -> BoxFut<'_, bool> {
            self.commands.fetch_add(1, Ordering::SeqCst);
            let ok = self.ok;
            Box::pin(async move {
                tokio::task::yield_now().await;
                ok
            })
        }
        fn dispose(&self) {}
    }

    struct OkAudio(Arc<std::sync::Mutex<Vec<FrameFn>>>);
    impl AudioSource for OkAudio {
        fn probe(&self) -> Availability {
            Availability::OK
        }
        fn start(&self, f: FrameFn, _: EndFn) -> Result<Box<dyn CaptureHandle>, Reason> {
            self.0.lock().unwrap().push(f);
            struct H;
            impl CaptureHandle for H {
                fn stop(&mut self) {}
            }
            Ok(Box::new(H))
        }
    }

    /// A wake control that holds exactly while the page wants it (the window always shows).
    struct FakeWake(Held);
    impl WakeControl for FakeWake {
        fn set_wanted(&self, wanted: bool) {
            self.0.store(wanted, Ordering::SeqCst);
        }
    }

    fn wake_backend() -> (Held, Arc<dyn WakeControl>) {
        let held = crate::wake::new_flag();
        (Arc::clone(&held), Arc::new(FakeWake(held)))
    }

    fn ctx_with(
        token: Option<&str>,
        media_ok: bool,
        audio: Arc<dyn AudioSource>,
    ) -> (Arc<Ctx>, Arc<FakeMedia>) {
        let (wake, wake_control) = wake_backend();
        let media = Arc::new(FakeMedia {
            commands: AtomicUsize::new(0),
            ok: media_ok,
        });
        let clock: Clock = Arc::new(|| NOW);
        let backends = Backends {
            system: Arc::new(FakeSystem),
            media: media.clone(),
            audio,
            wake,
            wake_control,
            update_dir: None,
            update: Arc::new(crate::update::Unsupported),
            update_hub: None,
            app: AppService::new(Arc::clone(&clock), false, Mode::Window),
        };
        (Ctx::new(PORT, token, false, backends, clock), media)
    }

    /// An updater with a fixed answer that counts its calls. A download ends at once; an install
    /// never returns (a real one restarts the app).
    struct FakeUpdater {
        checks: AtomicUsize,
        downloads: AtomicUsize,
        installs: AtomicUsize,
        found: Option<crate::update::Release>,
    }
    impl UpdateBackend for FakeUpdater {
        fn supported(&self) -> bool {
            true
        }
        fn check(&self) -> BoxFut<'_, Result<Option<crate::update::Release>, ()>> {
            self.checks.fetch_add(1, Ordering::SeqCst);
            let found = self.found.clone();
            Box::pin(async move { Ok(found) })
        }
        fn accept(&self) {}
        fn download<'a>(
            &'a self,
            progress: &'a crate::update::Progress<'a>,
        ) -> BoxFut<'a, Result<Vec<u8>, ()>> {
            self.downloads.fetch_add(1, Ordering::SeqCst);
            progress(4, Some(8));
            Box::pin(async { Ok(b"installer".to_vec()) })
        }
        fn verify(&self, _bytes: &[u8]) -> bool {
            true
        }
        fn install(&self, _bytes: Arc<Vec<u8>>) -> BoxFut<'_, bool> {
            self.installs.fetch_add(1, Ordering::SeqCst);
            Box::pin(std::future::pending())
        }
    }

    fn ctx_with_update(found: Option<crate::update::Release>) -> (Arc<Ctx>, Arc<FakeUpdater>) {
        update_ctx(found, None, false)
    }

    fn update_ctx(
        found: Option<crate::update::Release>,
        update_dir: Option<std::path::PathBuf>,
        homebase: bool,
    ) -> (Arc<Ctx>, Arc<FakeUpdater>) {
        let fake = Arc::new(FakeUpdater {
            checks: AtomicUsize::new(0),
            downloads: AtomicUsize::new(0),
            installs: AtomicUsize::new(0),
            found,
        });
        let clock: Clock = Arc::new(|| NOW);
        let (wake, wake_control) = wake_backend();
        let backends = Backends {
            system: Arc::new(FakeSystem),
            media: Arc::new(FakeMedia {
                commands: AtomicUsize::new(0),
                ok: true,
            }),
            audio: Arc::new(NoAudio),
            wake,
            wake_control,
            update_dir,
            update: fake.clone(),
            update_hub: None,
            app: AppService::new(Arc::clone(&clock), false, Mode::Window),
        };
        (Ctx::new(PORT, Some(TOKEN), homebase, backends, clock), fake)
    }

    fn newer() -> Option<crate::update::Release> {
        Some(crate::update::Release {
            // Must stay above any real version, so the update is always newer.
            version: "99.0.0".into(),
            notes: Some("## [99.0.0] - 2027-01-02\n\n### Added\n\n- New.\n".into()),
            signature: "c2ln".into(),
        })
    }

    const ORIGIN: [(&str, &str); 1] = [("origin", "http://127.0.0.1:5173")];

    #[tokio::test]
    async fn update_state_is_cached_and_reading_never_fetches() {
        let (c, fake) = ctx_with_update(newer());
        let current = env!("CARGO_PKG_VERSION");
        let idle = format!(
            "{{\"supported\":true,\"installable\":true,\"state\":\"idle\",\"current\":\"{current}\",\"latest\":null,\"entries\":[],\"mode\":null,\"progress\":null,\"whatsNew\":null,\"homebase\":false}}"
        );
        let r = send(&c, page("GET", "/api/update", &[])).await;
        assert_eq!(r.status(), 200);
        assert_eq!(r.headers()["cache-control"], "no-store");
        assert_eq!(
            r.headers()["content-type"],
            "application/json; charset=utf-8"
        );
        assert_no_cors(&r);
        assert_eq!(text(r).await, idle);
        assert_eq!(fake.checks.load(Ordering::SeqCst), 0);

        let r = send(&c, page("POST", "/api/update/check", &ORIGIN)).await;
        assert_eq!(r.status(), 200);
        assert_eq!(
            text(r).await,
            format!(
                "{{\"supported\":true,\"installable\":true,\"state\":\"available\",\"current\":\"{current}\",\"latest\":\"99.0.0\",\"entries\":[{{\"version\":\"99.0.0\",\"date\":\"2027-01-02\",\"groups\":[{{\"title\":\"Added\",\"items\":[\"New.\"]}}]}}],\"mode\":null,\"progress\":null,\"whatsNew\":null,\"homebase\":false}}"
            )
        );
        // The cached state, and a second check inside a minute, fetch nothing more.
        let r = send(&c, page("GET", "/api/update", &[])).await;
        assert!(text(r).await.contains("\"state\":\"available\""));
        send(&c, page("POST", "/api/update/check", &ORIGIN)).await;
        assert_eq!(fake.checks.load(Ordering::SeqCst), 1);
    }

    async fn post_status(c: &Arc<Ctx>, path: &str) -> (u16, String) {
        let r = send(c, page("POST", path, &ORIGIN)).await;
        assert_no_cors(&r);
        (r.status().as_u16(), text(r).await)
    }

    async fn state_of(c: &Arc<Ctx>) -> serde_json::Value {
        let r = send(c, page("GET", "/api/update", &[])).await;
        serde_json::from_str(&text(r).await).unwrap()
    }

    async fn until_state(c: &Arc<Ctx>, want: &str) -> serde_json::Value {
        for _ in 0..5000 {
            let v = state_of(c).await;
            if v["state"] == want {
                return v;
            }
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
        panic!("never reached {want}");
    }

    const OK: (u16, &str) = (202, "{\"ok\":true}");
    const REFUSED: (u16, &str) = (409, "{\"ok\":false}");

    fn is(got: (u16, String), want: (u16, &str)) {
        assert_eq!((got.0, got.1.as_str()), want);
    }

    #[tokio::test]
    async fn update_download_then_install_follow_the_phases() {
        let (c, fake) = ctx_with_update(newer());
        // Nothing to download or install before a check.
        is(post_status(&c, "/api/update/download").await, REFUSED);
        is(post_status(&c, "/api/update/install").await, REFUSED);
        is(post_status(&c, "/api/update/defer").await, REFUSED);
        send(&c, page("POST", "/api/update/check", &ORIGIN)).await;
        // An available update cannot be installed before it is downloaded.
        is(post_status(&c, "/api/update/install").await, REFUSED);

        is(post_status(&c, "/api/update/download").await, OK);
        let v = until_state(&c, "ready").await;
        assert_eq!(
            (v["mode"].as_str(), v["progress"].is_null()),
            (Some("now"), true)
        );
        is(post_status(&c, "/api/update/download").await, REFUSED);
        assert_eq!(fake.downloads.load(Ordering::SeqCst), 1);
        assert_eq!(fake.installs.load(Ordering::SeqCst), 0);

        is(post_status(&c, "/api/update/install").await, OK);
        let v = until_state(&c, "installing").await;
        for _ in 0..5000 {
            if fake.installs.load(Ordering::SeqCst) == 1 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
        assert_eq!(v["latest"], "99.0.0");
        is(post_status(&c, "/api/update/install").await, REFUSED);
        // A check while installing answers from the state and fetches nothing.
        let r = send(&c, page("POST", "/api/update/check", &ORIGIN)).await;
        assert!(text(r).await.contains("\"state\":\"installing\""));
        assert_eq!(fake.checks.load(Ordering::SeqCst), 1);
        assert_eq!(fake.installs.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn update_defer_saves_for_the_next_start_and_seen_answers_204() {
        let dir = crate::update::test_dir();
        let (c, fake) = update_ctx(newer(), Some(dir.clone()), false);
        send(&c, page("POST", "/api/update/check", &ORIGIN)).await;
        is(post_status(&c, "/api/update/defer").await, OK);
        let v = until_state(&c, "deferred").await;
        assert_eq!(v["mode"], "next");
        assert!(dir.join("pending.bin").exists() && dir.join("pending.json").exists());
        is(post_status(&c, "/api/update/defer").await, REFUSED);
        assert_eq!(fake.installs.load(Ordering::SeqCst), 0);
        // Installing from deferred works the same as from ready.
        is(post_status(&c, "/api/update/install").await, OK);
        until_state(&c, "installing").await;

        let r = send(&c, page("POST", "/api/update/seen", &ORIGIN)).await;
        assert_eq!(r.status(), 204);
        assert_eq!(r.headers()["cache-control"], "no-store");
        assert_no_cors(&r);
        assert_eq!(text(r).await, "");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn under_homebase_download_defer_and_install_answer_409() {
        let dir = crate::update::test_dir();
        let (c, fake) = update_ctx(newer(), Some(dir.clone()), true);
        let r = send(&c, page("POST", "/api/update/check", &ORIGIN)).await;
        let body = text(r).await;
        assert!(body.contains("\"state\":\"available\"") && body.contains("\"installable\":false"));
        for path in [
            "/api/update/download",
            "/api/update/defer",
            "/api/update/install",
        ] {
            is(post_status(&c, path).await, REFUSED);
        }
        tokio::task::yield_now().await;
        assert_eq!(
            fake.downloads.load(Ordering::SeqCst) + fake.installs.load(Ordering::SeqCst),
            0
        );
        assert_eq!(state_of(&c).await["state"], "available");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn update_progress_is_in_the_body_while_downloading() {
        // A download that waits: the fake reports 4 of 8 bytes first.
        struct Slow(Arc<tokio::sync::Notify>);
        impl UpdateBackend for Slow {
            fn supported(&self) -> bool {
                true
            }
            fn check(&self) -> BoxFut<'_, Result<Option<crate::update::Release>, ()>> {
                Box::pin(async { Ok(newer()) })
            }
            fn accept(&self) {}
            fn download<'a>(
                &'a self,
                progress: &'a crate::update::Progress<'a>,
            ) -> BoxFut<'a, Result<Vec<u8>, ()>> {
                progress(4, Some(8));
                Box::pin(async move {
                    self.0.notified().await;
                    Ok(b"x".to_vec())
                })
            }
            fn verify(&self, _: &[u8]) -> bool {
                true
            }
            fn install(&self, _: Arc<Vec<u8>>) -> BoxFut<'_, bool> {
                Box::pin(async { false })
            }
        }
        let gate = Arc::new(tokio::sync::Notify::new());
        let clock: Clock = Arc::new(|| NOW);
        let (wake, wake_control) = wake_backend();
        let backends = Backends {
            system: Arc::new(FakeSystem),
            media: Arc::new(FakeMedia {
                commands: AtomicUsize::new(0),
                ok: true,
            }),
            audio: Arc::new(NoAudio),
            wake,
            wake_control,
            update_dir: None,
            update: Arc::new(Slow(Arc::clone(&gate))),
            update_hub: None,
            app: AppService::new(Arc::clone(&clock), false, Mode::Window),
        };
        let c = Ctx::new(PORT, Some(TOKEN), false, backends, clock);
        send(&c, page("POST", "/api/update/check", &ORIGIN)).await;
        is(post_status(&c, "/api/update/download").await, OK);
        until_state(&c, "downloading").await;
        let mut v = state_of(&c).await;
        for _ in 0..5000 {
            if v["progress"]["done"] == 4 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(1)).await;
            v = state_of(&c).await;
        }
        assert_eq!(v["progress"], serde_json::json!({"done":4,"total":8}));
        assert_eq!(v["mode"], "now");
        gate.notify_one();
        until_state(&c, "ready").await;
    }

    #[tokio::test]
    async fn update_routes_use_the_page_guards() {
        let (c, fake) = ctx_with_update(newer());
        // No Origin on a POST, wrong Origin, no client header, no host.
        for path in [
            "/api/update/check",
            "/api/update/install",
            "/api/update/download",
            "/api/update/defer",
            "/api/update/seen",
        ] {
            assert_eq!(send(&c, page("POST", path, &[])).await.status(), 403);
            let bad = [("origin", "http://evil.test")];
            assert_eq!(send(&c, page("POST", path, &bad)).await.status(), 403);
            let r = send(&c, page("GET", path, &[])).await;
            assert_eq!(r.status(), 405);
            assert_eq!(r.headers()["allow"], "POST");
            let q = format!("{path}?x=1");
            assert_eq!(send(&c, page("POST", &q, &ORIGIN)).await.status(), 400);
            let body = [("origin", "http://127.0.0.1:5173"), ("content-length", "2")];
            assert_eq!(send(&c, page("POST", path, &body)).await.status(), 400);
            let no_client = Request::builder()
                .method("POST")
                .uri(path)
                .header("host", "127.0.0.1:5173")
                .header("origin", "http://127.0.0.1:5173")
                .body(Full::new(Bytes::new()))
                .unwrap();
            assert_eq!(send(&c, no_client).await.status(), 403);
        }
        let r = send(&c, page("POST", "/api/update", &ORIGIN)).await;
        assert_eq!(r.status(), 405);
        assert_eq!(r.headers()["allow"], "GET");
        assert_eq!(
            send(&c, page("OPTIONS", "/api/update", &[])).await.status(),
            405
        );
        assert_eq!(
            send(&c, page("GET", "/api/update?x=1", &[])).await.status(),
            400
        );
        assert_eq!(
            send(&c, page("GET", "/api/update/x", &[])).await.status(),
            404
        );
        let r = send(
            &c,
            page("GET", "/api/update", &[("sec-fetch-site", "cross-site")]),
        )
        .await;
        assert_eq!(r.status(), 403);
        assert_eq!(
            fake.checks.load(Ordering::SeqCst)
                + fake.downloads.load(Ordering::SeqCst)
                + fake.installs.load(Ordering::SeqCst),
            0,
            "nothing refused reached the updater"
        );
    }

    #[tokio::test]
    async fn without_an_updater_config_the_routes_say_unsupported() {
        let c = ctx();
        let expected = format!(
            "{{\"supported\":false,\"installable\":false,\"state\":\"idle\",\"current\":\"{}\",\"latest\":null,\"entries\":[],\"mode\":null,\"progress\":null,\"whatsNew\":null,\"homebase\":false}}",
            env!("CARGO_PKG_VERSION")
        );
        let r = send(&c, page("GET", "/api/update", &[])).await;
        assert_eq!(text(r).await, expected);
        let r = send(&c, page("POST", "/api/update/check", &ORIGIN)).await;
        assert_eq!((r.status().as_u16(), text(r).await), (200, expected));
        for path in [
            "/api/update/download",
            "/api/update/defer",
            "/api/update/install",
        ] {
            let r = send(&c, page("POST", path, &ORIGIN)).await;
            assert_eq!(r.status(), 409, "{path}");
        }
    }

    fn ctx() -> Arc<Ctx> {
        ctx_with(Some(TOKEN), true, Arc::new(NoAudio)).0
    }

    fn page(method: &str, uri: &str, extra: &[(&str, &str)]) -> Request<Full<Bytes>> {
        let mut b = Request::builder()
            .method(method)
            .uri(uri)
            .header("host", "127.0.0.1:5173")
            .header("x-illusion-client", "1");
        for (k, v) in extra {
            b = b.header(*k, *v);
        }
        b.body(Full::new(Bytes::new())).unwrap()
    }

    async fn send(ctx: &Arc<Ctx>, req: Request<Full<Bytes>>) -> Response<Body> {
        handle(Arc::clone(ctx), req).await.unwrap()
    }

    async fn text(r: Response<Body>) -> String {
        String::from_utf8(r.into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap()
    }

    fn assert_no_cors(r: &Response<Body>) {
        assert!(!r
            .headers()
            .keys()
            .any(|k| k.as_str().starts_with("access-control")));
    }

    #[tokio::test]
    async fn root_serves_the_bundle_for_the_health_check() {
        let c = ctx();
        let r = send(
            &c,
            Request::builder()
                .uri("/")
                .header("host", "localhost:5173")
                .body(Full::new(Bytes::new()))
                .unwrap(),
        )
        .await;
        assert_eq!(r.status(), 200);
        assert_eq!(r.headers()["content-type"], "text/html; charset=utf-8");
        assert_eq!(r.headers()["cache-control"], "no-store");
        assert_eq!(r.headers()["x-content-type-options"], "nosniff");
        assert_no_cors(&r);
        assert!(text(r).await.contains("<html"));
    }

    #[tokio::test]
    async fn static_edge_cases() {
        let c = ctx();
        let get = |uri: &str, host: &str| {
            Request::builder()
                .uri(uri)
                .header("host", host)
                .body(Full::new(Bytes::new()))
                .unwrap()
        };
        assert_eq!(send(&c, get("/nope", "127.0.0.1:5173")).await.status(), 404);
        assert_eq!(send(&c, get("/", "evil.test:5173")).await.status(), 403);
        assert_eq!(send(&c, get("/", "127.0.0.1:9999")).await.status(), 403);
        let post = Request::builder()
            .method("POST")
            .uri("/")
            .header("host", "127.0.0.1:5173")
            .body(Full::new(Bytes::new()))
            .unwrap();
        let r = send(&c, post).await;
        assert_eq!(r.status(), 405);
        assert_eq!(r.headers()["allow"], "GET, HEAD");
        let head = Request::builder()
            .method("HEAD")
            .uri("/index.html?x=1")
            .header("host", "127.0.0.1:5173")
            .body(Full::new(Bytes::new()))
            .unwrap();
        assert_eq!(send(&c, head).await.status(), 200);
        // A proxy-style absolute target is not served.
        let abs = Request::builder()
            .uri("http://127.0.0.1:5173/")
            .header("host", "127.0.0.1:5173")
            .body(Full::new(Bytes::new()))
            .unwrap();
        assert_eq!(send(&c, abs).await.status(), 404);
    }

    #[tokio::test(start_paused = true)]
    async fn system_route_checks_and_body() {
        let c = ctx();
        let r = send(
            &c,
            Request::builder()
                .uri("/api/system")
                .header("host", "127.0.0.1:5173")
                .body(Full::new(Bytes::new()))
                .unwrap(),
        )
        .await;
        assert_eq!(r.status(), 200);
        assert_eq!(
            r.headers()["content-type"],
            "application/json; charset=utf-8"
        );
        assert_no_cors(&r);
        // No CPU window time passed for a source with no times: still the three values.
        assert_eq!(
            text(r).await,
            "{\"cpu\":null,\"memory\":61,\"power\":\"battery\"}"
        );

        let bad_host = Request::builder()
            .uri("/api/system")
            .header("host", "evil:5173")
            .body(Full::new(Bytes::new()))
            .unwrap();
        assert_eq!(send(&c, bad_host).await.status(), 403);
        let post = Request::builder()
            .method("POST")
            .uri("/api/system")
            .header("host", "127.0.0.1:5173")
            .body(Full::new(Bytes::new()))
            .unwrap();
        let r = send(&c, post).await;
        assert_eq!(
            (
                r.status().as_u16(),
                r.headers()["allow"].to_str().unwrap().to_owned()
            ),
            (405, "GET".into())
        );
        let q = Request::builder()
            .uri("/api/system?x=1")
            .header("host", "127.0.0.1:5173")
            .body(Full::new(Bytes::new()))
            .unwrap();
        let r = send(&c, q).await;
        assert_eq!(r.status(), 400);
        assert_eq!(text(r).await, "{\"error\":\"no parameters\"}");
        // The system route asks for no client header, as before.
        let r = send(
            &c,
            Request::builder()
                .uri("/api/system")
                .header("host", "localhost:5173")
                .body(Full::new(Bytes::new()))
                .unwrap(),
        )
        .await;
        assert_eq!(r.status(), 200);
    }

    #[tokio::test]
    async fn wake_reports_the_flag_and_is_guarded_like_media() {
        let c = ctx();
        let r = send(&c, page("GET", "/api/wake", &[])).await;
        assert_eq!(r.status(), 200);
        assert_eq!(
            r.headers()["content-type"],
            "application/json; charset=utf-8"
        );
        assert_eq!(r.headers()["cache-control"], "no-store");
        assert_no_cors(&r);
        assert_eq!(text(r).await, "{\"held\":false}");
        c.wake.store(true, Ordering::SeqCst);
        let r = send(&c, page("GET", "/api/wake", &[])).await;
        assert_eq!(text(r).await, "{\"held\":true}");

        let missing = Request::builder()
            .uri("/api/wake")
            .header("host", "127.0.0.1:5173")
            .body(Full::new(Bytes::new()))
            .unwrap();
        let r = send(&c, missing).await;
        assert_eq!(r.status(), 403);
        assert_no_cors(&r);
        let r = send(
            &c,
            page("POST", "/api/wake", &[("origin", "http://127.0.0.1:5173")]),
        )
        .await;
        assert_eq!(r.status(), 405);
        assert_eq!(r.headers()["allow"], "GET");
        let r = send(&c, page("OPTIONS", "/api/wake", &[])).await;
        assert_eq!(r.status(), 405);
        assert_eq!(
            send(&c, page("GET", "/api/wake?x=1", &[])).await.status(),
            400
        );
        assert_eq!(
            send(&c, page("GET", "/api/wake/x", &[])).await.status(),
            404
        );
        let r = send(
            &c,
            page("GET", "/api/wake", &[("origin", "http://evil.test")]),
        )
        .await;
        assert_eq!(r.status(), 403);
        let r = send(
            &c,
            page("GET", "/api/wake", &[("sec-fetch-site", "cross-site")]),
        )
        .await;
        assert_eq!(r.status(), 403);
        let r = send(&c, page("GET", "/api/wake", &[("content-length", "3")])).await;
        assert_eq!(r.status(), 400);
        let r = send(
            &c,
            Request::builder()
                .uri("/api/wake")
                .header("host", "evil.test:5173")
                .header("x-illusion-client", "1")
                .body(Full::new(Bytes::new()))
                .unwrap(),
        )
        .await;
        assert_eq!(r.status(), 403);
    }

    #[tokio::test]
    async fn wake_on_and_off_pass_the_setting_on_and_answer_with_the_flag() {
        let c = ctx();
        let on = send(&c, page("POST", "/api/wake/on", &ORIGIN)).await;
        assert_eq!(on.status(), 200);
        assert_eq!(on.headers()["cache-control"], "no-store");
        assert_no_cors(&on);
        assert_eq!(text(on).await, "{\"held\":true}");
        let r = send(&c, page("GET", "/api/wake", &[])).await;
        assert_eq!(text(r).await, "{\"held\":true}");
        let off = send(&c, page("POST", "/api/wake/off", &ORIGIN)).await;
        assert_eq!(text(off).await, "{\"held\":false}");
        let r = send(&c, page("GET", "/api/wake", &[])).await;
        assert_eq!(text(r).await, "{\"held\":false}");

        // The page guards: Origin, method, query, body, client header, host, fetch site.
        for path in ["/api/wake/on", "/api/wake/off"] {
            assert_eq!(send(&c, page("POST", path, &[])).await.status(), 403);
            let bad = [("origin", "http://evil.test")];
            assert_eq!(send(&c, page("POST", path, &bad)).await.status(), 403);
            let r = send(&c, page("GET", path, &[])).await;
            assert_eq!(
                (
                    r.status().as_u16(),
                    r.headers()["allow"].to_str().unwrap().to_owned()
                ),
                (405, "POST".into())
            );
            assert_eq!(send(&c, page("OPTIONS", path, &[])).await.status(), 405);
            let q = format!("{path}?x=1");
            assert_eq!(send(&c, page("POST", &q, &ORIGIN)).await.status(), 400);
            let body = [("origin", "http://127.0.0.1:5173"), ("content-length", "2")];
            assert_eq!(send(&c, page("POST", path, &body)).await.status(), 400);
            let cross = [
                ("origin", "http://127.0.0.1:5173"),
                ("sec-fetch-site", "cross-site"),
            ];
            assert_eq!(send(&c, page("POST", path, &cross)).await.status(), 403);
            let no_client = Request::builder()
                .method("POST")
                .uri(path)
                .header("host", "127.0.0.1:5173")
                .header("origin", "http://127.0.0.1:5173")
                .body(Full::new(Bytes::new()))
                .unwrap();
            assert_eq!(send(&c, no_client).await.status(), 403);
            let bad_host = Request::builder()
                .method("POST")
                .uri(path)
                .header("host", "evil.test:5173")
                .header("x-illusion-client", "1")
                .header("origin", "http://127.0.0.1:5173")
                .body(Full::new(Bytes::new()))
                .unwrap();
            assert_eq!(send(&c, bad_host).await.status(), 403);
        }
        // Nothing refused changed the setting.
        let r = send(&c, page("GET", "/api/wake", &[])).await;
        assert_eq!(text(r).await, "{\"held\":false}");
        assert_eq!(
            send(&c, page("POST", "/api/wake/other", &ORIGIN))
                .await
                .status(),
            404
        );
    }

    #[tokio::test]
    async fn media_state_and_guard_errors() {
        let c = ctx();
        let r = send(&c, page("GET", "/api/media", &[])).await;
        assert_eq!(r.status(), 200);
        assert_eq!(
            text(r).await,
            "{\"available\":true,\"active\":true,\"playing\":true,\"title\":\"T\",\"artist\":null,\"app\":\"Spotify\",\"position\":1,\"duration\":2,\"canSeek\":false}"
        );
        let r = send(&c, page("GET", "/api/media/nope", &[])).await;
        assert_eq!(r.status(), 404);
        assert_eq!(text(r).await, "{\"error\":\"not found\"}");
        let r = send(&c, page("OPTIONS", "/api/media", &[])).await;
        assert_eq!(r.status(), 405);
        assert_eq!(r.headers()["allow"], "GET");
        assert_no_cors(&r);
        let r = send(&c, page("GET", "/api/media?x=1", &[])).await;
        assert_eq!(text(r).await, "{\"error\":\"bad request\"}");
        let r = send(
            &c,
            Request::builder()
                .uri("/api/media")
                .header("host", "127.0.0.1:5173")
                .body(Full::new(Bytes::new()))
                .unwrap(),
        )
        .await;
        assert_eq!(text(r).await, "{\"error\":\"forbidden\"}");
    }

    #[tokio::test]
    async fn media_actions_204_503_and_429() {
        let origin = [("origin", "http://127.0.0.1:5173")];
        let (c, media) = ctx_with(Some(TOKEN), true, Arc::new(NoAudio));
        let r = send(&c, page("POST", "/api/media/toggle", &origin)).await;
        assert_eq!(r.status(), 204);
        assert_eq!(r.headers()["cache-control"], "no-store");
        assert_eq!(media.commands.load(Ordering::SeqCst), 1);
        let (c, _) = ctx_with(Some(TOKEN), false, Arc::new(NoAudio));
        let r = send(&c, page("POST", "/api/media/play", &origin)).await;
        assert_eq!(
            (r.status().as_u16(), text(r).await),
            (503, "{\"ok\":false}".into())
        );

        // One in flight: a second command while the first runs is 429.
        let (c, _) = ctx_with(Some(TOKEN), true, Arc::new(NoAudio));
        let first = tokio::spawn({
            let c = c.clone();
            async move {
                send(
                    &c,
                    page(
                        "POST",
                        "/api/media/play",
                        &[("origin", "http://127.0.0.1:5173")],
                    ),
                )
                .await
                .status()
            }
        });
        tokio::task::yield_now().await;
        let second = send(&c, page("POST", "/api/media/pause", &origin)).await;
        assert_eq!(
            (second.status().as_u16(), text(second).await),
            (429, "{\"ok\":false}".into())
        );
        assert_eq!(first.await.unwrap(), 204);
        // Five a second, all at the same fake instant.
        for _ in 0..4 {
            assert_eq!(
                send(&c, page("POST", "/api/media/next", &origin))
                    .await
                    .status(),
                204
            );
        }
        assert_eq!(
            send(&c, page("POST", "/api/media/next", &origin))
                .await
                .status(),
            429
        );
    }

    #[tokio::test]
    async fn a_dropped_command_frees_the_slot() {
        let origin = [("origin", "http://127.0.0.1:5173")];
        let (c, _) = ctx_with(Some(TOKEN), true, Arc::new(NoAudio));
        let mut fut = Box::pin(handle(c.clone(), page("POST", "/api/media/play", &origin)));
        assert!(futures_poll_once(fut.as_mut()).is_none());
        drop(fut);
        // Another 1 s would be needed for the rate window, so check the busy flag only.
        assert!(c.limiter.lock().unwrap().try_start(NOW + 10_000));
    }

    fn futures_poll_once<F: std::future::Future>(f: std::pin::Pin<&mut F>) -> Option<F::Output> {
        let waker = std::task::Waker::noop();
        match f.poll(&mut std::task::Context::from_waker(waker)) {
            std::task::Poll::Ready(v) => Some(v),
            std::task::Poll::Pending => None,
        }
    }

    #[tokio::test]
    async fn audio_availability_and_stream() {
        let frames = Arc::new(std::sync::Mutex::new(Vec::<FrameFn>::new()));
        let (c, _) = ctx_with(Some(TOKEN), true, Arc::new(OkAudio(frames.clone())));
        let r = send(&c, page("GET", "/api/audio", &[])).await;
        assert_eq!(text(r).await, "{\"available\":true,\"reason\":null}");
        let mut r = send(&c, page("GET", "/api/audio/stream", &[])).await;
        assert_eq!(
            r.headers()["content-type"],
            "application/x-ndjson; charset=utf-8"
        );
        assert_eq!(r.headers()["x-accel-buffering"], "no");
        assert_no_cors(&r);
        for _ in 0..20 {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        {
            let emit = frames.lock().unwrap();
            (emit[0])(AudioFrame {
                l: 0.5,
                b: 2.0,
                m: 0.25,
                t: 0.0,
            });
        }
        let line = r
            .body_mut()
            .frame()
            .await
            .unwrap()
            .unwrap()
            .into_data()
            .unwrap();
        assert_eq!(
            &line[..],
            b"{\"l\":0.500,\"b\":1.000,\"m\":0.250,\"t\":0.000}\n"
        );
        c.dispose();
        assert!(
            r.body_mut().frame().await.is_none(),
            "ends when the server closes"
        );
    }

    #[tokio::test]
    async fn audio_without_capture_reports_unsupported_and_ends_the_stream() {
        let c = ctx();
        let r = send(&c, page("GET", "/api/audio", &[])).await;
        assert_eq!(
            text(r).await,
            "{\"available\":false,\"reason\":\"unsupported\"}"
        );
        let mut s = send(&c, page("GET", "/api/audio/stream", &[])).await;
        assert!(s.body_mut().frame().await.is_none());
        let r = send(&c, page("GET", "/api/audio/other", &[])).await;
        assert_eq!(r.status(), 404);
        let r = send(
            &c,
            page("POST", "/api/audio", &[("origin", "http://127.0.0.1:5173")]),
        )
        .await;
        assert_eq!(r.status(), 405);
    }

    #[tokio::test]
    async fn notify_routes() {
        let c = ctx();
        let r = send(&c, page("GET", "/api/notify", &[])).await;
        assert_eq!(text(r).await, "{\"available\":true}");
        let r = send(&c, page("GET", "/api/notify/stream", &[])).await;
        assert_eq!(r.status(), 200);
        assert_eq!(
            r.headers()["content-type"],
            "application/x-ndjson; charset=utf-8"
        );
        let none = ctx_with(None, true, Arc::new(NoAudio)).0;
        let r = send(&none, page("GET", "/api/notify", &[])).await;
        assert_eq!(text(r).await, "{\"available\":false}");
        let r = send(&none, page("GET", "/api/notify/stream", &[])).await;
        assert_eq!(
            (r.status().as_u16(), text(r).await),
            (503, "{\"error\":\"unavailable\"}".into())
        );
        let r = send(&c, page("GET", "/api/notify/x", &[])).await;
        assert_eq!(r.status(), 404);
    }

    #[tokio::test]
    async fn a_bad_token_in_the_environment_counts_as_none() {
        let c = ctx_with(Some("too short"), true, Arc::new(NoAudio)).0;
        let r = send(&c, page("GET", "/api/notify", &[])).await;
        assert_eq!(text(r).await, "{\"available\":false}");
    }

    #[tokio::test]
    async fn webhook_notice_reaches_the_page_stream() {
        let c = ctx();
        let mut stream = send(&c, page("GET", "/api/notify/stream", &[])).await;
        let body = "{\"version\":1,\"id\":\"n1\",\"from\":\"pr-bot\",\"to\":\"illusion\",\"type\":\"ci.failed\",\"priority\":\"urgent\",\"title\":\"Build broke\",\"createdAt\":\"2027-01-15T08:00:00.000Z\"}";
        let ts = (NOW / 1000).to_string();
        let req = Request::builder()
            .method("POST")
            .uri("/homebase/notify")
            .header("host", "127.0.0.1:5173")
            .header("content-type", "application/json")
            .header("content-length", body.len().to_string())
            .header("x-homebase-timestamp", &ts)
            .header("x-homebase-signature", sign(TOKEN, &ts, body.as_bytes()))
            .header("x-homebase-message-id", "n1")
            .body(Full::new(Bytes::from(body)))
            .unwrap();
        let r = send(&c, req).await;
        assert_eq!((r.status().as_u16(), text(r).await), (202, "{}".into()));
        let line = tokio::time::timeout(Duration::from_secs(2), stream.body_mut().frame())
            .await
            .unwrap()
            .unwrap()
            .unwrap()
            .into_data()
            .unwrap();
        let v: serde_json::Value = serde_json::from_slice(&line).unwrap();
        assert_eq!(v["title"], "Build broke");
        assert_eq!(v["type"], "ci.failed");
        assert_eq!(v["priority"], "urgent");
        assert!(v.get("data").is_none());
    }

    #[tokio::test]
    async fn webhook_is_not_a_page_route() {
        let c = ctx();
        // The page guard's client header and Origin do not apply, and its path rules are separate.
        let r = send(&c, page("GET", "/homebase/notify", &[])).await;
        assert_eq!(r.status(), 405);
        assert_eq!(r.headers()["allow"], "POST");
    }

    /// Reads a whole HTTP/1.1 response from a socket that closes after it.
    async fn raw(port: u16, request: &str) -> String {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let mut s = tokio::net::TcpStream::connect(("127.0.0.1", port))
            .await
            .unwrap();
        s.write_all(request.as_bytes()).await.unwrap();
        let mut out = Vec::new();
        tokio::time::timeout(Duration::from_secs(3), s.read_to_end(&mut out))
            .await
            .unwrap()
            .unwrap();
        String::from_utf8_lossy(&out).into_owned()
    }

    struct FakeApp(AtomicUsize);
    impl crate::appmode::AppActions for FakeApp {
        fn switch_mode(&self, _: Mode) -> bool {
            self.0.fetch_add(1, Ordering::SeqCst);
            true
        }
        fn open_settings(&self) {
            self.0.fetch_add(10, Ordering::SeqCst);
        }
        fn shortcut(&self, _: crate::shortcut::Request) -> bool {
            self.0.fetch_add(10_000_000, Ordering::SeqCst);
            false
        }
        fn close_overlay(&self) -> bool {
            false
        }
        fn drag_overlay(&self) -> bool {
            true
        }
        fn show_number(&self, _: u8, _: crate::desktop::layout::Rect) {}
        fn wallpaper_awake(&self, _: bool) {}
        fn autostart_enabled(&self) -> Option<bool> {
            Some(false)
        }
        fn set_autostart(&self, _: bool) -> bool {
            self.0.fetch_add(100, Ordering::SeqCst);
            true
        }
        fn delete_data(&self) -> bool {
            self.0.fetch_add(1000, Ordering::SeqCst);
            true
        }
        fn screens_changed(&self) {
            self.0.fetch_add(10_000, Ordering::SeqCst);
        }
        fn set_secondary_hidden(&self, _: bool) {}
        fn saver_changed(&self) {
            self.0.fetch_add(100_000, Ordering::SeqCst);
        }
        fn saver_preview(&self) -> bool {
            self.0.fetch_add(1_000_000, Ordering::SeqCst);
            true
        }
    }

    fn ctx_with_app(available: bool) -> (Arc<Ctx>, Arc<FakeApp>, Arc<AppService>) {
        let (wake, wake_control) = wake_backend();
        let clock: Clock = Arc::new(|| NOW);
        let app = AppService::new(Arc::clone(&clock), available, Mode::Window);
        let fake = Arc::new(FakeApp(AtomicUsize::new(0)));
        app.set_actions(fake.clone());
        let backends = Backends {
            system: Arc::new(FakeSystem),
            media: Arc::new(FakeMedia {
                commands: AtomicUsize::new(0),
                ok: true,
            }),
            audio: Arc::new(NoAudio),
            wake,
            wake_control,
            update_dir: None,
            update: Arc::new(crate::update::Unsupported),
            update_hub: None,
            app: Arc::clone(&app),
        };
        (Ctx::new(PORT, None, false, backends, clock), fake, app)
    }

    #[tokio::test]
    async fn the_app_routes_answer_state_modes_and_settings() {
        let (c, fake, app) = ctx_with_app(true);
        let r = send(&c, page("GET", "/api/app", &[])).await;
        assert_eq!(r.status(), 200);
        assert_no_cors(&r);
        assert!(text(r)
            .await
            .contains("\"available\":true,\"mode\":\"window\""));
        // The guard comes first: no Origin on a POST, a query, a wrong method.
        for (m, uri, extra, status) in [
            ("POST", "/api/app/mode/background", &[][..], 403),
            ("POST", "/api/app/settings?x=1", &ORIGIN[..], 400),
            ("GET", "/api/app/mode/background", &[][..], 405),
            ("POST", "/api/app", &ORIGIN[..], 405),
        ] {
            let r = send(&c, page(m, uri, extra)).await;
            assert_eq!(r.status(), status, "{m} {uri}");
        }
        assert_eq!(fake.0.load(Ordering::SeqCst), 0);
        let r = send(&c, page("POST", "/api/app/mode/background", &ORIGIN)).await;
        assert_eq!(r.status(), 202);
        assert_eq!(fake.0.load(Ordering::SeqCst), 1);
        // Another switch inside 2 s (the clock is fixed here) is refused.
        app.set_mode(Mode::Background);
        let r = send(&c, page("POST", "/api/app/mode/window", &ORIGIN)).await;
        assert_eq!(r.status(), 429);
        // Same mode again is a no-op answer.
        let r = send(&c, page("POST", "/api/app/mode/background", &ORIGIN)).await;
        assert_eq!(r.status(), 202);
        assert_eq!(fake.0.load(Ordering::SeqCst), 1);
        let r = send(&c, page("POST", "/api/app/settings", &ORIGIN)).await;
        assert_eq!(r.status(), 202);
        assert_eq!(fake.0.load(Ordering::SeqCst), 11);
    }

    #[tokio::test]
    async fn the_start_up_routes_check_first_then_act_and_rate_limit() {
        let (c, fake, _app) = ctx_with_app(true);
        let r = send(&c, page("GET", "/api/app", &[])).await;
        assert!(text(r).await.ends_with(
            "\"autostart\":false,\"shortcut\":\"ctrl-alt-i\",\"shortcutActive\":false,\"screens\":[],\"span\":false,\"canSpan\":false,\"saverAvailable\":true,\"saverOn\":false,\"saverAfter\":10,\"saverLook\":\"same\",\"seeThrough\":0,\"desktop\":true}"
        ));
        // The guard comes first, for every one of them.
        for path in [
            "/api/app/autostart/on",
            "/api/app/shortcut/set/f8",
            "/api/app/overlay/close",
            "/api/app/overlay/drag",
            "/api/app/apply/on/5/same/0",
            "/api/app/see-through/40",
            "/api/app/delete-data",
        ] {
            for (m, uri, extra, status) in [
                ("POST", path.to_string(), &[][..], 403),
                ("POST", format!("{path}?x=1"), &ORIGIN[..], 400),
                ("GET", path.to_string(), &[][..], 405),
            ] {
                let r = send(&c, page(m, &uri, extra)).await;
                assert_eq!(r.status(), status, "{m} {uri}");
            }
        }
        assert_eq!(fake.0.load(Ordering::SeqCst), 0, "nothing ran");
        // No data folder here, so the saved choices answer 409; autostart goes to the system.
        let r = send(&c, page("POST", "/api/app/autostart/on", &ORIGIN)).await;
        assert_eq!(r.status(), 202);
        assert_eq!(fake.0.load(Ordering::SeqCst), 100);
        let r = send(&c, page("POST", "/api/app/autostart/off", &ORIGIN)).await;
        assert_eq!(
            r.status(),
            429,
            "same group inside 1 s (the clock is fixed)"
        );
        let r = send(&c, page("POST", "/api/app/apply/on/5/same/0", &ORIGIN)).await;
        assert_eq!(r.status(), 409, "no data folder to save in");
        // The fake's answers: the overlay is not showing, the drag starts, the shortcut is
        // refused; the shortcut gap is shared (the clock is fixed).
        for (path, status) in [
            ("/api/app/overlay/close", 409),
            ("/api/app/overlay/drag", 202),
            ("/api/app/overlay/drag", 429),
            ("/api/app/shortcut/set/f8", 409),
            ("/api/app/shortcut/off", 429),
            ("/api/app/shortcut/record/off", 409),
            ("/api/app/start-in/window", 404),
            ("/api/app/start-hidden/on", 404),
        ] {
            let r = send(&c, page("POST", path, &ORIGIN)).await;
            assert_eq!(r.status(), status, "{path}");
        }
        assert_eq!(fake.0.load(Ordering::SeqCst), 20_000_100);
        let r = send(&c, page("POST", "/api/app/see-through/40", &ORIGIN)).await;
        assert_eq!(r.status(), 409, "no data folder to save in");
        // Not in the list: 404 at the path allow-list.
        for path in [
            "/api/app/see-through/05",
            "/api/app/see-through/76",
            "/api/app/see-through/-5",
            "/api/app/see-through/",
        ] {
            let r = send(&c, page("POST", path, &ORIGIN)).await;
            assert_eq!(r.status(), 404, "{path}");
        }
        let r = send(&c, page("POST", "/api/app/delete-data", &ORIGIN)).await;
        assert_eq!(r.status(), 202);
        assert_eq!(fake.0.load(Ordering::SeqCst), 20_001_100);
    }

    #[tokio::test]
    async fn the_screen_routes_check_first_and_are_refused_without_screens() {
        let (c, fake, app) = ctx_with_app(true);
        for path in [
            "/api/app/screen/1/nothing",
            "/api/app/screen/2/look/focus",
            "/api/app/span/on",
        ] {
            for (m, uri, extra, status) in [
                ("POST", path.to_string(), &[][..], 403),
                ("POST", format!("{path}?x=1"), &ORIGIN[..], 400),
                ("GET", path.to_string(), &[][..], 405),
            ] {
                let r = send(&c, page(m, &uri, extra)).await;
                assert_eq!(r.status(), status, "{m} {uri}");
            }
        }
        // Not in the allow-list: 404, before anything else.
        for path in [
            "/api/app/screen/0/same",
            "/api/app/screen/8/same",
            "/api/app/screen/1/look/Bad",
            "/api/app/screen/1/same/",
        ] {
            let r = send(&c, page("POST", path, &ORIGIN)).await;
            assert_eq!(r.status(), 404, "{path}");
        }
        assert_eq!(fake.0.load(Ordering::SeqCst), 0, "nothing ran");
        // Window mode has no screens to choose from: 409, and nothing is rebuilt.
        let r = send(&c, page("POST", "/api/app/screen/1/nothing", &ORIGIN)).await;
        assert_eq!(r.status(), 409);
        let r = send(&c, page("POST", "/api/app/span/on", &ORIGIN)).await;
        assert_eq!(r.status(), 409);
        assert_eq!(fake.0.load(Ordering::SeqCst), 0);
        // Background mode with two screens (no data folder, so the choice cannot be saved yet).
        app.set_mode(Mode::Background);
        app.set_screens(two_screens(), true);
        let r = send(&c, page("GET", "/api/app", &[])).await;
        let body = text(r).await;
        assert!(
            body.contains("\"screens\":[{\"index\":0,\"primary\":true,"),
            "{body}"
        );
        assert!(body.contains("\"canSpan\":true"), "{body}");
        let r = send(&c, page("POST", "/api/app/screen/1/nothing", &ORIGIN)).await;
        assert_eq!(r.status(), 409, "nowhere to save");
        // The next screen along does not exist.
        let r = send(&c, page("POST", "/api/app/screen/2/nothing", &ORIGIN)).await;
        assert_eq!(r.status(), 409);
        assert_eq!(fake.0.load(Ordering::SeqCst), 0);
    }

    fn two_screens() -> Vec<crate::screens::Screen> {
        use crate::desktop::layout::Rect;
        use crate::screens::{arrange, RawMonitor};
        arrange(
            vec![
                RawMonitor {
                    name: "A".into(),
                    rect: Rect::new(0, 0, 1920, 1080),
                },
                RawMonitor {
                    name: "B".into(),
                    rect: Rect::new(1920, 0, 3840, 1080),
                },
            ],
            None,
        )
    }

    #[tokio::test]
    async fn the_start_up_routes_are_refused_when_unavailable() {
        let (c, fake, _app) = ctx_with_app(false);
        for path in [
            "/api/app/autostart/on",
            "/api/app/screen/0/number",
            "/api/app/apply/off/1/same/0",
            "/api/app/see-through/40",
        ] {
            let r = send(&c, page("POST", path, &ORIGIN)).await;
            assert_eq!(r.status(), 409, "{path}");
        }
        assert_eq!(fake.0.load(Ordering::SeqCst), 0);
        // Deleting the data does not need background support.
        let r = send(&c, page("POST", "/api/app/delete-data", &ORIGIN)).await;
        assert_eq!(r.status(), 202);
        assert_eq!(fake.0.load(Ordering::SeqCst), 1000);
    }

    #[tokio::test]
    async fn the_app_mode_is_refused_when_unavailable_and_the_stream_works() {
        let (c, fake, app) = ctx_with_app(false);
        let r = send(&c, page("POST", "/api/app/mode/background", &ORIGIN)).await;
        assert_eq!(r.status(), 409);
        assert_eq!(fake.0.load(Ordering::SeqCst), 0);
        let mut stream = send(&c, page("GET", "/api/app/stream", &[])).await;
        assert_eq!(stream.status(), 200);
        let f = stream.body_mut().frame().await.unwrap().unwrap();
        let first = String::from_utf8(f.into_data().unwrap().to_vec()).unwrap();
        assert!(
            first.starts_with("{\"type\":\"state\",\"available\":false"),
            "{first}"
        );
        app.command(crate::appmode::Command::NextObject);
        let f = stream.body_mut().frame().await.unwrap().unwrap();
        let second = String::from_utf8(f.into_data().unwrap().to_vec()).unwrap();
        assert!(second.contains("next-object"), "{second}");
        // Closing the server ends it.
        c.dispose();
        assert!(stream.body_mut().frame().await.is_none());
    }

    #[tokio::test]
    async fn serves_over_a_real_loopback_socket() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let clock: Clock = Arc::new(|| NOW);
        let (wake, wake_control) = wake_backend();
        let backends = Backends {
            system: Arc::new(FakeSystem),
            media: Arc::new(FakeMedia {
                commands: AtomicUsize::new(0),
                ok: true,
            }),
            audio: Arc::new(NoAudio),
            wake,
            wake_control,
            update_dir: None,
            update: Arc::new(crate::update::Unsupported),
            update_hub: None,
            app: AppService::new(Arc::clone(&clock), false, Mode::Window),
        };
        let c = Ctx::new(port, None, false, backends, clock);
        let (stop, stopped) = watch::channel(false);
        let task = tokio::spawn(serve(listener, c, stopped));

        let r = raw(
            port,
            &format!("GET / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"),
        )
        .await;
        assert!(
            r.starts_with("HTTP/1.1 200 OK"),
            "{}",
            &r[..r.len().min(200)]
        );
        assert!(r.to_ascii_lowercase().contains("content-type: text/html"));
        let r = raw(port, "GET /api/media HTTP/1.1\r\nHost: evil.test\r\nX-Illusion-Client: 1\r\nConnection: close\r\n\r\n").await;
        assert!(r.starts_with("HTTP/1.1 403"), "{r}");
        assert!(!r.to_ascii_lowercase().contains("access-control"));
        let r = raw(port, &format!("GET /api/media HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nHost: 127.0.0.1:{port}\r\nX-Illusion-Client: 1\r\nConnection: close\r\n\r\n")).await;
        assert!(r.starts_with("HTTP/1.1 403"), "two Host headers: {r}");
        let r = raw(port, &format!("GET /api/media HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nX-Illusion-Client: 1\r\nConnection: close\r\n\r\n")).await;
        assert!(r.starts_with("HTTP/1.1 200"), "{r}");
        assert!(r.contains("\"available\":true"));
        // The webhook has no token here.
        let r = raw(port, &format!("POST /homebase/notify HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")).await;
        assert!(r.starts_with("HTTP/1.1 503"), "{r}");

        stop.send(true).unwrap();
        tokio::time::timeout(Duration::from_secs(3), task)
            .await
            .unwrap()
            .unwrap();
    }
}
