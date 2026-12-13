//! `GET /api/notify` (is a HomeBase token set) and `GET /api/notify/stream` (one notice per
//! line, `{}` as a heartbeat every 25 s). One stream at a time: a new one ends the previous. At
//! most 20 notices wait for a slow socket, the oldest is dropped first.

use super::hub::{NoticeHub, NoticeSink, MAX_PENDING_LINES};
use super::HEARTBEAT_LINE;
use crate::http::{ndjson_response, stream, Body, Overflow, StreamWriter};
use bytes::Bytes;
use hyper::Response;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

pub const HEARTBEAT_MS: u64 = 25_000;

struct Push(StreamWriter);

impl NoticeSink for Push {
    fn notice(&self, line: String) {
        self.0.push(Bytes::from(line));
    }
}

pub struct NotifyStreams {
    hub: Arc<NoticeHub>,
    available: bool,
    heartbeat: Duration,
    next_id: AtomicU64,
    current: Mutex<Option<StreamWriter>>,
}

impl NotifyStreams {
    pub fn new(hub: Arc<NoticeHub>, available: bool) -> Self {
        Self::with_heartbeat(hub, available, Duration::from_millis(HEARTBEAT_MS))
    }

    pub fn with_heartbeat(hub: Arc<NoticeHub>, available: bool, heartbeat: Duration) -> Self {
        Self {
            hub,
            available,
            heartbeat,
            next_id: AtomicU64::new(1),
            current: Mutex::new(None),
        }
    }

    /// The body of `GET /api/notify`.
    pub fn availability_body(&self) -> String {
        format!("{{\"available\":{}}}", self.available)
    }

    pub fn is_available(&self) -> bool {
        self.available
    }

    /// Opens the one stream. The heartbeat timer exists only while the stream is open.
    pub fn open(self: &Arc<Self>) -> Response<Body> {
        let (writer, body) = stream(MAX_PENDING_LINES, Overflow::DropOldest);
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        // A new stream ends the previous one.
        let previous = self
            .current
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .replace(writer.clone());
        if let Some(previous) = previous {
            previous.end();
        }

        let beat_writer = writer.clone();
        let every = self.heartbeat;
        let beat = tokio::spawn(async move {
            let mut timer = tokio::time::interval_at(tokio::time::Instant::now() + every, every);
            loop {
                timer.tick().await;
                // Dropped, not queued, when lines are already waiting.
                if !beat_writer.push_if_idle(Bytes::from_static(HEARTBEAT_LINE.as_bytes())) {
                    break;
                }
            }
        });
        let this = Arc::clone(self);
        let closing = writer.clone();
        let body = body.on_close(move || {
            beat.abort();
            this.hub.detach(id);
            let mut cur = this
                .current
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            // Forget it only when it is still the current one.
            if cur.as_ref().is_some_and(|w| w.same_as(&closing)) {
                *cur = None;
            }
        });
        self.hub.attach(id, Arc::new(Push(writer)));
        ndjson_response(body.boxed_body())
    }

    /// Ends the open stream. Safe to call more than once.
    pub fn dispose(&self) {
        let current = self
            .current
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take();
        if let Some(w) = current {
            w.end();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::notify::Notice;
    use crate::util::Clock;
    use http_body_util::BodyExt;

    fn hub() -> Arc<NoticeHub> {
        let clock: Clock = Arc::new(|| 1_800_000_000_000);
        Arc::new(NoticeHub::new(clock))
    }

    fn notice(id: &str) -> Notice {
        Notice {
            id: id.into(),
            from: "app".into(),
            kind: "pr.new".into(),
            priority: "normal".into(),
            title: "t".into(),
            body: None,
            created_at: "x".into(),
            created_ms: 1_800_000_000_000,
        }
    }

    async fn line(resp: &mut Response<Body>) -> Option<String> {
        let f = resp.body_mut().frame().await?.ok()?;
        f.into_data()
            .ok()
            .map(|b| String::from_utf8(b.to_vec()).unwrap())
    }

    #[tokio::test]
    async fn headers_and_live_lines() {
        let h = hub();
        let s = Arc::new(NotifyStreams::new(h.clone(), true));
        let mut resp = s.open();
        assert_eq!(
            resp.headers()["content-type"],
            "application/x-ndjson; charset=utf-8"
        );
        assert_eq!(resp.headers()["cache-control"], "no-store");
        h.publish(notice("a"));
        assert!(line(&mut resp).await.unwrap().contains("\"id\":\"a\""));
    }

    #[tokio::test(start_paused = true)]
    async fn heartbeat_every_25_seconds_only_while_open() {
        let s = Arc::new(NotifyStreams::new(hub(), true));
        let mut resp = s.open();
        let got = tokio::time::timeout(Duration::from_secs(26), line(&mut resp))
            .await
            .unwrap();
        assert_eq!(got.as_deref(), Some("{}\n"));
        let before = tokio::time::Instant::now();
        let got = line(&mut resp).await;
        assert_eq!(got.as_deref(), Some("{}\n"));
        assert!(before.elapsed() >= Duration::from_secs(24));
        drop(resp);
        tokio::task::yield_now().await;
        assert!(s.current.lock().unwrap().is_none(), "forgotten once closed");
    }

    #[tokio::test]
    async fn new_stream_ends_the_previous_and_dispose_ends_the_current() {
        let s = Arc::new(NotifyStreams::new(hub(), true));
        let mut first = s.open();
        let mut second = s.open();
        assert!(line(&mut first).await.is_none(), "first ended");
        s.dispose();
        s.dispose();
        assert!(
            line(&mut second).await.is_none(),
            "second ended on shutdown"
        );
    }

    #[tokio::test]
    async fn at_most_twenty_lines_wait() {
        let h = hub();
        let s = Arc::new(NotifyStreams::new(h.clone(), true));
        let mut resp = s.open();
        for i in 0..30 {
            h.publish(notice(&format!("n{i}")));
        }
        let first = line(&mut resp).await.unwrap();
        assert!(first.contains("\"id\":\"n10\""), "{first}");
    }

    #[test]
    fn availability_body() {
        assert_eq!(
            NotifyStreams::new(hub(), false).availability_body(),
            "{\"available\":false}"
        );
        assert_eq!(
            NotifyStreams::new(hub(), true).availability_body(),
            "{\"available\":true}"
        );
    }
}
