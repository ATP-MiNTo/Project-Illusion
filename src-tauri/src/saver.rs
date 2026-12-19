//! The screensaver's pure rules, with no operating system call and no clock: the saved choices
//! (`app.json`'s `saver`), the route values, and the decision of the idle watcher (open, close or
//! stay). Compiled and tested everywhere; only the desktop code reads the idle time and builds
//! the window.

use crate::screens::Choice;
use std::time::Duration;

/// The "after" choices, in minutes.
pub const AFTER_CHOICES: [u8; 5] = [1, 5, 10, 15, 30];
/// The default "after", in minutes.
pub const DEFAULT_AFTER: u8 = 10;
/// Input in the first second after the saver opened is ignored (the click on "Preview" or the
/// jitter of a hand leaving the mouse).
pub const GRACE_MS: u64 = 1000;
/// A preview has a longer grace: the hand is still on the mouse from the click.
pub const PREVIEW_GRACE_MS: u64 = 1500;
/// How much earlier than the window's age the last input may be and still count as before it.
pub const TOLERANCE_MS: u64 = 250;
/// How often the watcher reads the idle time while the saver is closed, and while it is open.
pub const CLOSED_POLL: Duration = Duration::from_secs(5);
pub const OPEN_POLL: Duration = Duration::from_millis(250);

/// The saved choices. The look is `Same` (the current look) or a preset, never `Nothing`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SaverPrefs {
    pub on: bool,
    pub after_min: u8,
    pub look: Choice,
}

impl Default for SaverPrefs {
    fn default() -> Self {
        Self {
            on: false,
            after_min: DEFAULT_AFTER,
            look: Choice::Same,
        }
    }
}

/// `same` or `look:<id>`; `nothing` and anything else is not a saver look.
pub fn parse_look(text: &str) -> Option<Choice> {
    match Choice::parse(text)? {
        Choice::Nothing => None,
        choice => Some(choice),
    }
}

/// One of 1, 5, 10, 15 or 30, as plain digits (no sign, no leading zero).
pub fn parse_after(text: &str) -> Option<u8> {
    let minutes: u8 = text.parse().ok()?;
    (text == minutes.to_string() && AFTER_CHOICES.contains(&minutes)).then_some(minutes)
}

impl SaverPrefs {
    /// Reads the `saver` value of `app.json`. Each field has its own default; a value that is not
    /// an object is all defaults.
    pub fn from_json(value: Option<&serde_json::Value>) -> Self {
        let defaults = Self::default();
        let Some(object) = value.and_then(serde_json::Value::as_object) else {
            return defaults;
        };
        Self {
            on: object
                .get("on")
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(defaults.on),
            after_min: object
                .get("after")
                .and_then(serde_json::Value::as_u64)
                .and_then(|n| u8::try_from(n).ok())
                .filter(|n| AFTER_CHOICES.contains(n))
                .unwrap_or(defaults.after_min),
            look: object
                .get("look")
                .and_then(|v| v.as_str())
                .and_then(parse_look)
                .unwrap_or(defaults.look),
        }
    }

    /// The `saver` value of `app.json`.
    pub fn to_json(self) -> String {
        format!(
            "{{\"on\":{},\"after\":{},\"look\":\"{}\"}}",
            self.on,
            self.after_min,
            self.look.name()
        )
    }

    pub fn after_ms(self) -> u64 {
        u64::from(self.after_min) * 60_000
    }
}

/// One change of the saved choices, from a page request.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SaverPref {
    On(bool),
    /// Minutes, one of `AFTER_CHOICES`.
    After(u8),
    /// `Same` or a preset, never `Nothing`.
    Look(Choice),
}

/// How the idle time is worked out from the 32-bit tick of the last input and the current tick
/// (Windows: `GetLastInputInfo` and `GetTickCount64`). The 32-bit tick wraps every 49.7 days, so
/// the difference is taken on the low 32 bits.
#[cfg(any(windows, test))]
pub fn idle_from_ticks(now_tick: u64, last_input_tick: u32) -> u64 {
    // Truncation to the low 32 bits is the point.
    #[allow(clippy::cast_possible_truncation)]
    let now = now_tick as u32;
    u64::from(now.wrapping_sub(last_input_tick))
}

/// What the open saver is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct OpenInfo {
    /// How long ago it opened.
    pub elapsed_ms: u64,
    /// Opened by the Preview button, not by the idle time.
    pub preview: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Action {
    Open,
    Close,
    Stay,
}

/// One tick of the watcher.
///
/// Closed: open when the person has been idle for `after_ms` and no full-screen app or locked
/// session blocks it. Open: close when the grace has passed and the last input came after the
/// window opened (`idle_ms` is less than its age, with a little tolerance). A block never closes
/// an open saver: its own full-screen window can read as a full-screen app.
pub fn decide(idle_ms: u64, after_ms: u64, blocked: bool, open: Option<OpenInfo>) -> Action {
    match open {
        None if idle_ms >= after_ms && !blocked => Action::Open,
        None => Action::Stay,
        Some(info) => {
            let grace = if info.preview {
                PREVIEW_GRACE_MS
            } else {
                GRACE_MS
            };
            if info.elapsed_ms >= grace && idle_ms.saturating_add(TOLERANCE_MS) < info.elapsed_ms {
                Action::Close
            } else {
                Action::Stay
            }
        }
    }
}

/// How long the watcher waits before its next tick.
pub fn poll_every(open: bool) -> Duration {
    if open {
        OPEN_POLL
    } else {
        CLOSED_POLL
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const AFTER: u64 = 60_000;

    fn open(elapsed_ms: u64, preview: bool) -> Option<OpenInfo> {
        Some(OpenInfo {
            elapsed_ms,
            preview,
        })
    }

    #[test]
    fn it_opens_only_when_idle_long_enough_and_not_blocked() {
        assert_eq!(decide(AFTER - 1, AFTER, false, None), Action::Stay);
        assert_eq!(decide(AFTER, AFTER, false, None), Action::Open);
        assert_eq!(decide(AFTER * 3, AFTER, false, None), Action::Open);
        assert_eq!(decide(AFTER, AFTER, true, None), Action::Stay);
        assert_eq!(decide(0, AFTER, false, None), Action::Stay);
    }

    #[test]
    fn it_closes_on_input_after_it_opened_but_not_in_the_grace() {
        // Idle keeps growing with the window's age: no input, stay.
        assert_eq!(
            decide(AFTER + 5000, AFTER, false, open(5000, false)),
            Action::Stay
        );
        // Input right after it opened (idle 100 ms, age 5 s): close.
        assert_eq!(decide(100, AFTER, false, open(5000, false)), Action::Close);
        // The same input inside the grace is ignored.
        assert_eq!(decide(100, AFTER, false, open(999, false)), Action::Stay);
        assert_eq!(decide(100, AFTER, false, open(1000, false)), Action::Close);
        assert_eq!(decide(100, AFTER, false, open(1400, false)), Action::Close);
        // Input within the tolerance of the opening does not count.
        assert_eq!(decide(4800, AFTER, false, open(5000, false)), Action::Stay);
        assert_eq!(decide(4749, AFTER, false, open(5000, false)), Action::Close);
    }

    #[test]
    fn a_preview_has_a_longer_grace_and_closes_by_the_same_rule() {
        assert_eq!(decide(0, AFTER, false, open(1400, true)), Action::Stay);
        assert_eq!(decide(0, AFTER, false, open(1500, true)), Action::Close);
        // The click before the preview: idle is just over the age, so it stays.
        assert_eq!(decide(2300, 0, false, open(2000, true)), Action::Stay);
    }

    #[test]
    fn a_block_never_closes_an_open_saver() {
        assert_eq!(
            decide(AFTER + 5000, AFTER, true, open(5000, false)),
            Action::Stay
        );
        assert_eq!(decide(100, AFTER, true, open(5000, false)), Action::Close);
    }

    #[test]
    fn it_polls_faster_while_open() {
        assert_eq!(poll_every(false), Duration::from_secs(5));
        assert_eq!(poll_every(true), Duration::from_millis(250));
    }

    #[test]
    fn idle_time_survives_the_tick_wrap() {
        assert_eq!(idle_from_ticks(10_000, 4_000), 6_000);
        assert_eq!(idle_from_ticks(0, 0), 0);
        // The 32-bit tick wrapped between the input and now.
        assert_eq!(idle_from_ticks(0x1_0000_0000 + 500, u32::MAX - 499), 1000);
        assert_eq!(idle_from_ticks(u64::from(u32::MAX) + 1, u32::MAX), 1);
    }

    #[test]
    fn the_after_values_are_exact() {
        for good in ["1", "5", "10", "15", "30"] {
            assert!(parse_after(good).is_some(), "{good}");
        }
        for bad in [
            "", "0", "00", "01", "05", "2", "60", "31", "+5", "-5", " 5", "5 ", "5.0", "256", "a",
            "٥",
        ] {
            assert_eq!(parse_after(bad), None, "{bad:?}");
        }
        assert_eq!(parse_after("15"), Some(15));
    }

    #[test]
    fn the_look_is_same_or_a_preset() {
        assert_eq!(parse_look("same"), Some(Choice::Same));
        assert!(matches!(parse_look("look:calm-sea"), Some(Choice::Look(_))));
        for bad in ["nothing", "look:", "look:UP", "calm", "", "look:a/b"] {
            assert_eq!(parse_look(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn the_saved_choices_round_trip_and_each_field_has_its_default() {
        let defaults = SaverPrefs::default();
        assert!(!defaults.on);
        assert_eq!(defaults.after_min, 10);
        assert_eq!(defaults.look, Choice::Same);
        assert_eq!(defaults.after_ms(), 600_000);
        assert_eq!(SaverPrefs::from_json(None), defaults);

        let chosen = SaverPrefs {
            on: true,
            after_min: 30,
            look: parse_look("look:calm-sea").unwrap(),
        };
        let text = chosen.to_json();
        assert_eq!(
            text,
            "{\"on\":true,\"after\":30,\"look\":\"look:calm-sea\"}"
        );
        let value: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(SaverPrefs::from_json(Some(&value)), chosen);

        let each = |json: &str| {
            let value: serde_json::Value = serde_json::from_str(json).unwrap();
            SaverPrefs::from_json(Some(&value))
        };
        assert_eq!(
            each("{\"on\":true}"),
            SaverPrefs {
                on: true,
                ..defaults
            }
        );
        assert_eq!(
            each("{\"on\":\"yes\",\"after\":7,\"look\":\"nothing\"}"),
            defaults
        );
        assert_eq!(each("{\"after\":5,\"look\":5}").after_min, 5);
        assert_eq!(each("[]"), defaults);
        assert_eq!(each("{\"after\":-5}"), defaults);
        assert_eq!(each("{\"after\":300}"), defaults);
    }
}
