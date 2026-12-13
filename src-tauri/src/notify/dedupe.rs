use std::collections::HashSet;

/// The last `capacity` ids seen. A set answers in O(1); a ring forgets the oldest.
pub struct SeenIds {
    set: HashSet<String>,
    ring: Vec<Option<String>>,
    next: usize,
}

impl SeenIds {
    pub fn new(capacity: usize) -> Self {
        Self {
            set: HashSet::with_capacity(capacity),
            ring: vec![None; capacity],
            next: 0,
        }
    }

    /// Remembers `id`. Returns false when it was already known.
    pub fn add(&mut self, id: &str) -> bool {
        if self.set.contains(id) {
            return false;
        }
        if let Some(old) = self.ring[self.next].take() {
            self.set.remove(&old);
        }
        self.ring[self.next] = Some(id.to_owned());
        self.set.insert(id.to_owned());
        self.next = (self.next + 1) % self.ring.len();
        true
    }

    #[cfg(test)]
    pub fn len(&self) -> usize {
        self.set.len()
    }
}

/// Token bucket: `per_second` tokens a second up to `burst`. Time is passed in.
pub struct TokenBucket {
    per_second: f64,
    burst: f64,
    tokens: f64,
    last: Option<u64>,
}

impl TokenBucket {
    pub fn new(per_second: f64, burst: f64) -> Self {
        Self {
            per_second,
            burst,
            tokens: burst,
            last: None,
        }
    }

    pub fn take(&mut self, now_ms: u64) -> bool {
        if let Some(last) = self.last {
            let elapsed = now_ms.saturating_sub(last) as f64 / 1000.0;
            self.tokens = (self.tokens + elapsed * self.per_second).min(self.burst);
        }
        self.last = Some(now_ms);
        if self.tokens < 1.0 {
            return false;
        }
        self.tokens -= 1.0;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seen_remembers_and_forgets_the_oldest() {
        let mut s = SeenIds::new(3);
        assert!(s.add("a"));
        assert!(!s.add("a"));
        assert!(s.add("b"));
        assert!(s.add("c"));
        assert_eq!(s.len(), 3);
        assert!(s.add("d"), "evicts a");
        assert_eq!(s.len(), 3);
        assert!(s.add("a"), "a was forgotten");
        assert!(!s.add("d"));
    }

    #[test]
    fn thousand_ring() {
        let mut s = SeenIds::new(1000);
        for i in 0..1500 {
            assert!(s.add(&i.to_string()));
        }
        assert_eq!(s.len(), 1000);
        assert!(!s.add("1499"));
        assert!(s.add("0"));
    }

    #[test]
    fn bucket_bursts_then_refills() {
        let mut b = TokenBucket::new(10.0, 30.0);
        for _ in 0..30 {
            assert!(b.take(0));
        }
        assert!(!b.take(0));
        assert!(!b.take(50), "half a token");
        assert!(b.take(100), "one token after 100 ms");
        assert!(!b.take(100));
        for _ in 0..30 {
            assert!(b.take(10_000));
        }
        assert!(!b.take(10_000), "never more than the burst");
    }
}
