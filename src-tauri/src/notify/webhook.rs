//! `POST /homebase/notify`: the one route that takes a body, and the one that is called by
//! HomeBase and not by the page. Checks in a fixed order, failing closed: path, Host, method,
//! query, token, browser markers, content type, Transfer-Encoding, length, rate limit, timed
//! body read, timestamp, signature, envelope, dedupe. A port of `webhook-guard.ts` and
//! `webhook.ts`. Sends no CORS headers, logs nothing and never repeats the token.

use super::dedupe::{SeenIds, TokenBucket};
use super::envelope::parse_envelope;
use super::hub::NoticeHub;
use super::signature::{is_fresh_timestamp, verify_signature};
use crate::guard::{header_value, host_ok, path_of};
use crate::http::{json, json_error, Body};
use crate::util::Clock;
use bytes::{Bytes, BytesMut};
use http_body_util::BodyExt;
use hyper::body::Body as HttpBody;
use hyper::header::HeaderMap;
use hyper::{Request, Response};
use std::fmt;
use std::sync::{Arc, Mutex};
use std::time::Duration;

pub const NOTIFY_PATH: &str = "/homebase/notify";
/// Largest body accepted, in bytes.
pub const MAX_BODY: usize = 65_536;
pub const READ_TIMEOUT: Duration = Duration::from_millis(2000);

/// The connection is dropped without an answer (a body that stalls or breaks).
#[derive(Debug)]
pub struct Abort;

impl fmt::Display for Abort {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("connection aborted")
    }
}

impl std::error::Error for Abort {}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WebhookDeny {
    pub status: u16,
    pub error: &'static str,
    pub allow: Option<&'static str>,
}

const fn deny(status: u16, error: &'static str) -> WebhookDeny {
    WebhookDeny {
        status,
        error,
        allow: None,
    }
}

/// True for `/homebase/notify` and anything under it, whatever else is wrong with the request.
pub fn is_notify_path(target: &str) -> bool {
    let path = path_of(target);
    path == NOTIFY_PATH
        || path
            .strip_prefix(NOTIFY_PATH)
            .is_some_and(|rest| rest.starts_with('/'))
}

/// `application/json`, optionally with `; charset=utf-8`, and nothing else.
pub fn is_json_type(value: Option<&str>) -> bool {
    let Some(value) = value else {
        return false;
    };
    let v = value.to_lowercase().replace(' ', "");
    v == "application/json" || v == "application/json;charset=utf-8"
}

/// The length of the body, from a `Content-Length` of digits only.
pub fn parse_length(value: Option<&str>) -> Result<usize, WebhookDeny> {
    let Some(value) = value else {
        return Err(deny(411, "length required"));
    };
    if value.is_empty() || value.len() > 9 || !value.bytes().all(|b| b.is_ascii_digit()) {
        return Err(deny(400, "bad request"));
    }
    let n: usize = value.parse().map_err(|_| deny(400, "bad request"))?;
    if n < 1 {
        return Err(deny(400, "bad request"));
    }
    if n > MAX_BODY {
        return Err(deny(413, "too large"));
    }
    Ok(n)
}

/// Steps 1 to 4: path, Host (one header, this machine's loopback name and port), method (POST
/// only, OPTIONS too is refused) and no query string.
pub fn check_start(
    method: &str,
    target: &str,
    headers: &HeaderMap,
    port: u16,
) -> Option<WebhookDeny> {
    if path_of(target) != NOTIFY_PATH {
        return Some(deny(404, "not found"));
    }
    if !host_ok(headers, port) {
        return Some(deny(403, "forbidden"));
    }
    if method != "POST" {
        return Some(WebhookDeny {
            status: 405,
            error: "method not allowed",
            allow: Some("POST"),
        });
    }
    if target.contains('?') {
        return Some(deny(400, "bad request"));
    }
    None
}

/// Steps 5 to 7: no browser markers, the content type and the length. HomeBase is not a page, so
/// none of the page checks apply: a request that carries `Origin` or `Sec-Fetch-Site` came from a
/// browser and is refused.
pub fn check_head(headers: &HeaderMap) -> Result<usize, WebhookDeny> {
    if headers.contains_key("origin") || headers.contains_key("sec-fetch-site") {
        return Err(deny(403, "forbidden"));
    }
    if !is_json_type(header_value(headers, "content-type").as_deref()) {
        return Err(deny(415, "unsupported media type"));
    }
    if headers.contains_key("transfer-encoding") {
        return Err(deny(400, "bad request"));
    }
    parse_length(header_value(headers, "content-length").as_deref())
}

enum Read {
    Done(Bytes),
    TooLarge,
    Short,
}

/// The raw body: never more than `length` bytes, never longer than 2 s.
async fn read_body<B>(mut body: B, length: usize) -> Result<Read, Abort>
where
    B: HttpBody<Data = Bytes> + Unpin,
{
    let work = async {
        let mut buf = BytesMut::with_capacity(length);
        while let Some(frame) = body.frame().await {
            let Ok(frame) = frame else {
                return Err(Abort);
            };
            if let Ok(data) = frame.into_data() {
                if buf.len() + data.len() > length {
                    return Ok(Read::TooLarge);
                }
                buf.extend_from_slice(&data);
            }
        }
        Ok(if buf.len() == length {
            Read::Done(buf.freeze())
        } else {
            Read::Short
        })
    };
    tokio::time::timeout(READ_TIMEOUT, work)
        .await
        .unwrap_or(Err(Abort))
}

pub struct Webhook {
    token: Option<String>,
    hub: Arc<NoticeHub>,
    seen: Mutex<SeenIds>,
    bucket: Mutex<TokenBucket>,
    now: Clock,
}

fn fail(w: WebhookDeny) -> Response<Body> {
    json_error(w.status, w.error, w.allow)
}

impl Webhook {
    /// `token` is the token HomeBase set for this run, already validated. `None` when there is none.
    pub fn new(token: Option<String>, hub: Arc<NoticeHub>, now: Clock) -> Self {
        Self {
            token,
            hub,
            seen: Mutex::new(SeenIds::new(1000)),
            bucket: Mutex::new(TokenBucket::new(10.0, 30.0)),
            now,
        }
    }

    pub async fn handle<B>(&self, req: Request<B>, port: u16) -> Result<Response<Body>, Abort>
    where
        B: HttpBody<Data = Bytes> + Unpin,
    {
        let (parts, body) = req.into_parts();
        let target = parts.uri.path_and_query().map_or("", |p| p.as_str());
        // 1 to 4: path, Host, method, query.
        if let Some(d) = check_start(parts.method.as_str(), target, &parts.headers, port) {
            return Ok(fail(d));
        }
        // 8 (placed early so an app run without HomeBase reveals nothing else): no token, no endpoint.
        let Some(token) = self.token.as_deref() else {
            return Ok(json_error(503, "unavailable", None));
        };
        // 5 to 7: browser markers, content type, length.
        let length = match check_head(&parts.headers) {
            Ok(n) => n,
            Err(d) => return Ok(fail(d)),
        };
        // 9: rate limit, before any body is read.
        let now = (self.now)();
        if !self
            .bucket
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take(now)
        {
            let mut r = json_error(429, "rate limited", None);
            r.headers_mut()
                .insert("Retry-After", hyper::header::HeaderValue::from_static("1"));
            return Ok(r);
        }
        // 10: the raw body.
        let raw = match read_body(body, length).await? {
            Read::Done(b) => b,
            Read::TooLarge => {
                let mut r = json_error(413, "too large", None);
                r.headers_mut().insert(
                    "Connection",
                    hyper::header::HeaderValue::from_static("close"),
                );
                return Ok(r);
            }
            Read::Short => return Ok(json_error(400, "bad request", None)),
        };
        // 11: timestamp and signature, before any parsing.
        let timestamp = header_value(&parts.headers, "x-homebase-timestamp");
        let signature = header_value(&parts.headers, "x-homebase-signature");
        let ok = match (timestamp.as_deref(), signature.as_deref()) {
            (Some(t), Some(s)) => {
                is_fresh_timestamp(t, (self.now)()) && verify_signature(token, t, &raw, s)
            }
            _ => false,
        };
        if !ok {
            return Ok(json_error(401, "unauthenticated", None));
        }
        // 12: the envelope.
        let text = String::from_utf8_lossy(&raw);
        let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) else {
            return Ok(json_error(422, "invalid", None));
        };
        let message_id = header_value(&parts.headers, "x-homebase-message-id");
        let Some(notice) = parse_envelope(&value, message_id.as_deref()) else {
            return Ok(json_error(422, "invalid", None));
        };
        // 13: a message HomeBase sent again is answered but not relayed again.
        let is_new = self
            .seen
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .add(&notice.id);
        if !is_new {
            return Ok(json(200, "{}", None));
        }
        // 14: answer now, relay after.
        let hub = Arc::clone(&self.hub);
        tokio::spawn(async move {
            hub.publish(notice);
        });
        Ok(json(202, "{}", None))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::notify::hub::NoticeSink;
    use crate::notify::signature::sign;
    use http_body_util::Full;
    use hyper::header::HeaderValue;
    use std::sync::atomic::{AtomicU64, Ordering};

    const TOKEN: &str = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ";
    const NOW: u64 = 1_800_000_000_000;
    const PORT: u16 = 5173;

    struct Lines(Mutex<Vec<String>>);
    impl NoticeSink for Lines {
        fn notice(&self, line: String) {
            self.0.lock().unwrap().push(line);
        }
    }

    struct Rig {
        hook: Webhook,
        hub: Arc<NoticeHub>,
        time: Arc<AtomicU64>,
    }

    fn rig(token: Option<&str>) -> Rig {
        let time = Arc::new(AtomicU64::new(NOW));
        let t = time.clone();
        let clock: Clock = Arc::new(move || t.load(Ordering::SeqCst));
        let hub = Arc::new(NoticeHub::new(clock.clone()));
        Rig {
            hook: Webhook::new(token.map(str::to_owned), hub.clone(), clock),
            hub,
            time,
        }
    }

    fn envelope(id: &str) -> String {
        format!(
            "{{\"version\":1,\"id\":\"{id}\",\"from\":\"pr-bot\",\"to\":\"illusion\",\"type\":\"pr.new\",\"title\":\"Hello\",\"createdAt\":\"2027-01-15T08:00:00.000Z\"}}"
        )
    }

    fn ts() -> String {
        (NOW / 1000).to_string()
    }

    struct Req {
        method: &'static str,
        uri: String,
        headers: Vec<(String, String)>,
        body: String,
    }

    fn valid(id: &str) -> Req {
        let body = envelope(id);
        let sig = sign(TOKEN, &ts(), body.as_bytes());
        Req {
            method: "POST",
            uri: "/homebase/notify".into(),
            headers: vec![
                ("host".into(), "127.0.0.1:5173".into()),
                ("content-type".into(), "application/json".into()),
                ("content-length".into(), body.len().to_string()),
                ("x-homebase-timestamp".into(), ts()),
                ("x-homebase-signature".into(), sig),
                ("x-homebase-message-id".into(), id.into()),
            ],
            body,
        }
    }

    impl Req {
        fn set(mut self, k: &str, v: &str) -> Self {
            self.headers.retain(|(n, _)| n != k);
            self.headers.push((k.into(), v.into()));
            self
        }
        fn without(mut self, k: &str) -> Self {
            self.headers.retain(|(n, _)| n != k);
            self
        }
        fn build(self) -> Request<Full<Bytes>> {
            let mut b = Request::builder().method(self.method).uri(self.uri);
            for (k, v) in &self.headers {
                b = b.header(k.as_str(), HeaderValue::from_str(v).unwrap());
            }
            b.body(Full::new(Bytes::from(self.body))).unwrap()
        }
    }

    async fn status(r: &Rig, q: Req) -> (u16, String) {
        let resp = r.hook.handle(q.build(), PORT).await.unwrap();
        let s = resp.status().as_u16();
        let body = resp.into_body().collect().await.unwrap().to_bytes();
        (s, String::from_utf8(body.to_vec()).unwrap())
    }

    #[tokio::test]
    async fn accepts_a_signed_message_then_publishes() {
        let r = rig(Some(TOKEN));
        let sink = Arc::new(Lines(Mutex::new(vec![])));
        r.hub.attach(1, sink.clone());
        assert_eq!(status(&r, valid("m1")).await, (202, "{}".into()));
        tokio::task::yield_now().await;
        tokio::task::yield_now().await;
        let lines = sink.0.lock().unwrap();
        assert_eq!(lines.len(), 1);
        assert!(lines[0].contains("\"title\":\"Hello\""));
    }

    #[tokio::test]
    async fn a_repeat_is_200_and_not_relayed_again() {
        let r = rig(Some(TOKEN));
        let sink = Arc::new(Lines(Mutex::new(vec![])));
        r.hub.attach(1, sink.clone());
        assert_eq!(status(&r, valid("m1")).await.0, 202);
        assert_eq!(status(&r, valid("m1")).await, (200, "{}".into()));
        tokio::task::yield_now().await;
        tokio::task::yield_now().await;
        assert_eq!(sink.0.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn path_host_method_query_come_first_in_order() {
        let r = rig(None);
        assert_eq!(
            status(
                &r,
                Req {
                    uri: "/homebase/notify/x".into(),
                    ..valid("a")
                }
            )
            .await
            .0,
            404
        );
        assert_eq!(
            status(&r, valid("a").set("host", "evil.test:5173")).await.0,
            403
        );
        assert_eq!(
            status(
                &r,
                Req {
                    method: "GET",
                    ..valid("a")
                }
            )
            .await
            .0,
            405
        );
        assert_eq!(
            status(
                &r,
                Req {
                    method: "OPTIONS",
                    ..valid("a")
                }
            )
            .await
            .0,
            405
        );
        assert_eq!(
            status(
                &r,
                Req {
                    uri: "/homebase/notify?x=1".into(),
                    ..valid("a")
                }
            )
            .await
            .0,
            400
        );
        // Host is checked before the method.
        assert_eq!(
            status(
                &r,
                Req {
                    method: "GET",
                    ..valid("a").set("host", "x:1")
                }
            )
            .await
            .0,
            403
        );
    }

    #[tokio::test]
    async fn method_answer_carries_allow() {
        let r = rig(Some(TOKEN));
        let resp = r
            .hook
            .handle(
                Req {
                    method: "GET",
                    ..valid("a")
                }
                .build(),
                PORT,
            )
            .await
            .unwrap();
        assert_eq!(resp.headers()["allow"], "POST");
    }

    #[tokio::test]
    async fn no_token_is_503_after_the_start_checks() {
        let r = rig(None);
        assert_eq!(
            status(&r, valid("a")).await,
            (503, "{\"error\":\"unavailable\"}".into())
        );
        assert_eq!(status(&r, valid("a").set("host", "x:1")).await.0, 403);
    }

    #[tokio::test]
    async fn head_checks_in_order() {
        let r = rig(Some(TOKEN));
        assert_eq!(
            status(&r, valid("a").set("origin", "http://127.0.0.1:5173"))
                .await
                .0,
            403
        );
        assert_eq!(
            status(&r, valid("a").set("sec-fetch-site", "none")).await.0,
            403
        );
        assert_eq!(
            status(&r, valid("a").set("content-type", "text/plain"))
                .await
                .0,
            415
        );
        assert_eq!(
            status(
                &r,
                valid("a").set("content-type", "application/json; charset=utf-8")
            )
            .await
            .0,
            202
        );
        assert_eq!(
            status(
                &r,
                valid("b").set("content-type", "application/json; charset=latin1")
            )
            .await
            .0,
            415
        );
        assert_eq!(
            status(&r, valid("c").set("transfer-encoding", "chunked"))
                .await
                .0,
            400
        );
        assert_eq!(
            status(&r, valid("c").without("content-length")).await.0,
            411
        );
        assert_eq!(
            status(&r, valid("c").set("content-length", "abc")).await.0,
            400
        );
        assert_eq!(
            status(&r, valid("c").set("content-length", "0")).await.0,
            400
        );
        assert_eq!(
            status(&r, valid("c").set("content-length", "65537"))
                .await
                .0,
            413
        );
    }

    #[tokio::test]
    async fn body_must_match_the_length() {
        let r = rig(Some(TOKEN));
        // Declares more than it sends.
        let q = valid("a");
        let longer = (q.body.len() + 5).to_string();
        assert_eq!(status(&r, q.set("content-length", &longer)).await.0, 400);
        // Sends more than it declared.
        let q = valid("a");
        let shorter = (q.body.len() - 5).to_string();
        let resp = r
            .hook
            .handle(q.set("content-length", &shorter).build(), PORT)
            .await
            .unwrap();
        assert_eq!(resp.status(), 413);
        assert_eq!(resp.headers()["connection"], "close");
    }

    #[tokio::test]
    async fn signature_and_timestamp_are_checked_before_parsing() {
        let r = rig(Some(TOKEN));
        assert_eq!(
            status(&r, valid("a").without("x-homebase-signature"))
                .await
                .0,
            401
        );
        assert_eq!(
            status(&r, valid("a").without("x-homebase-timestamp"))
                .await
                .0,
            401
        );
        assert_eq!(
            status(
                &r,
                valid("a").set(
                    "x-homebase-signature",
                    &format!("sha256={}", "0".repeat(64))
                )
            )
            .await
            .0,
            401
        );
        assert_eq!(
            status(&r, valid("a").set("x-homebase-timestamp", "1"))
                .await
                .0,
            401
        );
        // Not JSON and wrongly signed: 401, never 422.
        let mut q = valid("a");
        q.body = "not json".into();
        let len = q.body.len().to_string();
        assert_eq!(status(&r, q.set("content-length", &len)).await.0, 401);
        // Signed with another token.
        let mut q = valid("a");
        let sig = sign(&"y".repeat(43), &ts(), q.body.as_bytes());
        q = q.set("x-homebase-signature", &sig);
        assert_eq!(status(&r, q).await.0, 401);
    }

    #[tokio::test]
    async fn clock_skew_window_is_300_seconds() {
        let r = rig(Some(TOKEN));
        let at = |secs: u64| {
            let mut q = valid("skew");
            let t = secs.to_string();
            let sig = sign(TOKEN, &t, q.body.as_bytes());
            q = q
                .set("x-homebase-timestamp", &t)
                .set("x-homebase-signature", &sig);
            q
        };
        assert_eq!(status(&r, at(NOW / 1000 + 301)).await.0, 401);
        assert_eq!(status(&r, at(NOW / 1000 - 301)).await.0, 401);
        assert_eq!(status(&r, at(NOW / 1000 + 300)).await.0, 202);
    }

    #[tokio::test]
    async fn signed_but_invalid_envelopes_are_422() {
        let r = rig(Some(TOKEN));
        let signed = |body: &str, id: &str| {
            let mut q = valid(id);
            q.body = body.to_owned();
            let sig = sign(TOKEN, &ts(), body.as_bytes());
            let len = body.len().to_string();
            q.set("x-homebase-signature", &sig)
                .set("content-length", &len)
        };
        assert_eq!(
            status(&r, signed("not json", "a")).await,
            (422, "{\"error\":\"invalid\"}".into())
        );
        assert_eq!(status(&r, signed("{\"version\":2}", "a")).await.0, 422);
        // The id in the envelope must match X-HomeBase-Message-Id.
        assert_eq!(status(&r, signed(&envelope("one"), "two")).await.0, 422);
        assert_eq!(status(&r, signed(&envelope("one"), "one")).await.0, 202);
    }

    #[tokio::test]
    async fn rate_limit_is_burst_30_with_retry_after() {
        let r = rig(Some(TOKEN));
        for i in 0..30 {
            assert_eq!(status(&r, valid(&format!("id{i}"))).await.0, 202, "{i}");
        }
        let resp = r.hook.handle(valid("late").build(), PORT).await.unwrap();
        assert_eq!(resp.status(), 429);
        assert_eq!(resp.headers()["retry-after"], "1");
        r.time.fetch_add(200, Ordering::SeqCst);
        // Two tokens refilled; the signature timestamp is still inside the skew window.
        assert_eq!(status(&r, valid("again")).await.0, 202);
    }

    #[tokio::test(start_paused = true)]
    async fn a_stalled_body_is_aborted_after_two_seconds() {
        use hyper::body::Frame;
        struct Stall;
        impl HttpBody for Stall {
            type Data = Bytes;
            type Error = std::convert::Infallible;
            fn poll_frame(
                self: std::pin::Pin<&mut Self>,
                _: &mut std::task::Context<'_>,
            ) -> std::task::Poll<Option<Result<Frame<Bytes>, Self::Error>>> {
                std::task::Poll::Pending
            }
        }
        let r = rig(Some(TOKEN));
        let q = valid("a");
        let (parts, _) = q.build().into_parts();
        let res = r.hook.handle(Request::from_parts(parts, Stall), PORT).await;
        assert!(res.is_err());
    }

    #[test]
    fn helpers() {
        assert!(is_notify_path("/homebase/notify?x"));
        assert!(is_notify_path("/homebase/notify/x"));
        assert!(!is_notify_path("/homebase/notifyx"));
        assert!(is_json_type(Some("Application/JSON")));
        assert!(!is_json_type(None));
        assert_eq!(parse_length(Some("12")), Ok(12));
        assert_eq!(parse_length(Some("1234567890")).unwrap_err().status, 400);
    }
}
