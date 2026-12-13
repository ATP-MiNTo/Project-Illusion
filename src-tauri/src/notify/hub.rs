//! Holds the clean notices to relay. A port of `notify/hub.ts`.

use super::{to_notice_line, Notice};
use crate::util::Clock;
use std::collections::HashSet;
use std::sync::{Arc, Mutex, MutexGuard};

/// Most notices kept for a stream that connects later.
pub const HUB_BUFFER: usize = 20;
/// A notice older than this (by its own `createdAt`) is never shown.
pub const MAX_AGE_MS: i64 = 10 * 60 * 1000;
/// Most lines waiting for a slow stream before the oldest is dropped.
pub const MAX_PENDING_LINES: usize = 20;

pub trait NoticeSink: Send + Sync {
    /// Called once per notice, in order, with one JSON line.
    fn notice(&self, line: String);
}

struct Inner {
    ring: Vec<Option<Notice>>,
    sent: HashSet<String>,
    next: usize,
    sink: Option<(u64, Arc<dyn NoticeSink>)>,
}

/// A notice older than ten minutes is accepted by the caller but never kept or shown. The rest
/// sit in a small ring until a stream has been sent them; a stream that connects gets the ones it
/// has not had yet, then the live ones. One sink at a time.
pub struct NoticeHub {
    inner: Mutex<Inner>,
    now: Clock,
}

impl NoticeHub {
    pub fn new(now: Clock) -> Self {
        Self {
            inner: Mutex::new(Inner {
                ring: vec![None; HUB_BUFFER],
                sent: HashSet::new(),
                next: 0,
                sink: None,
            }),
            now,
        }
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn now_i64(&self) -> i64 {
        i64::try_from((self.now)()).unwrap_or(i64::MAX)
    }

    /// Takes a notice. Returns false when it is too old to show.
    pub fn publish(&self, notice: Notice) -> bool {
        let now = self.now_i64();
        if now - notice.created_ms > MAX_AGE_MS {
            return false;
        }
        let mut g = self.lock();
        let at = g.next;
        if let Some(old) = g.ring[at].take() {
            g.sent.remove(&old.id);
        }
        let line = g.sink.is_some().then(|| to_notice_line(&notice));
        if let Some(line) = line {
            g.sent.insert(notice.id.clone());
            if let Some((_, sink)) = &g.sink {
                sink.notice(line);
            }
        }
        g.ring[at] = Some(notice);
        g.next = (at + 1) % HUB_BUFFER;
        true
    }

    /// Connects a stream, replacing the previous one. Replays what it has not had, oldest first.
    pub fn attach(&self, id: u64, sink: Arc<dyn NoticeSink>) {
        let now = self.now_i64();
        let mut g = self.lock();
        g.sink = Some((id, Arc::clone(&sink)));
        let start = g.next;
        for i in 0..HUB_BUFFER {
            let Some(n) = g.ring[(start + i) % HUB_BUFFER].clone() else {
                continue;
            };
            if !g.sent.contains(&n.id) && now - n.created_ms <= MAX_AGE_MS {
                g.sent.insert(n.id.clone());
                sink.notice(to_notice_line(&n));
            }
        }
    }

    /// Disconnects the stream `id`, unless a newer one has already replaced it.
    pub fn detach(&self, id: u64) {
        let mut g = self.lock();
        if g.sink.as_ref().is_some_and(|(current, _)| *current == id) {
            g.sink = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    struct Collect(Mutex<Vec<String>>);
    impl NoticeSink for Collect {
        fn notice(&self, line: String) {
            self.0.lock().unwrap().push(line);
        }
    }
    impl Collect {
        fn new() -> Arc<Self> {
            Arc::new(Self(Mutex::new(Vec::new())))
        }
        fn ids(&self) -> Vec<String> {
            self.0
                .lock()
                .unwrap()
                .iter()
                .map(|l| {
                    let v: serde_json::Value = serde_json::from_str(l).unwrap();
                    v["id"].as_str().unwrap().to_owned()
                })
                .collect()
        }
    }

    fn notice(id: &str, created_ms: i64) -> Notice {
        Notice {
            id: id.into(),
            from: "app".into(),
            kind: "pr.new".into(),
            priority: "normal".into(),
            title: "t".into(),
            body: None,
            created_at: crate::notify::time::format_iso(created_ms),
            created_ms,
        }
    }

    fn clock(t: Arc<AtomicU64>) -> Clock {
        Arc::new(move || t.load(Ordering::SeqCst))
    }

    const T0: u64 = 1_800_000_000_000;

    #[test]
    fn live_notices_reach_the_sink() {
        let hub = NoticeHub::new(clock(Arc::new(AtomicU64::new(T0))));
        let sink = Collect::new();
        hub.attach(1, sink.clone());
        assert!(hub.publish(notice("a", T0 as i64)));
        assert_eq!(sink.ids(), ["a"]);
    }

    #[test]
    fn replays_only_what_the_stream_has_not_had() {
        let hub = NoticeHub::new(clock(Arc::new(AtomicU64::new(T0))));
        hub.publish(notice("a", T0 as i64));
        hub.publish(notice("b", T0 as i64));
        let first = Collect::new();
        hub.attach(1, first.clone());
        assert_eq!(first.ids(), ["a", "b"]);
        hub.detach(1);
        hub.publish(notice("c", T0 as i64));
        let second = Collect::new();
        hub.attach(2, second.clone());
        assert_eq!(second.ids(), ["c"], "a and b were already sent");
    }

    #[test]
    fn old_notices_are_never_kept_or_shown() {
        let t = Arc::new(AtomicU64::new(T0));
        let hub = NoticeHub::new(clock(t.clone()));
        assert!(!hub.publish(notice("old", T0 as i64 - MAX_AGE_MS - 1)));
        assert!(hub.publish(notice("edge", T0 as i64 - MAX_AGE_MS)));
        t.store(T0 + 1, Ordering::SeqCst);
        let sink = Collect::new();
        hub.attach(1, sink.clone());
        assert!(sink.ids().is_empty(), "edge is now older than ten minutes");
    }

    #[test]
    fn buffer_keeps_the_last_twenty_in_order() {
        let hub = NoticeHub::new(clock(Arc::new(AtomicU64::new(T0))));
        for i in 0..25 {
            hub.publish(notice(&format!("n{i}"), T0 as i64));
        }
        let sink = Collect::new();
        hub.attach(1, sink.clone());
        let ids = sink.ids();
        assert_eq!(ids.len(), HUB_BUFFER);
        assert_eq!(ids.first().map(String::as_str), Some("n5"));
        assert_eq!(ids.last().map(String::as_str), Some("n24"));
    }

    #[test]
    fn a_new_sink_replaces_the_old_and_a_stale_detach_is_ignored() {
        let hub = NoticeHub::new(clock(Arc::new(AtomicU64::new(T0))));
        let a = Collect::new();
        let b = Collect::new();
        hub.attach(1, a.clone());
        hub.attach(2, b.clone());
        hub.detach(1);
        hub.publish(notice("x", T0 as i64));
        assert!(a.ids().is_empty());
        assert_eq!(b.ids(), ["x"]);
    }
}
