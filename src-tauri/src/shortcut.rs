//! The global shortcut's pure rules: the one combination grammar (`ctrl-alt-i`), which the page's
//! route, `app.json` and `GET /api/app` all share, and what happens to the registration while the
//! page records a new one. No operating system call and no clock: the registrar is passed in and
//! so is the time. Parsing is by allow-list into a typed value, so nothing but a value built here
//! reaches the shortcut plugin. Combinations are never logged.

/// The recording ends by itself after this long, so a page that went away cannot leave the
/// shortcut off.
pub const RECORD_MS: u64 = 30_000;

/// The key names that are words. Each is also a name the shortcut plugin reads.
const NAMED: [&str; 22] = [
    "space",
    "up",
    "down",
    "left",
    "right",
    "home",
    "end",
    "pageup",
    "pagedown",
    "insert",
    "delete",
    "minus",
    "equal",
    "bracketleft",
    "bracketright",
    "semicolon",
    "quote",
    "backquote",
    "backslash",
    "comma",
    "period",
    "slash",
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Key {
    /// `a` to `z` or `0` to `9`.
    Char(u8),
    /// `f1` to `f24`.
    F(u8),
    Named(&'static str),
}

impl Key {
    fn parse(text: &str) -> Option<Self> {
        if let [c @ (b'a'..=b'z' | b'0'..=b'9')] = text.as_bytes() {
            return Some(Self::Char(*c));
        }
        if let Some(number) = text.strip_prefix('f') {
            let n: u8 = number.parse().ok()?;
            return (number == n.to_string() && (1..=24).contains(&n)).then_some(Self::F(n));
        }
        NAMED
            .iter()
            .find(|name| **name == text)
            .map(|name| Self::Named(name))
    }

    fn push(self, out: &mut String) {
        match self {
            Self::Char(c) => out.push(char::from(c)),
            Self::F(n) => out.push_str(&format!("f{n}")),
            Self::Named(name) => out.push_str(name),
        }
    }
}

/// A valid combination: a key with Ctrl, Alt or Cmd (Shift as an extra), or an F-key alone.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Combo {
    ctrl: bool,
    alt: bool,
    shift: bool,
    cmd: bool,
    key: Key,
}

impl Combo {
    /// Ctrl+Alt+I.
    pub const DEFAULT: Self = Self {
        ctrl: true,
        alt: true,
        shift: false,
        cmd: false,
        key: Key::Char(b'i'),
    };

    /// The modifiers in the order `ctrl alt shift cmd`, each at most once, then one key, joined
    /// by `-`. Anything else is nothing.
    pub fn parse(text: &str) -> Option<Self> {
        let mut parts = text.split('-').peekable();
        let [ctrl, alt, shift, cmd] =
            ["ctrl", "alt", "shift", "cmd"].map(|name| parts.next_if_eq(&name).is_some());
        let key = Key::parse(parts.next()?)?;
        let usable = ctrl || alt || cmd || matches!(key, Key::F(_));
        (usable && parts.next().is_none()).then_some(Self {
            ctrl,
            alt,
            shift,
            cmd,
            key,
        })
    }

    pub fn name(self) -> String {
        let mut out = String::new();
        for (held, name) in [
            (self.ctrl, "ctrl-"),
            (self.alt, "alt-"),
            (self.shift, "shift-"),
            (self.cmd, "cmd-"),
        ] {
            if held {
                out.push_str(name);
            }
        }
        self.key.push(&mut out);
        out
    }

    /// The text the shortcut plugin reads. No key name holds a `-`, so only the joins change.
    pub fn accelerator(self) -> String {
        self.name().replace('-', "+")
    }

    /// Cmd exists on macOS only; on Windows it would be the Windows key, which is refused.
    pub fn allowed_here(self) -> bool {
        !self.cmd || cfg!(target_os = "macos")
    }
}

/// The saved choice (`app.json`'s `shortcut`): a combination, or off.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Saved(pub Option<Combo>);

impl Default for Saved {
    fn default() -> Self {
        Self(Some(Combo::DEFAULT))
    }
}

impl Saved {
    /// `"off"` or a combination this system can register; anything else is the default.
    pub fn read(text: Option<&str>) -> Self {
        match text {
            Some("off") => Self(None),
            Some(text) => Combo::parse(text)
                .filter(|c| c.allowed_here())
                .map_or_else(Self::default, |c| Self(Some(c))),
            None => Self::default(),
        }
    }

    pub fn name(self) -> String {
        self.0.map_or_else(|| "off".to_string(), Combo::name)
    }
}

/// One shortcut request from the page.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Request {
    Set(Combo),
    Off,
    Default,
    /// The page wants to see the keys: the shortcut is let go for a while.
    RecordOn,
    RecordOff,
}

/// The operating system and the file, as the keeper needs them.
pub trait System {
    /// False when the system refuses the combination (taken, or not available here).
    fn register(&mut self, combo: Combo) -> bool;
    fn unregister(&mut self, combo: Combo);
    /// Writes the choice. False when it could not.
    fn save(&mut self, saved: Saved) -> bool;
}

/// The one shortcut. At any time at most the saved combination is registered.
pub struct Keeper {
    saved: Saved,
    registered: bool,
    /// The system would not take the saved combination the last time it was asked.
    refused: bool,
    /// When the recording ends by itself; `None` when not recording.
    until: Option<u64>,
}

impl Keeper {
    pub fn new(saved: Saved) -> Self {
        Self {
            saved,
            registered: false,
            refused: false,
            until: None,
        }
    }

    /// Whether the saved shortcut works (still true while it is let go for a recording).
    pub fn active(&self) -> bool {
        self.saved.0.is_some() && !self.refused
    }

    /// Whether a press counts: not while recording, and not one that was queued before the
    /// shortcut was let go.
    pub fn pressed(&self) -> bool {
        self.registered
    }

    pub fn deadline(&self) -> Option<u64> {
        self.until
    }

    /// Ends a recording and registers the saved combination when it is not.
    pub fn restore(&mut self, system: &mut impl System) {
        self.until = None;
        if let (false, Some(combo)) = (self.registered, self.saved.0) {
            self.registered = system.register(combo);
            self.refused = !self.registered;
        }
    }

    /// Ends the recording when its time is up.
    pub fn tick(&mut self, system: &mut impl System, now: u64) {
        if self.until.is_some_and(|at| now >= at) {
            self.restore(system);
        }
    }

    /// One request. False when the system refused the combination or it could not be saved; the
    /// old one then works as before.
    pub fn apply(&mut self, system: &mut impl System, request: Request, now: u64) -> bool {
        match request {
            Request::Set(combo) => self.set(system, Saved(Some(combo))),
            Request::Off => self.set(system, Saved(None)),
            Request::Default => self.set(system, Saved::default()),
            Request::RecordOn => {
                if let (true, Some(combo)) = (self.registered, self.saved.0) {
                    system.unregister(combo);
                    self.registered = false;
                }
                self.until = Some(now.saturating_add(RECORD_MS));
                true
            }
            Request::RecordOff => {
                self.restore(system);
                true
            }
        }
    }

    /// Registers the new combination first, saves it, and only then drops the old one.
    fn set(&mut self, system: &mut impl System, next: Saved) -> bool {
        let held = self.registered && self.saved == next;
        let new = next.0.filter(|_| !held);
        if let Some(combo) = new {
            if !combo.allowed_here() || !system.register(combo) {
                self.restore(system);
                return false;
            }
        }
        if !system.save(next) {
            if let Some(combo) = new {
                system.unregister(combo);
            }
            self.restore(system);
            return false;
        }
        if let (true, false, Some(old)) = (self.registered, held, self.saved.0) {
            system.unregister(old);
        }
        self.saved = next;
        self.registered = next.0.is_some();
        self.refused = false;
        self.until = None;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn combo(text: &str) -> Combo {
        Combo::parse(text).unwrap()
    }

    #[test]
    fn every_key_of_the_grammar_parses_and_renders_back() {
        let mut keys: Vec<String> = ('a'..='z').chain('0'..='9').map(String::from).collect();
        keys.extend((1..=24).map(|n| format!("f{n}")));
        keys.extend(NAMED.map(String::from));
        assert_eq!(keys.len(), 26 + 10 + 24 + 22);
        for key in keys {
            let text = format!("ctrl-alt-shift-cmd-{key}");
            assert_eq!(combo(&text).name(), text);
            assert_eq!(combo(&text).accelerator(), text.replace('-', "+"));
        }
        for text in [
            "ctrl-alt-i",
            "ctrl-shift-f9",
            "f8",
            "shift-f24",
            "cmd-space",
        ] {
            assert_eq!(combo(text).name(), text);
        }
        assert_eq!(Combo::DEFAULT, combo("ctrl-alt-i"));
    }

    #[test]
    fn anything_outside_the_grammar_is_nothing() {
        for bad in [
            "",
            "i",
            "shift-i",
            "space",
            "ctrl",
            "ctrl-",
            "alt-ctrl-i",
            "ctrl-ctrl-i",
            "cmd-shift-i",
            "ctrl-i-x",
            "ctrl-I",
            "Ctrl-i",
            "ctrl+i",
            "super-i",
            "win-i",
            "ctrl-f0",
            "ctrl-f25",
            "ctrl-f01",
            "ctrl-escape",
            "ctrl-enter",
            "ctrl-tab",
            "ctrl--",
            "ctrl-é",
            "ctrl-alt-i ",
        ] {
            assert_eq!(Combo::parse(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn the_saved_value_reads_off_a_combination_or_the_default() {
        assert_eq!(Saved::read(Some("off")), Saved(None));
        assert_eq!(Saved::read(Some("f8")), Saved(Some(combo("f8"))));
        for bad in [None, Some(""), Some("Off"), Some("i")] {
            assert_eq!(Saved::read(bad), Saved::default(), "{bad:?}");
        }
        assert_eq!(Saved(None).name(), "off");
        assert_eq!(Saved::default().name(), "ctrl-alt-i");
        // Cmd is kept on macOS only.
        let cmd = Saved::read(Some("cmd-i"));
        assert_eq!(cmd.name() == "cmd-i", cfg!(target_os = "macos"));
    }

    #[derive(Default)]
    struct Fake {
        held: Vec<String>,
        taken: Vec<String>,
        saved: Vec<String>,
        calls: Vec<String>,
        read_only: bool,
    }

    impl System for Fake {
        fn register(&mut self, combo: Combo) -> bool {
            let name = combo.name();
            self.calls.push(format!("+{name}"));
            assert!(!self.held.contains(&name), "never registered twice");
            if self.taken.contains(&name) {
                return false;
            }
            self.held.push(name);
            true
        }
        fn unregister(&mut self, combo: Combo) {
            self.calls.push(format!("-{}", combo.name()));
            self.held.retain(|n| *n != combo.name());
        }
        fn save(&mut self, saved: Saved) -> bool {
            if !self.read_only {
                self.saved.push(saved.name());
            }
            !self.read_only
        }
    }

    fn started() -> (Keeper, Fake) {
        let (mut keeper, mut fake) = (Keeper::new(Saved::default()), Fake::default());
        keeper.restore(&mut fake);
        assert!(keeper.active() && keeper.pressed());
        fake.calls.clear();
        (keeper, fake)
    }

    #[test]
    fn a_new_combination_is_registered_before_the_old_one_goes() {
        let (mut keeper, mut fake) = started();
        assert!(keeper.apply(&mut fake, Request::Set(combo("f8")), 0));
        assert_eq!(fake.calls, ["+f8", "-ctrl-alt-i"]);
        assert_eq!(fake.held, ["f8"]);
        assert_eq!(fake.saved, ["f8"]);
        // The same one again is only saved.
        fake.calls.clear();
        assert!(keeper.apply(&mut fake, Request::Set(combo("f8")), 0));
        assert!(fake.calls.is_empty());
        assert!(keeper.apply(&mut fake, Request::Off, 0));
        assert!(fake.held.is_empty() && !keeper.active() && !keeper.pressed());
        assert!(keeper.apply(&mut fake, Request::Default, 0));
        assert_eq!(fake.held, ["ctrl-alt-i"]);
        assert_eq!(fake.saved, ["f8", "f8", "off", "ctrl-alt-i"]);
    }

    #[test]
    fn a_refused_or_unsaved_combination_leaves_the_old_one_working() {
        let (mut keeper, mut fake) = started();
        fake.taken.push("f8".into());
        assert!(!keeper.apply(&mut fake, Request::Set(combo("f8")), 0));
        assert_eq!(fake.held, ["ctrl-alt-i"]);
        assert!(keeper.active() && fake.saved.is_empty());
        fake.read_only = true;
        assert!(!keeper.apply(&mut fake, Request::Set(combo("f9")), 0));
        assert!(!keeper.apply(&mut fake, Request::Off, 0));
        assert_eq!(fake.held, ["ctrl-alt-i"]);
        assert!(keeper.pressed());
    }

    #[test]
    fn recording_lets_the_shortcut_go_until_off_set_or_thirty_seconds() {
        let (mut keeper, mut fake) = started();
        assert!(keeper.apply(&mut fake, Request::RecordOn, 1_000));
        assert!(fake.held.is_empty() && !keeper.pressed() && keeper.active());
        assert!(keeper.apply(&mut fake, Request::RecordOff, 2_000));
        assert_eq!(fake.held, ["ctrl-alt-i"]);
        assert_eq!(keeper.deadline(), None);

        // The time runs from the last record/on; an earlier one never ends a later recording.
        keeper.apply(&mut fake, Request::RecordOn, 10_000);
        keeper.apply(&mut fake, Request::RecordOn, 20_000);
        assert_eq!(keeper.deadline(), Some(50_000));
        keeper.tick(&mut fake, 49_999);
        assert!(fake.held.is_empty());
        keeper.tick(&mut fake, 50_000);
        assert_eq!(fake.held, ["ctrl-alt-i"]);

        // A set while recording ends it, and a later tick does nothing.
        keeper.apply(&mut fake, Request::RecordOn, 60_000);
        assert!(keeper.apply(&mut fake, Request::Set(combo("f8")), 61_000));
        fake.calls.clear();
        keeper.tick(&mut fake, 200_000);
        assert!(fake.calls.is_empty());
        assert_eq!(fake.held, ["f8"]);

        // A refused set while recording brings the old one back.
        fake.taken.push("f9".into());
        keeper.apply(&mut fake, Request::RecordOn, 0);
        assert!(!keeper.apply(&mut fake, Request::Set(combo("f9")), 0));
        assert_eq!(fake.held, ["f8"]);
        assert_eq!(keeper.deadline(), None);
    }

    #[test]
    fn a_shortcut_refused_at_start_is_reported_and_tried_again() {
        let mut fake = Fake {
            taken: vec!["ctrl-alt-i".into()],
            ..Fake::default()
        };
        let mut keeper = Keeper::new(Saved::default());
        keeper.restore(&mut fake);
        assert!(!keeper.active() && !keeper.pressed());
        fake.taken.clear();
        assert!(keeper.apply(&mut fake, Request::Set(Combo::DEFAULT), 0));
        assert!(keeper.active() && keeper.pressed());
        let mut off = Keeper::new(Saved(None));
        off.restore(&mut fake);
        assert!(!off.active() && !off.pressed());
    }
}
