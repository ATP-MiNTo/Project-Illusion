//! The screens the wallpaper can draw on, with no operating system call: how a screen is told
//! apart from the others (a key), the stable order of the connected screens, what each screen is
//! set to show (`app.json`'s `screens`), and the plan that turns screens and choices into the
//! wallpaper windows to have. Compiled and tested everywhere; only the desktop code calls the
//! operating system and feeds this module.

use crate::desktop::layout::Rect;

/// Screens past the eighth are ignored.
pub const MAX_SCREENS: usize = 8;
/// A look id is `^[a-z0-9-]{1,40}$`, the same pattern the page uses.
const MAX_LOOK_ID: usize = 40;
/// The key is 16 lowercase hex digits.
const KEY_LEN: usize = 16;

/// A preset's id, held inline so a route can stay `Copy`. Always matches `^[a-z0-9-]{1,40}$`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LookId {
    bytes: [u8; MAX_LOOK_ID],
    len: u8,
}

impl LookId {
    pub fn parse(text: &str) -> Option<Self> {
        let raw = text.as_bytes();
        if raw.is_empty()
            || raw.len() > MAX_LOOK_ID
            || !raw
                .iter()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
        {
            return None;
        }
        let mut bytes = [0u8; MAX_LOOK_ID];
        bytes[..raw.len()].copy_from_slice(raw);
        Some(Self {
            bytes,
            len: u8::try_from(raw.len()).ok()?,
        })
    }

    pub fn as_str(&self) -> &str {
        std::str::from_utf8(&self.bytes[..usize::from(self.len)]).unwrap_or("")
    }
}

/// What a screen other than the main one shows.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Choice {
    /// The same look as the main screen (the default).
    #[default]
    Same,
    /// No wallpaper window on this screen.
    Nothing,
    /// A saved preset's look, never saved as a setting.
    Look(LookId),
}

impl Choice {
    /// `same`, `nothing` or `look:<id>`.
    pub fn parse(text: &str) -> Option<Self> {
        match text {
            "same" => Some(Self::Same),
            "nothing" => Some(Self::Nothing),
            _ => text
                .strip_prefix("look:")
                .and_then(LookId::parse)
                .map(Self::Look),
        }
    }

    pub fn name(&self) -> String {
        match self {
            Self::Same => "same".to_string(),
            Self::Nothing => "nothing".to_string(),
            Self::Look(id) => format!("look:{}", id.as_str()),
        }
    }
}

/// FNV-1a, 64 bits.
fn fnv1a64(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in bytes {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    hash
}

/// A monitor as the system reports it: its name (empty when it has none) and its place in
/// physical pixels.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RawMonitor {
    pub name: String,
    pub rect: Rect,
}

/// One connected screen. Its index is its place in the list `arrange` returns.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Screen {
    pub key: String,
    pub rect: Rect,
    pub primary: bool,
}

/// The key of a screen: FNV-1a 64 of `name|WIDTHxHEIGHT`, as 16 lowercase hex digits. A second
/// screen with the same name and size gets `#2` (and so on) after the size, in list order, so two
/// identical monitors still have their own key.
fn key_of(name: &str, rect: &Rect, nth: usize) -> String {
    let mut text = format!("{name}|{}x{}", rect.width(), rect.height());
    if nth > 1 {
        text.push_str(&format!("#{nth}"));
    }
    format!("{:016x}", fnv1a64(text.as_bytes()))
}

/// The stable list: the primary screen first, then the others by x and then y (then by their
/// edges and name, so the order never depends on how the system listed them). At most eight.
/// `primary` is what the system calls the primary monitor; when it is not in the list the screen
/// at the origin is the primary one, and failing that the first.
pub fn arrange(raw: Vec<RawMonitor>, primary: Option<&RawMonitor>) -> Vec<Screen> {
    if raw.is_empty() {
        return Vec::new();
    }
    let first = primary
        .and_then(|p| raw.iter().position(|m| m == p))
        .or_else(|| raw.iter().position(|m| m.rect.left == 0 && m.rect.top == 0))
        .unwrap_or(0);
    let mut others = raw;
    let main = others.remove(first);
    others.sort_by(|a, b| {
        (
            a.rect.left,
            a.rect.top,
            a.rect.right,
            a.rect.bottom,
            &a.name,
        )
            .cmp(&(
                b.rect.left,
                b.rect.top,
                b.rect.right,
                b.rect.bottom,
                &b.name,
            ))
    });
    let mut screens = Vec::with_capacity(others.len() + 1);
    let mut seen: Vec<String> = Vec::new();
    for (i, monitor) in std::iter::once(main).chain(others).enumerate() {
        if i >= MAX_SCREENS {
            break;
        }
        let base = format!(
            "{}|{}x{}",
            monitor.name,
            monitor.rect.width(),
            monitor.rect.height()
        );
        seen.push(base.clone());
        let nth = seen.iter().filter(|s| **s == base).count();
        screens.push(Screen {
            key: key_of(&monitor.name, &monitor.rect, nth),
            rect: monitor.rect,
            primary: i == 0,
        });
    }
    screens
}

/// A cheap fingerprint of the keys and rectangles, to tell whether the monitors changed.
pub fn signature(screens: &[Screen]) -> u64 {
    let mut text = String::with_capacity(screens.len() * 48);
    for screen in screens {
        text.push_str(&format!(
            "{}:{},{},{},{};",
            screen.key, screen.rect.left, screen.rect.top, screen.rect.right, screen.rect.bottom
        ));
    }
    fnv1a64(text.as_bytes())
}

/// The smallest rectangle that holds every screen (the virtual screen).
pub fn union(screens: &[Screen]) -> Option<Rect> {
    let mut all = screens.iter().map(|s| s.rect);
    let first = all.next()?;
    Some(all.fold(first, |a, r| {
        Rect::new(
            a.left.min(r.left),
            a.top.min(r.top),
            a.right.max(r.right),
            a.bottom.max(r.bottom),
        )
    }))
}

fn valid_key(key: &str) -> bool {
    key.len() == KEY_LEN
        && key
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

/// The saved per-screen choices (`app.json`'s `screens`), oldest first. A screen that shows the
/// same look as the main one is not stored: it is the default.
#[derive(Clone, Debug, PartialEq, Eq, Default)]
pub struct Choices(Vec<(String, Choice)>);

impl Choices {
    pub fn get(&self, key: &str) -> Choice {
        self.0
            .iter()
            .find(|(k, _)| k == key)
            .map_or(Choice::Same, |(_, c)| *c)
    }

    /// Changes one screen. When a ninth entry would not fit, the oldest entry of a screen that is
    /// not connected now (`known`) goes, or the oldest of all.
    pub fn set(&mut self, key: &str, choice: Choice, known: &[Screen]) {
        if !valid_key(key) {
            return;
        }
        if let Some(at) = self.0.iter().position(|(k, _)| k == key) {
            if choice == Choice::Same {
                self.0.remove(at);
            } else {
                self.0[at].1 = choice;
            }
            return;
        }
        if choice == Choice::Same {
            return;
        }
        if self.0.len() >= MAX_SCREENS {
            let gone = self
                .0
                .iter()
                .position(|(k, _)| !known.iter().any(|s| s.key == *k))
                .unwrap_or(0);
            self.0.remove(gone);
        }
        self.0.push((key.to_string(), choice));
    }

    /// Reads the `screens` field. A value that is not an object is empty; an entry with a bad key
    /// or choice is dropped on its own, `same` is dropped as the default, and at most eight stay.
    pub fn from_json(value: Option<&serde_json::Value>) -> Self {
        let Some(object) = value.and_then(serde_json::Value::as_object) else {
            return Self::default();
        };
        let mut list = Vec::new();
        for (key, choice) in object {
            if list.len() >= MAX_SCREENS {
                break;
            }
            let Some(choice) = choice.as_str().and_then(Choice::parse) else {
                continue;
            };
            if valid_key(key) && choice != Choice::Same {
                list.push((key.clone(), choice));
            }
        }
        Self(list)
    }

    /// The field's JSON text: `{"<key>":"nothing","<key>":"look:graphite"}`.
    pub fn to_json(&self) -> String {
        let mut out = String::from("{");
        for (i, (key, choice)) in self.0.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push_str(&format!("\"{key}\":\"{}\"", choice.name()));
        }
        out.push('}');
        out
    }
}

/// What screen `index` shows. The main screen always shows the same look.
pub fn shows(index: usize, screens: &[Screen], choices: &Choices) -> Choice {
    match screens.get(index) {
        Some(screen) if index > 0 => choices.get(&screen.key),
        _ => Choice::Same,
    }
}

/// One wallpaper window to have: its label, its address's query and the screen rectangle it fills.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Planned {
    pub label: String,
    pub query: String,
    pub rect: Rect,
}

/// The wallpaper windows for these screens. The main screen's window is `main`, the others are
/// `screen-<index>`; a screen set to "Nothing" has none. With `span` (the union of the screens)
/// there is only `main`, over all of it. Every address carries how many windows are drawn (or, when
/// spanning, how many screens), which the page uses for its quality cap.
pub fn plan(screens: &[Screen], choices: &Choices, span: Option<Rect>) -> Vec<Planned> {
    if screens.is_empty() {
        return Vec::new();
    }
    if let Some(rect) = span {
        return vec![Planned {
            label: "main".to_string(),
            query: format!("?mode=background&screens={}", screens.len()),
            rect,
        }];
    }
    let drawn: Vec<(usize, &Screen, Choice)> = screens
        .iter()
        .enumerate()
        .map(|(i, s)| (i, s, shows(i, screens, choices)))
        .filter(|(_, _, c)| *c != Choice::Nothing)
        .collect();
    let count = drawn.len();
    drawn
        .into_iter()
        .map(|(i, screen, choice)| {
            if i == 0 {
                return Planned {
                    label: "main".to_string(),
                    query: format!("?mode=background&screens={count}"),
                    rect: screen.rect,
                };
            }
            let mut query = format!("?mode=background&screen={i}&screens={count}");
            if let Choice::Look(id) = choice {
                query.push_str("&look=");
                query.push_str(id.as_str());
            }
            Planned {
                label: format!("screen-{i}"),
                query,
                rect: screen.rect,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn monitor(name: &str, l: i32, t: i32, w: i32, h: i32) -> RawMonitor {
        RawMonitor {
            name: name.to_string(),
            rect: Rect::new(l, t, l + w, t + h),
        }
    }

    fn key(n: u8) -> String {
        format!("{:016x}", u64::from(n))
    }

    #[test]
    fn fnv_matches_the_published_vectors() {
        assert_eq!(fnv1a64(b""), 0xcbf2_9ce4_8422_2325);
        assert_eq!(fnv1a64(b"a"), 0xaf63_dc4c_8601_ec8c);
        assert_eq!(fnv1a64(b"foobar"), 0x8594_4171_f739_67e8);
    }

    #[test]
    fn a_key_is_sixteen_hex_digits_and_depends_on_name_and_size() {
        let a = key_of("DELL U2720Q", &Rect::new(0, 0, 3840, 2160), 1);
        assert_eq!(a.len(), 16);
        assert!(valid_key(&a));
        assert_eq!(a, key_of("DELL U2720Q", &Rect::new(100, 50, 3940, 2210), 1));
        assert_ne!(a, key_of("DELL U2720Q", &Rect::new(0, 0, 1920, 1080), 1));
        assert_ne!(a, key_of("Other", &Rect::new(0, 0, 3840, 2160), 1));
        assert_ne!(a, key_of("DELL U2720Q", &Rect::new(0, 0, 3840, 2160), 2));
        // The text is exactly `name|WxH`.
        assert_eq!(
            key_of("", &Rect::new(0, 0, 10, 20), 1),
            format!("{:016x}", fnv1a64(b"|10x20"))
        );
    }

    #[test]
    fn the_primary_is_first_and_the_others_go_by_x_then_y() {
        let primary = monitor("P", 0, 0, 1920, 1080);
        let raw = vec![
            monitor("C", 3840, 0, 1920, 1080),
            monitor("B", 1920, 600, 1920, 1080),
            primary.clone(),
            monitor("A", -1920, 0, 1920, 1080),
            monitor("D", 1920, 0, 1280, 720),
        ];
        let list = arrange(raw.clone(), Some(&primary));
        let names: Vec<i32> = list.iter().map(|s| s.rect.left).collect();
        assert_eq!(names, vec![0, -1920, 1920, 1920, 3840]);
        assert_eq!(list[2].rect.top, 0, "x ties go by y");
        assert_eq!(list[3].rect.top, 600);
        assert!(list[0].primary && list.iter().skip(1).all(|s| !s.primary));
        // The order does not depend on how the system listed them.
        let mut reversed = raw;
        reversed.reverse();
        assert_eq!(arrange(reversed, Some(&primary)), list);
    }

    #[test]
    fn the_primary_falls_back_to_the_origin_and_then_the_first() {
        let raw = vec![
            monitor("B", 1920, 0, 1920, 1080),
            monitor("A", 0, 0, 1920, 1080),
        ];
        let lost = monitor("Gone", 5, 5, 10, 10);
        assert_eq!(arrange(raw.clone(), None)[0].rect.left, 0);
        assert_eq!(arrange(raw, Some(&lost))[0].rect.left, 0);
        let none_at_origin = vec![monitor("B", 100, 0, 10, 10), monitor("A", 200, 0, 10, 10)];
        assert_eq!(arrange(none_at_origin, None)[0].rect.left, 100);
        assert!(arrange(Vec::new(), None).is_empty());
    }

    #[test]
    fn at_most_eight_screens_and_identical_monitors_have_their_own_keys() {
        let raw: Vec<RawMonitor> = (0..10)
            .map(|i| monitor("Same", i * 1920, 0, 1920, 1080))
            .collect();
        let list = arrange(raw.clone(), None);
        assert_eq!(list.len(), MAX_SCREENS);
        let mut keys: Vec<&String> = list.iter().map(|s| &s.key).collect();
        keys.sort();
        keys.dedup();
        assert_eq!(keys.len(), MAX_SCREENS, "no two screens share a key");
        // The same screens give the same keys again.
        assert_eq!(arrange(raw, None), list);
    }

    #[test]
    fn the_signature_changes_with_a_key_or_a_rectangle_only() {
        let a = arrange(vec![monitor("A", 0, 0, 1920, 1080)], None);
        let same = arrange(vec![monitor("A", 0, 0, 1920, 1080)], None);
        let moved = arrange(vec![monitor("A", 10, 0, 1920, 1080)], None);
        let two = arrange(
            vec![
                monitor("A", 0, 0, 1920, 1080),
                monitor("B", 1920, 0, 1920, 1080),
            ],
            None,
        );
        assert_eq!(signature(&a), signature(&same));
        assert_ne!(signature(&a), signature(&moved));
        assert_ne!(signature(&a), signature(&two));
        assert_eq!(union(&two), Some(Rect::new(0, 0, 3840, 1080)));
        assert_eq!(union(&[]), None);
    }

    #[test]
    fn look_ids_and_choices_parse_exactly() {
        assert_eq!(Choice::parse("same"), Some(Choice::Same));
        assert_eq!(Choice::parse("nothing"), Some(Choice::Nothing));
        let look = Choice::parse("look:night-calm-2").unwrap();
        assert_eq!(look.name(), "look:night-calm-2");
        let longest = "a".repeat(40);
        assert!(LookId::parse(&longest).is_some());
        for bad in [
            "",
            "Same",
            "look:",
            "look:Upper",
            "look:a_b",
            "look:a b",
            "look:a/b",
            "look:é",
            "looks:x",
            "nothing ",
        ] {
            assert_eq!(Choice::parse(bad), None, "{bad:?}");
        }
        assert_eq!(Choice::parse(&format!("look:{}", "a".repeat(41))), None);
        assert_eq!(LookId::parse("a\n"), None);
    }

    #[test]
    fn choices_read_leniently_write_exactly_and_keep_at_most_eight() {
        let value: serde_json::Value = serde_json::from_str(&format!(
            "{{\"{}\":\"nothing\",\"{}\":\"look:graphite\",\"{}\":\"same\",\"nothex\":\"nothing\",\"{}\":\"bad\",\"{}\":3}}",
            key(1),
            key(2),
            key(3),
            key(4),
            key(5)
        ))
        .unwrap();
        let choices = Choices::from_json(Some(&value));
        assert_eq!(
            choices.to_json(),
            format!(
                "{{\"{}\":\"nothing\",\"{}\":\"look:graphite\"}}",
                key(1),
                key(2)
            )
        );
        assert_eq!(Choices::from_json(None), Choices::default());
        let not_object: serde_json::Value = serde_json::from_str("[1]").unwrap();
        assert_eq!(Choices::from_json(Some(&not_object)), Choices::default());
        assert_eq!(Choices::default().to_json(), "{}");
        // Nine valid entries: eight stay.
        let nine: serde_json::Value = serde_json::Value::Object(
            (0..9)
                .map(|n| (key(n + 1), serde_json::Value::String("nothing".into())))
                .collect(),
        );
        assert_eq!(Choices::from_json(Some(&nine)).0.len(), MAX_SCREENS);
    }

    #[test]
    fn setting_a_choice_replaces_removes_and_makes_room() {
        let known = arrange(
            vec![
                monitor("A", 0, 0, 10, 10),
                monitor("B", 10, 0, 10, 10),
                monitor("C", 20, 0, 10, 10),
            ],
            None,
        );
        let (b, c) = (known[1].key.clone(), known[2].key.clone());
        let mut choices = Choices::default();
        choices.set(&b, Choice::Nothing, &known);
        choices.set(&c, Choice::Look(LookId::parse("sunday").unwrap()), &known);
        assert_eq!(choices.get(&b), Choice::Nothing);
        assert_eq!(choices.get(&c).name(), "look:sunday");
        choices.set(&b, Choice::Same, &known);
        assert_eq!(choices.get(&b), Choice::Same);
        assert_eq!(choices.0.len(), 1, "the default is not stored");
        choices.set("not-a-key", Choice::Nothing, &known);
        assert_eq!(choices.0.len(), 1);
        // Full of old unknown screens: the oldest unknown one goes, a connected one stays.
        let mut full = Choices::default();
        full.set(&c, Choice::Nothing, &known);
        for n in 1..MAX_SCREENS {
            full.set(&key(u8::try_from(n).unwrap()), Choice::Nothing, &known);
        }
        assert_eq!(full.0.len(), MAX_SCREENS);
        full.set(&b, Choice::Nothing, &known);
        assert_eq!(full.0.len(), MAX_SCREENS);
        assert_eq!(full.get(&c), Choice::Nothing, "a connected screen is kept");
        assert_eq!(full.get(&b), Choice::Nothing);
        assert_eq!(full.get(&key(1)), Choice::Same, "the oldest unknown went");
    }

    #[test]
    fn the_plan_names_windows_drops_nothing_and_counts_what_is_drawn() {
        let screens = arrange(
            vec![
                monitor("P", 0, 0, 1920, 1080),
                monitor("B", 1920, 0, 1920, 1080),
                monitor("C", 3840, 0, 1920, 1080),
            ],
            None,
        );
        let mut choices = Choices::default();
        let all = plan(&screens, &choices, None);
        assert_eq!(
            all.iter().map(|p| p.label.as_str()).collect::<Vec<_>>(),
            ["main", "screen-1", "screen-2"]
        );
        assert_eq!(all[0].query, "?mode=background&screens=3");
        assert_eq!(all[1].query, "?mode=background&screen=1&screens=3");
        assert_eq!(all[2].rect, screens[2].rect);

        choices.set(&screens[1].key, Choice::Nothing, &screens);
        choices.set(
            &screens[2].key,
            Choice::Look(LookId::parse("focus").unwrap()),
            &screens,
        );
        let some = plan(&screens, &choices, None);
        assert_eq!(some.len(), 2);
        assert_eq!(some[0].query, "?mode=background&screens=2");
        assert_eq!(
            some[1].label, "screen-2",
            "the label keeps the screen's index"
        );
        assert_eq!(
            some[1].query,
            "?mode=background&screen=2&screens=2&look=focus"
        );
        // The main screen cannot be changed, even by a saved entry for its key.
        let mut sneaky = Choices::default();
        sneaky.0.push((screens[0].key.clone(), Choice::Nothing));
        assert_eq!(plan(&screens, &sneaky, None).len(), 3);
        assert_eq!(shows(0, &screens, &sneaky), Choice::Same);
        assert_eq!(shows(9, &screens, &sneaky), Choice::Same);
    }

    #[test]
    fn spanning_is_one_window_over_everything_and_ignores_the_choices() {
        let screens = arrange(
            vec![
                monitor("P", 0, 0, 1920, 1080),
                monitor("B", -1920, 0, 1920, 1080),
            ],
            None,
        );
        let mut choices = Choices::default();
        choices.set(&screens[1].key, Choice::Nothing, &screens);
        let span = plan(&screens, &choices, union(&screens));
        assert_eq!(span.len(), 1);
        assert_eq!(span[0].label, "main");
        assert_eq!(span[0].rect, Rect::new(-1920, 0, 1920, 1080));
        assert_eq!(span[0].query, "?mode=background&screens=2");
        assert!(plan(&[], &choices, None).is_empty());
    }
}
