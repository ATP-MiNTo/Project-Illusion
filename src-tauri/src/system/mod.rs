//! `GET /api/system`: CPU, memory and power, and nothing that identifies the machine.

#[cfg(target_os = "linux")]
pub mod linux;
#[cfg(target_os = "macos")]
pub mod macos;
pub mod parsers;
#[cfg(windows)]
pub mod windows;

use crate::util::Clock;
use parsers::{cpu_percent, CpuTimes};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;
use tokio::sync::watch;

pub const CPU_WINDOW_MS: u64 = 1000;
pub const POWER_CACHE_MS: u64 = 15_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Power {
    Mains,
    Battery,
    Unknown,
}

impl Power {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Mains => "mains",
            Self::Battery => "battery",
            Self::Unknown => "unknown",
        }
    }
}

/// Exactly three values and nothing that identifies the machine.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SystemReading {
    pub cpu: Option<u8>,
    pub memory: Option<u8>,
    pub power: Power,
}

impl SystemReading {
    pub const EMPTY: SystemReading = SystemReading {
        cpu: None,
        memory: None,
        power: Power::Unknown,
    };

    pub fn to_body(self) -> String {
        let num = |v: Option<u8>| v.map_or_else(|| "null".to_string(), |n| n.to_string());
        format!(
            "{{\"cpu\":{},\"memory\":{},\"power\":\"{}\"}}",
            num(self.cpu),
            num(self.memory),
            self.power.as_str()
        )
    }
}

/// One system's way to read the machine. Calls are quick and may block briefly.
pub trait SystemSource: Send + Sync + 'static {
    fn cpu_times(&self) -> Option<CpuTimes>;
    fn memory_percent(&self) -> Option<u8>;
    fn power(&self) -> Power;
}

/// A system with no readings (and the stand-in for tests).
#[allow(dead_code)]
pub struct NoSystem;

impl SystemSource for NoSystem {
    fn cpu_times(&self) -> Option<CpuTimes> {
        None
    }
    fn memory_percent(&self) -> Option<u8> {
        None
    }
    fn power(&self) -> Power {
        Power::Unknown
    }
}

pub fn platform_source() -> Arc<dyn SystemSource> {
    #[cfg(windows)]
    {
        Arc::new(windows::WindowsSystem)
    }
    #[cfg(target_os = "linux")]
    {
        Arc::new(linux::LinuxSystem)
    }
    #[cfg(target_os = "macos")]
    {
        Arc::new(macos::MacSystem)
    }
    #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
    {
        Arc::new(NoSystem)
    }
}

struct State {
    inflight: Option<watch::Receiver<Option<SystemReading>>>,
    power: Power,
    power_at: Option<u64>,
}

/// Takes one reading at a time: concurrent callers share the reading in flight. Power is cached
/// for 15 s.
pub struct SystemReader {
    source: Arc<dyn SystemSource>,
    clock: Clock,
    window: Duration,
    state: Arc<Mutex<State>>,
}

fn lock(state: &Mutex<State>) -> MutexGuard<'_, State> {
    state
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

impl SystemReader {
    pub fn new(source: Arc<dyn SystemSource>, clock: Clock) -> Self {
        Self::with_window(source, clock, Duration::from_millis(CPU_WINDOW_MS))
    }

    pub fn with_window(source: Arc<dyn SystemSource>, clock: Clock, window: Duration) -> Self {
        Self {
            source,
            clock,
            window,
            state: Arc::new(Mutex::new(State {
                inflight: None,
                power: Power::Unknown,
                power_at: None,
            })),
        }
    }

    pub async fn read(&self) -> SystemReading {
        let mut rx = {
            let mut g = lock(&self.state);
            if let Some(rx) = &g.inflight {
                rx.clone()
            } else {
                let (tx, rx) = watch::channel(None);
                g.inflight = Some(rx.clone());
                let source = Arc::clone(&self.source);
                let clock = Arc::clone(&self.clock);
                let state = Arc::clone(&self.state);
                let window = self.window;
                tokio::spawn(async move {
                    let reading = take(source, clock, &state, window).await;
                    let _ = tx.send(Some(reading));
                    lock(&state).inflight = None;
                });
                rx
            }
        };
        let reading = rx.wait_for(Option::is_some).await.ok().and_then(|v| *v);
        reading.unwrap_or(SystemReading::EMPTY)
    }
}

async fn read_power(source: Arc<dyn SystemSource>, clock: &Clock, state: &Mutex<State>) -> Power {
    let now = clock();
    {
        let g = lock(state);
        if g.power_at
            .is_some_and(|at| now.saturating_sub(at) < POWER_CACHE_MS)
        {
            return g.power;
        }
    }
    let power = tokio::task::spawn_blocking(move || source.power())
        .await
        .unwrap_or(Power::Unknown);
    let mut g = lock(state);
    g.power = power;
    g.power_at = Some(now);
    power
}

async fn take(
    source: Arc<dyn SystemSource>,
    clock: Clock,
    state: &Mutex<State>,
    window: Duration,
) -> SystemReading {
    let cpu = async {
        let a = source.cpu_times()?;
        tokio::time::sleep(window).await;
        cpu_percent(a, source.cpu_times()?)
    };
    let memory = async { source.memory_percent() };
    let power = read_power(Arc::clone(&source), &clock, state);
    let (cpu, memory, power) = tokio::join!(cpu, memory, power);
    SystemReading { cpu, memory, power }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};

    struct Fake {
        cpu_calls: AtomicUsize,
        power_calls: AtomicUsize,
        power: Mutex<Power>,
    }

    impl SystemSource for Fake {
        fn cpu_times(&self) -> Option<CpuTimes> {
            let n = self.cpu_calls.fetch_add(1, Ordering::SeqCst);
            // Each pair of calls is 100 total, 25 idle: 75 percent.
            Some(CpuTimes {
                idle: 25 * n as u64 % 50,
                total: 100 * (n as u64 % 2),
            })
        }
        fn memory_percent(&self) -> Option<u8> {
            Some(42)
        }
        fn power(&self) -> Power {
            self.power_calls.fetch_add(1, Ordering::SeqCst);
            *self.power.lock().unwrap()
        }
    }

    fn fake() -> Arc<Fake> {
        Arc::new(Fake {
            cpu_calls: AtomicUsize::new(0),
            power_calls: AtomicUsize::new(0),
            power: Mutex::new(Power::Mains),
        })
    }

    #[tokio::test(start_paused = true)]
    async fn concurrent_requests_share_one_reading() {
        let f = fake();
        let t = Arc::new(AtomicU64::new(0));
        let tc = t.clone();
        let r = Arc::new(SystemReader::new(
            f.clone(),
            Arc::new(move || tc.load(Ordering::SeqCst)),
        ));
        let a = tokio::spawn({
            let r = r.clone();
            async move { r.read().await }
        });
        let b = tokio::spawn({
            let r = r.clone();
            async move { r.read().await }
        });
        let (a, b) = (a.await.unwrap(), b.await.unwrap());
        assert_eq!(
            a,
            SystemReading {
                cpu: Some(75),
                memory: Some(42),
                power: Power::Mains
            }
        );
        assert_eq!(a, b);
        assert_eq!(
            f.cpu_calls.load(Ordering::SeqCst),
            2,
            "one sample pair for both callers"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn power_is_cached_for_fifteen_seconds() {
        let f = fake();
        let t = Arc::new(AtomicU64::new(1000));
        let tc = t.clone();
        let r = SystemReader::new(f.clone(), Arc::new(move || tc.load(Ordering::SeqCst)));
        r.read().await;
        t.store(1000 + 14_999, Ordering::SeqCst);
        *f.power.lock().unwrap() = Power::Battery;
        assert_eq!(r.read().await.power, Power::Mains);
        assert_eq!(f.power_calls.load(Ordering::SeqCst), 1);
        t.store(1000 + 15_000, Ordering::SeqCst);
        assert_eq!(r.read().await.power, Power::Battery);
        assert_eq!(f.power_calls.load(Ordering::SeqCst), 2);
    }

    #[tokio::test(start_paused = true)]
    async fn a_failing_source_gives_nulls() {
        let r = SystemReader::new(Arc::new(NoSystem), Arc::new(|| 0));
        assert_eq!(r.read().await, SystemReading::EMPTY);
        assert_eq!(
            SystemReading::EMPTY.to_body(),
            "{\"cpu\":null,\"memory\":null,\"power\":\"unknown\"}"
        );
    }

    #[test]
    fn body_has_exactly_three_values() {
        let r = SystemReading {
            cpu: Some(7),
            memory: Some(100),
            power: Power::Battery,
        };
        assert_eq!(
            r.to_body(),
            "{\"cpu\":7,\"memory\":100,\"power\":\"battery\"}"
        );
    }
}
