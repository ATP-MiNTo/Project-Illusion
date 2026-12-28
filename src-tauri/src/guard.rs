//! Zero-trust checks for every page request to the helper's routes, in a fixed order, failing
//! closed. A port of `services/system-helper/src/media/guard.ts` and `handler.ts`.

use crate::appmode::{self, Pref};
use crate::saver::{self, SaverPref, SaverPrefs};
use crate::screens::{Choice, LookId};
use crate::shortcut::{self, Combo};
use hyper::header::{HeaderMap, HeaderName};
use std::collections::VecDeque;

pub const SYSTEM_PATH: &str = "/api/system";
pub const MEDIA_PATH: &str = "/api/media";
pub const AUDIO_PATH: &str = "/api/audio";
pub const AUDIO_STREAM_PATH: &str = "/api/audio/stream";
pub const WAKE_PATH: &str = "/api/wake";
pub const WAKE_ON_PATH: &str = "/api/wake/on";
pub const WAKE_OFF_PATH: &str = "/api/wake/off";
pub const UPDATE_PATH: &str = "/api/update";
pub const UPDATE_CHECK_PATH: &str = "/api/update/check";
pub const UPDATE_INSTALL_PATH: &str = "/api/update/install";
pub const UPDATE_DOWNLOAD_PATH: &str = "/api/update/download";
pub const UPDATE_DEFER_PATH: &str = "/api/update/defer";
pub const UPDATE_SEEN_PATH: &str = "/api/update/seen";
pub const NOTIFY_API_PATH: &str = "/api/notify";
pub const NOTIFY_STREAM_PATH: &str = "/api/notify/stream";
pub const APP_PATH: &str = "/api/app";
pub const APP_STREAM_PATH: &str = "/api/app/stream";
pub const APP_MODE_WINDOW_PATH: &str = "/api/app/mode/window";
pub const APP_MODE_BACKGROUND_PATH: &str = "/api/app/mode/background";
pub const APP_SETTINGS_PATH: &str = "/api/app/settings";
pub const APP_AUTOSTART_ON_PATH: &str = "/api/app/autostart/on";
pub const APP_AUTOSTART_OFF_PATH: &str = "/api/app/autostart/off";
pub const APP_SPAN_ON_PATH: &str = "/api/app/span/on";
pub const APP_SPAN_OFF_PATH: &str = "/api/app/span/off";
/// `POST /api/app/screen/<1 to 7>/same`, `/nothing` and `/look/<id>`, and `/<0 to 7>/number`.
pub const APP_SCREEN_PREFIX: &str = "/api/app/screen/";
pub const APP_SAVER_ON_PATH: &str = "/api/app/saver/on";
pub const APP_SAVER_OFF_PATH: &str = "/api/app/saver/off";
pub const APP_SAVER_PREVIEW_PATH: &str = "/api/app/saver/preview";
/// `POST /api/app/saver/after/<1|5|10|15|30>` and `/look/same|<id>`.
pub const APP_SAVER_AFTER_PREFIX: &str = "/api/app/saver/after/";
pub const APP_SAVER_LOOK_PREFIX: &str = "/api/app/saver/look/";
/// `POST /api/app/see-through/<0 to 75, step 5>`.
pub const APP_SEE_THROUGH_PREFIX: &str = "/api/app/see-through/";
pub const APP_DELETE_DATA_PATH: &str = "/api/app/delete-data";
pub const APP_OVERLAY_CLOSE_PATH: &str = "/api/app/overlay/close";
pub const APP_OVERLAY_DRAG_PATH: &str = "/api/app/overlay/drag";
pub const APP_SHORTCUT_OFF_PATH: &str = "/api/app/shortcut/off";
pub const APP_SHORTCUT_DEFAULT_PATH: &str = "/api/app/shortcut/default";
pub const APP_SHORTCUT_RECORD_ON_PATH: &str = "/api/app/shortcut/record/on";
pub const APP_SHORTCUT_RECORD_OFF_PATH: &str = "/api/app/shortcut/record/off";
/// `POST /api/app/shortcut/set/<combo>` (the grammar is in `shortcut.rs`).
pub const APP_SHORTCUT_SET_PREFIX: &str = "/api/app/shortcut/set/";
/// `POST /api/app/apply/<on|off>/<minutes>/<same|look id>/<see-through>`.
pub const APP_APPLY_PREFIX: &str = "/api/app/apply/";
pub const CLIENT_HEADER: &str = "x-illusion-client";

/// The only commands the helper will ever send to a media player.
#[cfg(test)]
pub const MEDIA_ACTIONS: [&str; 6] = ["play", "pause", "toggle", "next", "previous", "restart"];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MediaAction {
    Play,
    Pause,
    Toggle,
    Next,
    Previous,
    Restart,
}

impl MediaAction {
    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "play" => Some(Self::Play),
            "pause" => Some(Self::Pause),
            "toggle" => Some(Self::Toggle),
            "next" => Some(Self::Next),
            "previous" => Some(Self::Previous),
            "restart" => Some(Self::Restart),
            _ => None,
        }
    }
}

/// The slice of a request the checks read. `target` is the request target: path and query.
pub struct GuardInput<'a> {
    pub method: &'a str,
    pub target: &'a str,
    pub headers: &'a HeaderMap,
    pub port: u16,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Route {
    State,
    Action(MediaAction),
    Audio,
    AudioStream,
    Wake,
    /// `POST /api/wake/on`: the page wants the screen kept awake.
    WakeOn,
    /// `POST /api/wake/off`: it does not.
    WakeOff,
    /// `GET /api/update`: the cached update state.
    Update,
    /// `POST /api/update/check`.
    UpdateCheck,
    /// `POST /api/update/install`.
    UpdateInstall,
    /// `POST /api/update/download`: download now (install when the person says so).
    UpdateDownload,
    /// `POST /api/update/defer`: download (or keep what was downloaded) for the next start.
    UpdateDefer,
    /// `POST /api/update/seen`: the page has shown the what's-new dialog.
    UpdateSeen,
    Notify,
    NotifyStream,
    /// `GET /api/app`: the mode and what the desktop code detects.
    App,
    /// `GET /api/app/stream`: state changes and tray commands.
    AppStream,
    /// `POST /api/app/mode/window`.
    AppModeWindow,
    /// `POST /api/app/mode/background`.
    AppModeBackground,
    /// `POST /api/app/settings`: show the settings window.
    AppSettings,
    /// `POST /api/app/autostart/...`, `/screen/<n>/...`, `/span/...`, `/saver/...`,
    /// `/see-through/<n>` and `/apply/...`.
    AppPref(Pref),
    /// `POST /api/app/shortcut/...`.
    AppShortcut(shortcut::Request),
    /// `POST /api/app/overlay/close`.
    AppOverlayClose,
    /// `POST /api/app/overlay/drag`: the person drags the overlay by its header.
    AppOverlayDrag,
    /// `POST /api/app/delete-data`: remove the app's data and quit.
    AppDeleteData,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Deny {
    pub status: u16,
    pub allow: Option<&'static str>,
}

pub type Verdict = Result<Route, Deny>;

const fn deny(status: u16) -> Deny {
    Deny {
        status,
        allow: None,
    }
}

/// The path of a request target, without the query.
pub fn path_of(target: &str) -> &str {
    target.split('?').next().unwrap_or("")
}

fn under(target: &str, base: &str) -> bool {
    let path = path_of(target);
    path == base || (path.starts_with(base) && path.as_bytes().get(base.len()) == Some(&b'/'))
}

pub fn is_media_path(target: &str) -> bool {
    under(target, MEDIA_PATH)
}

pub fn is_audio_path(target: &str) -> bool {
    under(target, AUDIO_PATH)
}

pub fn is_wake_path(target: &str) -> bool {
    under(target, WAKE_PATH)
}

pub fn is_update_path(target: &str) -> bool {
    under(target, UPDATE_PATH)
}

pub fn is_app_path(target: &str) -> bool {
    under(target, APP_PATH)
}

pub fn is_notify_api_path(target: &str) -> bool {
    under(target, NOTIFY_API_PATH)
}

/// A header read as one string. Absent is `None`. Repeated headers are joined with ", " so any
/// equality check against a fixed value fails closed.
pub fn header_value(headers: &HeaderMap, name: &str) -> Option<String> {
    let name = HeaderName::from_bytes(name.as_bytes()).ok()?;
    let mut values = headers.get_all(&name).iter();
    let first = values.next()?;
    let mut out = String::from_utf8_lossy(first.as_bytes()).into_owned();
    for v in values {
        out.push_str(", ");
        out.push_str(&String::from_utf8_lossy(v.as_bytes()));
    }
    Some(out)
}

/// The Host must be this machine's loopback address or `localhost`, with the served port.
pub fn is_allowed_host(host: Option<&str>, port: u16) -> bool {
    match host {
        None => false,
        Some(h) => {
            let h = h.to_ascii_lowercase();
            h == format!("127.0.0.1:{port}") || h == format!("localhost:{port}")
        }
    }
}

/// Exactly one Host header, and an allowed one.
pub fn host_ok(headers: &HeaderMap, port: u16) -> bool {
    headers.get_all("host").iter().count() == 1
        && is_allowed_host(header_value(headers, "host").as_deref(), port)
}

/// `<n>/same`, `<n>/nothing`, `<n>/look/<id>` or `<n>/number` (the part after
/// `/api/app/screen/`): `n` is one digit (no sign, no leading zero) from 1 to 7, and also 0 (the
/// main screen) for `number`; `id` matches `^[a-z0-9-]{1,40}$`. Anything else, including an empty
/// or extra segment, is not a route.
fn app_screen(rest: &str) -> Option<Pref> {
    let mut parts = rest.split('/');
    let index = match parts.next()?.as_bytes() {
        [digit @ b'0'..=b'7'] => digit - b'0',
        _ => return None,
    };
    let choice = match (parts.next()?, parts.next(), parts.next()) {
        ("number", None, None) => return Some(Pref::Number(index)),
        _ if index == 0 => return None,
        ("same", None, None) => Choice::Same,
        ("nothing", None, None) => Choice::Nothing,
        ("look", Some(id), None) => Choice::Look(LookId::parse(id)?),
        _ => return None,
    };
    Some(Pref::Screen(index, choice))
}

/// `<on|off>/<minutes>/<same|id>/<see-through>` (the part after `/api/app/apply/`), each in the
/// form its own route takes.
fn app_apply(rest: &str) -> Option<Pref> {
    let mut parts = rest.split('/');
    let on = match parts.next()? {
        "on" => true,
        "off" => false,
        _ => return None,
    };
    let after_min = saver::parse_after(parts.next()?)?;
    let look = look_choice(parts.next()?)?;
    let see_through = appmode::parse_see_through(parts.next()?)?;
    parts.next().is_none().then_some(Pref::Apply(
        SaverPrefs {
            on,
            after_min,
            look,
        },
        see_through,
    ))
}

fn app_shortcut(path: &str) -> Option<shortcut::Request> {
    if let Some(combo) = path.strip_prefix(APP_SHORTCUT_SET_PREFIX) {
        return Combo::parse(combo).map(shortcut::Request::Set);
    }
    Some(match path {
        APP_SHORTCUT_OFF_PATH => shortcut::Request::Off,
        APP_SHORTCUT_DEFAULT_PATH => shortcut::Request::Default,
        APP_SHORTCUT_RECORD_ON_PATH => shortcut::Request::RecordOn,
        APP_SHORTCUT_RECORD_OFF_PATH => shortcut::Request::RecordOff,
        _ => return None,
    })
}

/// `same` or a preset id. `same` is reserved: a preset with that id cannot be chosen for the
/// screensaver.
fn look_choice(text: &str) -> Option<Choice> {
    if text == "same" {
        return Some(Choice::Same);
    }
    LookId::parse(text).map(Choice::Look)
}

/// The choices the page changes, by their exact paths.
fn app_pref(path: &str) -> Option<Pref> {
    if let Some(rest) = path.strip_prefix(APP_SAVER_AFTER_PREFIX) {
        return saver::parse_after(rest).map(|m| Pref::Saver(SaverPref::After(m)));
    }
    if let Some(rest) = path.strip_prefix(APP_SEE_THROUGH_PREFIX) {
        return appmode::parse_see_through(rest).map(Pref::SeeThrough);
    }
    if let Some(rest) = path.strip_prefix(APP_SAVER_LOOK_PREFIX) {
        return look_choice(rest).map(|look| Pref::Saver(SaverPref::Look(look)));
    }
    if let Some(rest) = path.strip_prefix(APP_APPLY_PREFIX) {
        return app_apply(rest);
    }
    if let Some(rest) = path.strip_prefix(APP_SCREEN_PREFIX) {
        return app_screen(rest);
    }
    Some(match path {
        APP_SAVER_ON_PATH => Pref::Saver(SaverPref::On(true)),
        APP_SAVER_OFF_PATH => Pref::Saver(SaverPref::On(false)),
        APP_SAVER_PREVIEW_PATH => Pref::SaverPreview,
        APP_SPAN_ON_PATH => Pref::Span(true),
        APP_SPAN_OFF_PATH => Pref::Span(false),
        APP_AUTOSTART_ON_PATH => Pref::Autostart(true),
        APP_AUTOSTART_OFF_PATH => Pref::Autostart(false),
        _ => return None,
    })
}

/// Zero-trust checks for the media, audio, wake, update, notice and app routes, in a fixed order: path, Host,
/// method, query, client header, Origin, Sec-Fetch-Site, body.
pub fn check_request(req: &GuardInput<'_>) -> Verdict {
    let query_at = req.target.find('?');
    let path = path_of(req.target);

    // 1. Path: exactly one of the allow-listed paths.
    let route = if path == MEDIA_PATH {
        Route::State
    } else if let Some(name) = path.strip_prefix("/api/media/") {
        match MediaAction::parse(name) {
            Some(action) => Route::Action(action),
            None => return Err(deny(404)),
        }
    } else if path == AUDIO_PATH {
        Route::Audio
    } else if path == AUDIO_STREAM_PATH {
        Route::AudioStream
    } else if path == WAKE_PATH {
        Route::Wake
    } else if path == WAKE_ON_PATH {
        Route::WakeOn
    } else if path == WAKE_OFF_PATH {
        Route::WakeOff
    } else if path == UPDATE_PATH {
        Route::Update
    } else if path == UPDATE_CHECK_PATH {
        Route::UpdateCheck
    } else if path == UPDATE_INSTALL_PATH {
        Route::UpdateInstall
    } else if path == UPDATE_DOWNLOAD_PATH {
        Route::UpdateDownload
    } else if path == UPDATE_DEFER_PATH {
        Route::UpdateDefer
    } else if path == UPDATE_SEEN_PATH {
        Route::UpdateSeen
    } else if path == NOTIFY_API_PATH {
        Route::Notify
    } else if path == NOTIFY_STREAM_PATH {
        Route::NotifyStream
    } else if path == APP_PATH {
        Route::App
    } else if path == APP_STREAM_PATH {
        Route::AppStream
    } else if path == APP_MODE_WINDOW_PATH {
        Route::AppModeWindow
    } else if path == APP_MODE_BACKGROUND_PATH {
        Route::AppModeBackground
    } else if path == APP_SETTINGS_PATH {
        Route::AppSettings
    } else if let Some(pref) = app_pref(path) {
        Route::AppPref(pref)
    } else if path == APP_DELETE_DATA_PATH {
        Route::AppDeleteData
    } else if path == APP_OVERLAY_CLOSE_PATH {
        Route::AppOverlayClose
    } else if path == APP_OVERLAY_DRAG_PATH {
        Route::AppOverlayDrag
    } else if let Some(request) = app_shortcut(path) {
        Route::AppShortcut(request)
    } else {
        return Err(deny(404));
    };
    let read_only = !matches!(
        route,
        Route::Action(_)
            | Route::WakeOn
            | Route::WakeOff
            | Route::UpdateCheck
            | Route::UpdateInstall
            | Route::UpdateDownload
            | Route::UpdateDefer
            | Route::UpdateSeen
            | Route::AppModeWindow
            | Route::AppModeBackground
            | Route::AppSettings
            | Route::AppPref(_)
            | Route::AppShortcut(_)
            | Route::AppOverlayClose
            | Route::AppOverlayDrag
            | Route::AppDeleteData
    );

    // 2. Host: this machine's loopback name with the served port. One Host header only.
    if !host_ok(req.headers, req.port) {
        return Err(deny(403));
    }

    // 3. Method: GET for a read, POST for an action. OPTIONS is refused like the rest.
    let wanted = if read_only { "GET" } else { "POST" };
    if req.method != wanted {
        return Err(Deny {
            status: 405,
            allow: Some(wanted),
        });
    }

    // 4. No query string.
    if query_at.is_some() {
        return Err(deny(400));
    }

    // 5. A header no plain form or image request can send. It forces a CORS preflight.
    if header_value(req.headers, CLIENT_HEADER).as_deref() != Some("1") {
        return Err(deny(403));
    }

    // 6. Origin: this page only. A POST must carry one.
    match header_value(req.headers, "origin") {
        None => {
            if !read_only {
                return Err(deny(403));
            }
        }
        Some(origin) => {
            let port = req.port;
            if origin != format!("http://127.0.0.1:{port}")
                && origin != format!("http://localhost:{port}")
            {
                return Err(deny(403));
            }
        }
    }

    // 7. Fetch metadata: same-origin only. A direct GET (no page) reports `none`.
    if let Some(site) = header_value(req.headers, "sec-fetch-site") {
        if site != "same-origin" && !(read_only && site == "none") {
            return Err(deny(403));
        }
    }

    // 8. No body: no Content-Length above 0 and no Transfer-Encoding.
    if req.headers.contains_key("transfer-encoding") {
        return Err(deny(400));
    }
    if let Some(length) = header_value(req.headers, "content-length") {
        if length != "0" {
            return Err(deny(400));
        }
    }

    Ok(route)
}

/// The JSON error text for a denied status.
pub fn deny_text(status: u16) -> &'static str {
    match status {
        400 => "bad request",
        403 => "forbidden",
        404 => "not found",
        _ => "method not allowed",
    }
}

/// At most one command at a time and at most `max` starts in any one `window_ms`.
pub struct ActionLimiter {
    busy: bool,
    starts: VecDeque<u64>,
    max: usize,
    window_ms: u64,
}

impl ActionLimiter {
    pub fn new(max: usize, window_ms: u64) -> Self {
        Self {
            busy: false,
            starts: VecDeque::new(),
            max,
            window_ms,
        }
    }

    pub fn try_start(&mut self, now: u64) -> bool {
        if self.busy {
            return false;
        }
        while let Some(first) = self.starts.front() {
            if now.saturating_sub(*first) >= self.window_ms {
                self.starts.pop_front();
            } else {
                break;
            }
        }
        if self.starts.len() >= self.max {
            return false;
        }
        self.starts.push_back(now);
        self.busy = true;
        true
    }

    pub fn finish(&mut self) {
        self.busy = false;
    }
}

impl Default for ActionLimiter {
    fn default() -> Self {
        Self::new(5, 1000)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use hyper::header::HeaderValue;

    const PORT: u16 = 5173;

    fn headers(pairs: &[(&str, &str)]) -> HeaderMap {
        let mut h = HeaderMap::new();
        for (k, v) in pairs {
            h.append(
                HeaderName::from_bytes(k.as_bytes()).unwrap(),
                HeaderValue::from_str(v).unwrap(),
            );
        }
        h
    }

    fn good() -> Vec<(&'static str, &'static str)> {
        vec![("host", "127.0.0.1:5173"), ("x-illusion-client", "1")]
    }

    fn run(method: &str, target: &str, pairs: &[(&str, &str)]) -> Verdict {
        let h = headers(pairs);
        check_request(&GuardInput {
            method,
            target,
            headers: &h,
            port: PORT,
        })
    }

    #[test]
    fn accepts_a_page_get() {
        assert_eq!(run("GET", "/api/media", &good()), Ok(Route::State));
        assert_eq!(run("GET", "/api/audio", &good()), Ok(Route::Audio));
        assert_eq!(
            run("GET", "/api/audio/stream", &good()),
            Ok(Route::AudioStream)
        );
        assert_eq!(run("GET", "/api/wake", &good()), Ok(Route::Wake));
        assert_eq!(run("GET", "/api/update", &good()), Ok(Route::Update));
        assert_eq!(run("GET", "/api/notify", &good()), Ok(Route::Notify));
        assert_eq!(
            run("GET", "/api/notify/stream", &good()),
            Ok(Route::NotifyStream)
        );
        assert_eq!(run("GET", "/api/app", &good()), Ok(Route::App));
        assert_eq!(run("GET", "/api/app/stream", &good()), Ok(Route::AppStream));
    }

    #[test]
    fn accepts_localhost_host_and_none_fetch_site_on_reads() {
        let mut p = vec![("host", "LocalHost:5173"), ("x-illusion-client", "1")];
        p.push(("sec-fetch-site", "none"));
        assert_eq!(run("GET", "/api/media", &p), Ok(Route::State));
    }

    #[test]
    fn path_comes_first() {
        // Everything else is wrong too, but the path answer wins.
        assert_eq!(run("DELETE", "/api/media/nope?x=1", &[]), Err(deny(404)));
        assert_eq!(run("GET", "/api/media/", &good()), Err(deny(404)));
        assert_eq!(run("GET", "/api/audio/other", &good()), Err(deny(404)));
        assert_eq!(run("GET", "/api/notify/other", &good()), Err(deny(404)));
        assert_eq!(run("GET", "/api/wake/other", &good()), Err(deny(404)));
        assert_eq!(run("GET", "/api/wakex", &good()), Err(deny(404)));
        assert_eq!(run("GET", "/api/mediax", &good()), Err(deny(404)));
    }

    #[test]
    fn the_source_pull_route_is_not_here() {
        // `POST /api/update/pull` is the Node helper's only; the desktop app has no such route.
        let mut pairs = good();
        pairs.push(("origin", "http://127.0.0.1:5173"));
        pairs.push(("sec-fetch-site", "same-origin"));
        assert_eq!(run("POST", "/api/update/pull", &pairs), Err(deny(404)));
        assert_eq!(run("GET", "/api/update/pull", &good()), Err(deny(404)));
    }

    #[test]
    fn host_comes_before_method() {
        assert_eq!(
            run("PUT", "/api/media", &[("host", "evil.test:5173")]),
            Err(deny(403))
        );
        assert_eq!(
            run("GET", "/api/media", &[("x-illusion-client", "1")]),
            Err(deny(403))
        );
        assert_eq!(
            run(
                "GET",
                "/api/media",
                &[
                    ("host", "127.0.0.1:5173"),
                    ("host", "127.0.0.1:5173"),
                    ("x-illusion-client", "1")
                ]
            ),
            Err(deny(403))
        );
        assert_eq!(
            run(
                "GET",
                "/api/media",
                &[("host", "127.0.0.1:80"), ("x-illusion-client", "1")]
            ),
            Err(deny(403))
        );
    }

    #[test]
    fn method_comes_before_query() {
        let get = Err(Deny {
            status: 405,
            allow: Some("GET"),
        });
        assert_eq!(run("POST", "/api/media?x=1", &good()), get);
        assert_eq!(run("OPTIONS", "/api/media", &good()), get);
        let post = Err(Deny {
            status: 405,
            allow: Some("POST"),
        });
        assert_eq!(run("GET", "/api/media/play", &good()), post);
        assert_eq!(run("OPTIONS", "/api/media/play", &good()), post);
    }

    #[test]
    fn query_comes_before_client_header() {
        assert_eq!(
            run("GET", "/api/media?x=1", &[("host", "127.0.0.1:5173")]),
            Err(deny(400))
        );
        assert_eq!(run("GET", "/api/media?", &good()), Err(deny(400)));
    }

    #[test]
    fn client_header_must_be_exactly_one() {
        assert_eq!(
            run("GET", "/api/media", &[("host", "127.0.0.1:5173")]),
            Err(deny(403))
        );
        assert_eq!(
            run(
                "GET",
                "/api/media",
                &[("host", "127.0.0.1:5173"), ("x-illusion-client", "2")]
            ),
            Err(deny(403))
        );
        assert_eq!(
            run(
                "GET",
                "/api/media",
                &[
                    ("host", "127.0.0.1:5173"),
                    ("x-illusion-client", "1"),
                    ("x-illusion-client", "1")
                ]
            ),
            Err(deny(403))
        );
    }

    #[test]
    fn origin_rules() {
        let mut p = good();
        p.push(("origin", "http://evil.test"));
        assert_eq!(run("GET", "/api/media", &p), Err(deny(403)));
        let mut p = good();
        p.push(("origin", "http://localhost:5173"));
        assert_eq!(run("GET", "/api/media", &p), Ok(Route::State));
        // A POST must carry an Origin.
        assert_eq!(run("POST", "/api/media/play", &good()), Err(deny(403)));
        let mut p = good();
        p.push(("origin", "http://127.0.0.1:5173"));
        assert_eq!(
            run("POST", "/api/media/play", &p),
            Ok(Route::Action(MediaAction::Play))
        );
    }

    #[test]
    fn fetch_site_rules() {
        let mut p = good();
        p.push(("sec-fetch-site", "cross-site"));
        assert_eq!(run("GET", "/api/media", &p), Err(deny(403)));
        let mut p = good();
        p.push(("sec-fetch-site", "same-site"));
        assert_eq!(run("GET", "/api/media", &p), Err(deny(403)));
        let mut p = good();
        p.extend([
            ("origin", "http://127.0.0.1:5173"),
            ("sec-fetch-site", "none"),
        ]);
        assert_eq!(run("POST", "/api/media/play", &p), Err(deny(403)));
        let mut p = good();
        p.extend([
            ("origin", "http://127.0.0.1:5173"),
            ("sec-fetch-site", "same-origin"),
        ]);
        assert_eq!(
            run("POST", "/api/media/pause", &p),
            Ok(Route::Action(MediaAction::Pause))
        );
    }

    #[test]
    fn body_is_refused_last() {
        let mut p = good();
        p.push(("content-length", "5"));
        assert_eq!(run("GET", "/api/media", &p), Err(deny(400)));
        let mut p = good();
        p.push(("content-length", "0"));
        assert_eq!(run("GET", "/api/media", &p), Ok(Route::State));
        let mut p = good();
        p.push(("transfer-encoding", "chunked"));
        assert_eq!(run("GET", "/api/media", &p), Err(deny(400)));
    }

    #[test]
    fn only_six_actions() {
        for name in MEDIA_ACTIONS {
            let mut p = good();
            p.push(("origin", "http://127.0.0.1:5173"));
            assert!(run("POST", &format!("/api/media/{name}"), &p).is_ok());
        }
        assert_eq!(run("POST", "/api/media/stop", &good()), Err(deny(404)));
        assert_eq!(run("POST", "/api/media/Play", &good()), Err(deny(404)));
    }

    #[test]
    fn limiter_one_in_flight_and_five_a_second() {
        let mut l = ActionLimiter::default();
        assert!(l.try_start(0));
        assert!(!l.try_start(1), "one in flight");
        l.finish();
        for t in 1..5 {
            assert!(l.try_start(t));
            l.finish();
        }
        assert!(!l.try_start(10), "sixth start in a second");
        assert!(l.try_start(1000), "window moved on");
    }

    fn page_post() -> Vec<(&'static str, &'static str)> {
        let mut p = good();
        p.push(("origin", "http://127.0.0.1:5173"));
        p
    }

    #[test]
    fn update_routes_have_their_own_methods() {
        assert_eq!(run("GET", "/api/update", &good()), Ok(Route::Update));
        assert_eq!(
            run("POST", "/api/update/check", &page_post()),
            Ok(Route::UpdateCheck)
        );
        assert_eq!(
            run("POST", "/api/update/install", &page_post()),
            Ok(Route::UpdateInstall)
        );
        let get = Err(Deny {
            status: 405,
            allow: Some("GET"),
        });
        let post = Err(Deny {
            status: 405,
            allow: Some("POST"),
        });
        assert_eq!(run("POST", "/api/update", &page_post()), get);
        assert_eq!(run("OPTIONS", "/api/update", &good()), get);
        assert_eq!(run("GET", "/api/update/check", &good()), post);
        assert_eq!(run("GET", "/api/update/install", &good()), post);
        assert_eq!(run("OPTIONS", "/api/update/check", &good()), post);
        assert_eq!(run("PUT", "/api/update/install", &page_post()), post);
    }

    fn posts() -> [(&'static str, Route); 42] {
        [
            (
                "/api/app/autostart/on",
                Route::AppPref(Pref::Autostart(true)),
            ),
            (
                "/api/app/autostart/off",
                Route::AppPref(Pref::Autostart(false)),
            ),
            ("/api/app/screen/0/number", Route::AppPref(Pref::Number(0))),
            ("/api/app/screen/7/number", Route::AppPref(Pref::Number(7))),
            (
                "/api/app/apply/on/5/same/0",
                Route::AppPref(Pref::Apply(
                    SaverPrefs {
                        on: true,
                        after_min: 5,
                        look: Choice::Same,
                    },
                    0,
                )),
            ),
            (
                "/api/app/apply/off/30/night-calm/75",
                Route::AppPref(Pref::Apply(
                    SaverPrefs {
                        on: false,
                        after_min: 30,
                        look: Choice::Look(LookId::parse("night-calm").unwrap()),
                    },
                    75,
                )),
            ),
            ("/api/app/overlay/close", Route::AppOverlayClose),
            ("/api/app/overlay/drag", Route::AppOverlayDrag),
            (
                "/api/app/shortcut/set/ctrl-shift-f9",
                Route::AppShortcut(shortcut::Request::Set(
                    Combo::parse("ctrl-shift-f9").unwrap(),
                )),
            ),
            (
                "/api/app/shortcut/off",
                Route::AppShortcut(shortcut::Request::Off),
            ),
            (
                "/api/app/shortcut/default",
                Route::AppShortcut(shortcut::Request::Default),
            ),
            (
                "/api/app/shortcut/record/on",
                Route::AppShortcut(shortcut::Request::RecordOn),
            ),
            (
                "/api/app/shortcut/record/off",
                Route::AppShortcut(shortcut::Request::RecordOff),
            ),
            ("/api/app/span/on", Route::AppPref(Pref::Span(true))),
            ("/api/app/span/off", Route::AppPref(Pref::Span(false))),
            (
                "/api/app/screen/1/same",
                Route::AppPref(Pref::Screen(1, Choice::Same)),
            ),
            (
                "/api/app/screen/7/nothing",
                Route::AppPref(Pref::Screen(7, Choice::Nothing)),
            ),
            (
                "/api/app/screen/2/look/night-calm",
                Route::AppPref(Pref::Screen(
                    2,
                    Choice::Look(LookId::parse("night-calm").unwrap()),
                )),
            ),
            (
                "/api/app/screen/3/look/a",
                Route::AppPref(Pref::Screen(3, Choice::Look(LookId::parse("a").unwrap()))),
            ),
            (
                "/api/app/screen/6/look/0123456789012345678901234567890123456789",
                Route::AppPref(Pref::Screen(
                    6,
                    Choice::Look(
                        LookId::parse("0123456789012345678901234567890123456789").unwrap(),
                    ),
                )),
            ),
            (
                "/api/app/saver/on",
                Route::AppPref(Pref::Saver(SaverPref::On(true))),
            ),
            (
                "/api/app/saver/off",
                Route::AppPref(Pref::Saver(SaverPref::On(false))),
            ),
            ("/api/app/saver/preview", Route::AppPref(Pref::SaverPreview)),
            (
                "/api/app/saver/after/1",
                Route::AppPref(Pref::Saver(SaverPref::After(1))),
            ),
            (
                "/api/app/saver/after/30",
                Route::AppPref(Pref::Saver(SaverPref::After(30))),
            ),
            (
                "/api/app/saver/look/same",
                Route::AppPref(Pref::Saver(SaverPref::Look(Choice::Same))),
            ),
            (
                "/api/app/saver/look/night-calm",
                Route::AppPref(Pref::Saver(SaverPref::Look(Choice::Look(
                    LookId::parse("night-calm").unwrap(),
                )))),
            ),
            (
                "/api/app/see-through/0",
                Route::AppPref(Pref::SeeThrough(0)),
            ),
            (
                "/api/app/see-through/5",
                Route::AppPref(Pref::SeeThrough(5)),
            ),
            (
                "/api/app/see-through/75",
                Route::AppPref(Pref::SeeThrough(75)),
            ),
            ("/api/app/delete-data", Route::AppDeleteData),
            ("/api/app/mode/window", Route::AppModeWindow),
            ("/api/app/mode/background", Route::AppModeBackground),
            ("/api/app/settings", Route::AppSettings),
            ("/api/wake/on", Route::WakeOn),
            ("/api/wake/off", Route::WakeOff),
            ("/api/update/check", Route::UpdateCheck),
            ("/api/update/install", Route::UpdateInstall),
            ("/api/update/download", Route::UpdateDownload),
            ("/api/update/defer", Route::UpdateDefer),
            ("/api/update/seen", Route::UpdateSeen),
            ("/api/media/play", Route::Action(MediaAction::Play)),
        ]
    }

    #[test]
    fn the_new_routes_are_posts_with_their_own_methods() {
        let post = Err(Deny {
            status: 405,
            allow: Some("POST"),
        });
        for (path, route) in posts() {
            assert_eq!(run("POST", path, &page_post()), Ok(route), "{path}");
            assert_eq!(run("GET", path, &good()), post, "{path}");
            assert_eq!(run("OPTIONS", path, &good()), post, "{path}");
            assert_eq!(run("PUT", path, &page_post()), post, "{path}");
            assert_eq!(run("DELETE", path, &page_post()), post, "{path}");
        }
        // The state reads stay GET.
        let get = Err(Deny {
            status: 405,
            allow: Some("GET"),
        });
        assert_eq!(run("POST", "/api/wake", &page_post()), get);
        assert_eq!(run("POST", "/api/update", &page_post()), get);
    }

    #[test]
    fn the_new_routes_use_every_page_check_in_order() {
        for (path, _) in posts() {
            // Host, then client header, then Origin (required), then fetch site.
            assert_eq!(
                run(
                    "POST",
                    path,
                    &[
                        ("host", "evil.test:5173"),
                        ("x-illusion-client", "1"),
                        ("origin", "http://127.0.0.1:5173")
                    ]
                ),
                Err(deny(403)),
                "{path}"
            );
            assert_eq!(run("POST", path, &good()), Err(deny(403)), "{path}: Origin");
            let mut p = good();
            p.push(("origin", "http://evil.test"));
            assert_eq!(run("POST", path, &p), Err(deny(403)), "{path}: bad Origin");
            assert_eq!(
                run(
                    "POST",
                    path,
                    &[
                        ("host", "127.0.0.1:5173"),
                        ("origin", "http://127.0.0.1:5173")
                    ]
                ),
                Err(deny(403)),
                "{path}: client header"
            );
            for site in ["none", "cross-site", "same-site"] {
                let mut p = page_post();
                p.push(("sec-fetch-site", site));
                assert_eq!(run("POST", path, &p), Err(deny(403)), "{path}: {site}");
            }
            let mut p = page_post();
            p.push(("sec-fetch-site", "same-origin"));
            assert!(run("POST", path, &p).is_ok(), "{path}");
            // No query (before the client header), no body.
            assert_eq!(
                run("POST", &format!("{path}?x=1"), &page_post()),
                Err(deny(400)),
                "{path}: query"
            );
            assert_eq!(
                run("POST", &format!("{path}?"), &[("host", "127.0.0.1:5173")]),
                Err(deny(400)),
                "{path}: query first"
            );
            let mut p = page_post();
            p.push(("content-length", "2"));
            assert_eq!(run("POST", path, &p), Err(deny(400)), "{path}: body");
            let mut p = page_post();
            p.push(("transfer-encoding", "chunked"));
            assert_eq!(run("POST", path, &p), Err(deny(400)), "{path}: chunked");
            let mut p = page_post();
            p.push(("content-length", "0"));
            assert!(run("POST", path, &p).is_ok(), "{path}: empty body");
        }
    }

    #[test]
    fn the_new_paths_are_exact() {
        for path in [
            "/api/wake/",
            "/api/wake/On",
            "/api/wake/on/",
            "/api/wake/on/x",
            "/api/wake/other",
            "/api/wake/offx",
            "/api/update/Download",
            "/api/update/download/",
            "/api/update/defer/x",
            "/api/update/seen/",
            "/api/update/seenx",
        ] {
            assert_eq!(run("POST", path, &page_post()), Err(deny(404)), "{path}");
            assert_eq!(run("GET", path, &good()), Err(deny(404)), "{path}");
        }
    }

    #[test]
    fn update_paths_are_exact() {
        for path in [
            "/api/update/",
            "/api/update/other",
            "/api/update/check/",
            "/api/update/install/x",
            "/api/updatex",
            "/api/Update",
            "/api/update/Check",
        ] {
            assert_eq!(run("GET", path, &good()), Err(deny(404)), "{path}");
        }
    }

    #[test]
    fn update_posts_need_the_page_headers() {
        for path in ["/api/update/check", "/api/update/install"] {
            // A POST must carry an Origin.
            assert_eq!(run("POST", path, &good()), Err(deny(403)));
            let mut p = good();
            p.push(("origin", "http://evil.test"));
            assert_eq!(run("POST", path, &p), Err(deny(403)));
            // The client header.
            assert_eq!(
                run(
                    "POST",
                    path,
                    &[
                        ("host", "127.0.0.1:5173"),
                        ("origin", "http://127.0.0.1:5173")
                    ]
                ),
                Err(deny(403))
            );
            // Fetch metadata: same-origin only, `none` is not enough for a POST.
            let mut p = page_post();
            p.push(("sec-fetch-site", "none"));
            assert_eq!(run("POST", path, &p), Err(deny(403)));
            let mut p = page_post();
            p.push(("sec-fetch-site", "same-origin"));
            assert!(run("POST", path, &p).is_ok());
            // The host.
            assert_eq!(
                run(
                    "POST",
                    path,
                    &[
                        ("host", "evil.test:5173"),
                        ("x-illusion-client", "1"),
                        ("origin", "http://127.0.0.1:5173")
                    ]
                ),
                Err(deny(403))
            );
        }
    }

    #[test]
    fn update_routes_take_no_query_and_no_body() {
        assert_eq!(run("GET", "/api/update?x=1", &good()), Err(deny(400)));
        assert_eq!(
            run("POST", "/api/update/check?x=1", &page_post()),
            Err(deny(400))
        );
        assert_eq!(
            run("POST", "/api/update/install?", &page_post()),
            Err(deny(400))
        );
        for path in ["/api/update/check", "/api/update/install"] {
            let mut p = page_post();
            p.push(("content-length", "2"));
            assert_eq!(run("POST", path, &p), Err(deny(400)));
            let mut p = page_post();
            p.push(("transfer-encoding", "chunked"));
            assert_eq!(run("POST", path, &p), Err(deny(400)));
            let mut p = page_post();
            p.push(("content-length", "0"));
            assert!(run("POST", path, &p).is_ok());
        }
        let mut p = good();
        p.push(("content-length", "1"));
        assert_eq!(run("GET", "/api/update", &p), Err(deny(400)));
    }

    #[test]
    fn path_helpers() {
        assert!(is_update_path("/api/update?x=1"));
        assert!(is_update_path("/api/update/check"));
        assert!(!is_update_path("/api/updatex"));
        assert!(is_media_path("/api/media?x=1"));
        assert!(is_media_path("/api/media/play"));
        assert!(!is_media_path("/api/mediax"));
        assert!(is_audio_path("/api/audio/stream"));
        assert!(is_wake_path("/api/wake?x=1"));
        assert!(is_wake_path("/api/wake/on"));
        assert!(is_wake_path("/api/wake/off"));
        assert!(is_update_path("/api/update/seen"));
        assert!(!is_wake_path("/api/wakex"));
        assert!(is_app_path("/api/app?x=1"));
        assert!(is_app_path("/api/app/mode/window"));
        assert!(!is_app_path("/api/apps"));
        assert!(!is_app_path("/api/application"));
        assert!(is_notify_api_path("/api/notify/stream"));
        assert!(!is_notify_api_path("/homebase/notify"));
    }

    #[test]
    fn the_app_reads_are_gets_and_check_everything_in_order() {
        let get = Err(Deny {
            status: 405,
            allow: Some("GET"),
        });
        for path in ["/api/app", "/api/app/stream"] {
            assert!(run("GET", path, &good()).is_ok(), "{path}");
            assert_eq!(run("POST", path, &page_post()), get, "{path}");
            assert_eq!(run("OPTIONS", path, &good()), get, "{path}");
            assert_eq!(run("GET", &format!("{path}?x=1"), &good()), Err(deny(400)));
            assert_eq!(
                run(
                    "GET",
                    path,
                    &[("host", "evil.test:5173"), ("x-illusion-client", "1")]
                ),
                Err(deny(403)),
                "{path}: host"
            );
            assert_eq!(
                run("GET", path, &[("host", "127.0.0.1:5173")]),
                Err(deny(403)),
                "{path}: client header"
            );
            let mut p = good();
            p.push(("origin", "http://evil.test"));
            assert_eq!(run("GET", path, &p), Err(deny(403)), "{path}: origin");
            let mut p = good();
            p.push(("sec-fetch-site", "cross-site"));
            assert_eq!(run("GET", path, &p), Err(deny(403)), "{path}: site");
            let mut p = good();
            p.push(("content-length", "2"));
            assert_eq!(run("GET", path, &p), Err(deny(400)), "{path}: body");
            let mut p = good();
            p.push(("sec-fetch-site", "none"));
            assert!(run("GET", path, &p).is_ok(), "{path}: direct read");
        }
    }

    #[test]
    fn the_app_paths_are_exact() {
        for path in [
            "/api/app/",
            "/api/app/Stream",
            "/api/app/stream/",
            "/api/app/stream/x",
            "/api/app/mode",
            "/api/app/mode/",
            "/api/app/mode/Window",
            "/api/app/mode/window/",
            "/api/app/mode/other",
            "/api/app/settings/",
            "/api/app/settingsx",
            "/api/app/other",
            "/api/App",
            "/api/app/autostart",
            "/api/app/autostart/",
            "/api/app/autostart/On",
            "/api/app/autostart/on/",
            "/api/app/autostart/toggle",
            "/api/app/start-in/last",
            "/api/app/start-in/window",
            "/api/app/start-in/background",
            "/api/app/start-hidden/on",
            "/api/app/start-hidden/off",
            "/api/app/overlay",
            "/api/app/overlay/",
            "/api/app/overlay/open",
            "/api/app/overlay/close/",
            "/api/app/overlay/Drag",
            "/api/app/shortcut",
            "/api/app/shortcut/",
            "/api/app/shortcut/set",
            "/api/app/shortcut/set/",
            "/api/app/shortcut/set/i",
            "/api/app/shortcut/set/shift-i",
            "/api/app/shortcut/set/alt-ctrl-i",
            "/api/app/shortcut/set/ctrl-i/",
            "/api/app/shortcut/set/ctrl-i/x",
            "/api/app/shortcut/set/ctrl+i",
            "/api/app/shortcut/set/ctrl-%69",
            "/api/app/shortcut/record",
            "/api/app/shortcut/record/",
            "/api/app/shortcut/record/toggle",
            "/api/app/shortcut/off/",
            "/api/app/screen/8/number",
            "/api/app/screen/00/number",
            "/api/app/screen/1/number/",
            "/api/app/apply",
            "/api/app/apply/on/5/same",
            "/api/app/apply/on/5/same/0/",
            "/api/app/apply/On/5/same/0",
            "/api/app/apply/on/2/same/0",
            "/api/app/apply/on/05/same/0",
            "/api/app/apply/on/5/Bad/0",
            "/api/app/apply/on/5//0",
            "/api/app/apply/on/5/same/76",
            "/api/app/apply/on/5/same/05",
            "/api/app/delete-data/",
            "/api/app/delete",
            "/api/app/delete-data/now",
            "/api/app/Delete-data",
            "/api/app/span",
            "/api/app/span/",
            "/api/app/span/On",
            "/api/app/span/on/",
            "/api/app/span/toggle",
            "/api/app/screen",
            "/api/app/screen/",
            "/api/app/screen/1",
            "/api/app/screen/1/",
            "/api/app/screen/0/same",
            "/api/app/screen/8/same",
            "/api/app/screen/9/nothing",
            "/api/app/screen/01/same",
            "/api/app/screen/10/same",
            "/api/app/screen/+1/same",
            "/api/app/screen/-1/same",
            "/api/app/screen/x/same",
            "/api/app/screen//same",
            "/api/app/screen/1/Same",
            "/api/app/screen/1/same/",
            "/api/app/screen/1/same/extra",
            "/api/app/screen/1/nothing/",
            "/api/app/screen/1/look",
            "/api/app/screen/1/look/",
            "/api/app/screen/1/look//",
            "/api/app/screen/1/look/Graphite",
            "/api/app/screen/1/look/a_b",
            "/api/app/screen/1/look/a.b",
            "/api/app/screen/1/look/a%20b",
            "/api/app/screen/1/look/a/",
            "/api/app/screen/1/look/a/b",
            "/api/app/screen/1/look/01234567890123456789012345678901234567890",
            "/api/app/screen/1/looks/a",
            "/api/app/screen/1/other",
            "/api/app/Screen/1/same",
            "/api/app/saver",
            "/api/app/saver/",
            "/api/app/saver/On",
            "/api/app/saver/on/",
            "/api/app/saver/off/",
            "/api/app/saver/toggle",
            "/api/app/saver/preview/",
            "/api/app/saver/Preview",
            "/api/app/saver/after",
            "/api/app/saver/after/",
            "/api/app/saver/after/0",
            "/api/app/saver/after/00",
            "/api/app/saver/after/01",
            "/api/app/saver/after/05",
            "/api/app/saver/after/2",
            "/api/app/saver/after/20",
            "/api/app/saver/after/60",
            "/api/app/saver/after/+5",
            "/api/app/saver/after/5/",
            "/api/app/saver/after/5/extra",
            "/api/app/see-through",
            "/api/app/see-through/",
            "/api/app/see-through/00",
            "/api/app/see-through/05",
            "/api/app/see-through/080",
            "/api/app/see-through/1",
            "/api/app/see-through/76",
            "/api/app/see-through/80",
            "/api/app/see-through/100",
            "/api/app/see-through/-5",
            "/api/app/see-through/+5",
            "/api/app/see-through/5/",
            "/api/app/see-through/5/extra",
            "/api/app/see-through/Five",
            "/api/app/saver/look",
            "/api/app/saver/look/",
            "/api/app/saver/look/Same",
            "/api/app/saver/look/nothing/",
            "/api/app/saver/look/Graphite",
            "/api/app/saver/look/same/",
            "/api/app/saver/look/a/b",
            "/api/app/saver/look/a_b",
            "/api/app/saver/look/01234567890123456789012345678901234567890",
            "/api/app/Saver/on",
        ] {
            assert_eq!(run("POST", path, &page_post()), Err(deny(404)), "{path}");
            assert_eq!(run("GET", path, &good()), Err(deny(404)), "{path}");
        }
    }
}
