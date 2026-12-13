//! Response helpers and the push-fed streaming body used by the audio and notice streams.

use bytes::Bytes;
use http_body_util::{combinators::BoxBody, BodyExt, Full};
use hyper::body::{Body as HttpBody, Frame};
use hyper::{Response, StatusCode};
use std::collections::VecDeque;
use std::convert::Infallible;
use std::pin::Pin;
use std::sync::{Arc, Mutex, MutexGuard};
use std::task::{Context, Poll, Waker};

pub type Body = BoxBody<Bytes, Infallible>;

pub fn full(bytes: impl Into<Bytes>) -> Body {
    Full::new(bytes.into())
        .map_err(|never| match never {})
        .boxed()
}

pub fn empty() -> Body {
    full(Bytes::new())
}

fn status_of(status: u16) -> StatusCode {
    StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR)
}

/// A JSON response. No `Access-Control-*` header is ever set anywhere in this program.
pub fn json(status: u16, body: impl Into<Bytes>, allow: Option<&str>) -> Response<Body> {
    let mut b = Response::builder()
        .status(status_of(status))
        .header("Content-Type", "application/json; charset=utf-8")
        .header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff");
    if let Some(allow) = allow {
        b = b.header("Allow", allow);
    }
    b.body(full(body))
        .unwrap_or_else(|_| Response::new(empty()))
}

pub fn json_error(status: u16, error: &str, allow: Option<&str>) -> Response<Body> {
    json(
        status,
        format!("{{\"error\":{}}}", crate::util::json_str(error)),
        allow,
    )
}

pub fn no_content() -> Response<Body> {
    Response::builder()
        .status(StatusCode::NO_CONTENT)
        .header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .body(empty())
        .unwrap_or_else(|_| Response::new(empty()))
}

/// What a full stream does with one more line.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Overflow {
    /// The new line is dropped (audio frames: never queued behind a slow socket).
    DropNew,
    /// The oldest waiting line is dropped (notices).
    DropOldest,
}

struct State {
    queue: VecDeque<Bytes>,
    cap: usize,
    overflow: Overflow,
    ended: bool,
    closed: bool,
    waker: Option<Waker>,
}

struct Shared {
    state: Mutex<State>,
}

impl Shared {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

/// The producer end of a stream. Cheap to clone.
#[derive(Clone)]
pub struct StreamWriter {
    shared: Arc<Shared>,
}

impl StreamWriter {
    /// Queues one line. Returns false when the stream is over (ended or the client left).
    pub fn push(&self, line: Bytes) -> bool {
        let mut s = self.shared.lock();
        if s.ended || s.closed {
            return false;
        }
        if s.queue.len() >= s.cap {
            match s.overflow {
                Overflow::DropNew => return true,
                Overflow::DropOldest => {
                    s.queue.pop_front();
                }
            }
        }
        s.queue.push_back(line);
        if let Some(w) = s.waker.take() {
            w.wake();
        }
        true
    }

    /// Queues the line only when nothing is waiting (a heartbeat has no use behind real lines).
    pub fn push_if_idle(&self, line: Bytes) -> bool {
        let mut s = self.shared.lock();
        if s.ended || s.closed {
            return false;
        }
        if s.queue.is_empty() {
            s.queue.push_back(line);
            if let Some(w) = s.waker.take() {
                w.wake();
            }
        }
        true
    }

    /// Ends the response now. Lines still waiting are discarded.
    pub fn end(&self) {
        let mut s = self.shared.lock();
        if s.ended {
            return;
        }
        s.ended = true;
        s.queue.clear();
        if let Some(w) = s.waker.take() {
            w.wake();
        }
    }

    /// True when both are the producer end of the same stream.
    pub fn same_as(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.shared, &other.shared)
    }

    /// True once the client left or the stream was ended.
    #[cfg(test)]
    pub fn is_over(&self) -> bool {
        let s = self.shared.lock();
        s.ended || s.closed
    }
}

/// The consumer end: a response body fed by a [`StreamWriter`]. Dropping it (the client left,
/// or the connection closed) marks the stream closed and runs the close hook once.
pub struct StreamBody {
    shared: Arc<Shared>,
    on_close: Option<Box<dyn FnOnce() + Send + Sync>>,
}

pub fn stream(cap: usize, overflow: Overflow) -> (StreamWriter, StreamBody) {
    let shared = Arc::new(Shared {
        state: Mutex::new(State {
            queue: VecDeque::with_capacity(cap),
            cap,
            overflow,
            ended: false,
            closed: false,
            waker: None,
        }),
    });
    (
        StreamWriter {
            shared: Arc::clone(&shared),
        },
        StreamBody {
            shared,
            on_close: None,
        },
    )
}

impl StreamBody {
    pub fn on_close(mut self, hook: impl FnOnce() + Send + Sync + 'static) -> Self {
        self.on_close = Some(Box::new(hook));
        self
    }

    pub fn boxed_body(self) -> Body {
        self.boxed()
    }
}

impl HttpBody for StreamBody {
    type Data = Bytes;
    type Error = Infallible;

    fn poll_frame(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, Infallible>>> {
        let mut s = self.shared.lock();
        if let Some(line) = s.queue.pop_front() {
            return Poll::Ready(Some(Ok(Frame::data(line))));
        }
        if s.ended {
            return Poll::Ready(None);
        }
        s.waker = Some(cx.waker().clone());
        Poll::Pending
    }
}

impl Drop for StreamBody {
    fn drop(&mut self) {
        {
            let mut s = self.shared.lock();
            s.closed = true;
            s.queue.clear();
            s.waker = None;
        }
        if let Some(hook) = self.on_close.take() {
            hook();
        }
    }
}

pub fn ndjson_response(body: Body) -> Response<Body> {
    Response::builder()
        .status(StatusCode::OK)
        .header("Content-Type", "application/x-ndjson; charset=utf-8")
        .header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .header("X-Accel-Buffering", "no")
        .body(body)
        .unwrap_or_else(|_| Response::new(empty()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use http_body_util::BodyExt;

    async fn next(body: &mut StreamBody) -> Option<Bytes> {
        body.frame()
            .await
            .and_then(Result::ok)
            .and_then(|f| f.into_data().ok())
    }

    #[tokio::test]
    async fn drop_new_keeps_the_first_line() {
        let (w, mut b) = stream(1, Overflow::DropNew);
        assert!(w.push(Bytes::from_static(b"a\n")));
        assert!(w.push(Bytes::from_static(b"b\n")));
        assert_eq!(next(&mut b).await.as_deref(), Some(&b"a\n"[..]));
        w.end();
        assert!(next(&mut b).await.is_none());
    }

    #[tokio::test]
    async fn drop_oldest_keeps_the_latest_lines() {
        let (w, mut b) = stream(2, Overflow::DropOldest);
        for l in ["1\n", "2\n", "3\n"] {
            w.push(Bytes::from(l));
        }
        assert_eq!(next(&mut b).await.as_deref(), Some(&b"2\n"[..]));
        assert_eq!(next(&mut b).await.as_deref(), Some(&b"3\n"[..]));
    }

    #[tokio::test]
    async fn end_discards_waiting_lines_and_stops_pushes() {
        let (w, mut b) = stream(4, Overflow::DropOldest);
        w.push(Bytes::from("1\n"));
        w.end();
        assert!(!w.push(Bytes::from("2\n")));
        assert!(next(&mut b).await.is_none());
        assert!(w.is_over());
    }

    #[tokio::test]
    async fn dropping_the_body_closes_the_stream_and_runs_the_hook_once() {
        let hits = Arc::new(Mutex::new(0));
        let h = Arc::clone(&hits);
        let (w, b) = stream(1, Overflow::DropNew);
        let b = b.on_close(move || *h.lock().unwrap() += 1);
        drop(b);
        assert!(w.is_over());
        assert!(!w.push(Bytes::from("x")));
        assert_eq!(*hits.lock().unwrap(), 1);
    }

    #[tokio::test]
    async fn waits_for_a_line() {
        let (w, mut b) = stream(1, Overflow::DropNew);
        let t = tokio::spawn(async move { next(&mut b).await });
        tokio::task::yield_now().await;
        w.push(Bytes::from("z\n"));
        assert_eq!(t.await.unwrap().as_deref(), Some(&b"z\n"[..]));
    }

    #[test]
    fn json_responses_never_carry_cors_headers() {
        let r = json(200, "{}", Some("GET"));
        assert!(!r
            .headers()
            .keys()
            .any(|k| k.as_str().starts_with("access-control")));
        assert_eq!(r.headers()["cache-control"], "no-store");
        assert_eq!(r.headers()["allow"], "GET");
    }
}
