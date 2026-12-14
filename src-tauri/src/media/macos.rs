//! macOS media control for Spotify and Music, through `/usr/bin/osascript` and `/usr/bin/pgrep`
//! with fixed arguments and no shell. The same semantics as
//! `services/system-helper/src/media/macos.ts`.
//!
//! There is no long-lived process. A read is one short round of at most two `pgrep` runs and one
//! `osascript` run per player that is open, shared by every caller that asks at the same time and
//! cached for 2 s. `pgrep` runs first so that no app is ever launched and no "where is" prompt
//! appears. Every script is a compile-time constant picked by (player, action): no request data
//! ever reaches a command line.
//!
//! This file compiles on every system so that the parser, the player choice and the cache are
//! tested everywhere; only the runner that starts the real programs is macOS-only.
#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

use super::{clean_seconds, BoxFut, MediaBackend, MediaState};
use crate::guard::MediaAction;
use crate::util::Clock;
use std::sync::{Arc, Mutex, MutexGuard};

const CACHE_MS: u64 = 2000;
const OSASCRIPT: &str = "/usr/bin/osascript";
const PGREP: &str = "/usr/bin/pgrep";
/// Unit separator (character id 31) between the fields the state script prints.
const SEP: char = '\u{1f}';

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Player {
    Spotify,
    Music,
}

/// The order decides which player wins when both play, and which one is asked first.
const PLAYERS: [Player; 2] = [Player::Spotify, Player::Music];

impl Player {
    /// The app name: the process name `pgrep -x` matches and the name shown on the page.
    fn app_name(self) -> &'static str {
        match self {
            Player::Spotify => "Spotify",
            Player::Music => "Music",
        }
    }

    /// Player state, then title, artist, position (seconds) and duration, joined by unit
    /// separators. Spotify counts the duration in milliseconds, Music in seconds.
    fn state_script(self) -> &'static str {
        match self {
            Player::Spotify => concat!(
                "tell application \"Spotify\"\n",
                "set sep to (character id 31)\n",
                "set s to (player state as text)\n",
                "if s is \"stopped\" then return s\n",
                "set t to current track\n",
                "return s & sep & (name of t) & sep & (artist of t) & sep & (player position as text) & sep & ((duration of t) / 1000) as text\n",
                "end tell"
            ),
            Player::Music => concat!(
                "tell application \"Music\"\n",
                "set sep to (character id 31)\n",
                "set s to (player state as text)\n",
                "if s is \"stopped\" then return s\n",
                "set t to current track\n",
                "return s & sep & (name of t) & sep & (artist of t) & sep & (player position as text) & sep & (duration of t) as text\n",
                "end tell"
            ),
        }
    }
}

/// The one script for each (player, action). A table of constants: nothing is built from input.
fn command_script(player: Player, action: MediaAction) -> &'static str {
    use MediaAction::{Next, Pause, Play, Previous, Restart, Toggle};
    match (player, action) {
        (Player::Spotify, Toggle) => "tell application \"Spotify\" to playpause",
        (Player::Spotify, Play) => "tell application \"Spotify\" to play",
        (Player::Spotify, Pause) => "tell application \"Spotify\" to pause",
        (Player::Spotify, Next) => "tell application \"Spotify\" to next track",
        (Player::Spotify, Previous) => "tell application \"Spotify\" to previous track",
        (Player::Spotify, Restart) => "tell application \"Spotify\" to set player position to 0",
        (Player::Music, Toggle) => "tell application \"Music\" to playpause",
        (Player::Music, Play) => "tell application \"Music\" to play",
        (Player::Music, Pause) => "tell application \"Music\" to pause",
        (Player::Music, Next) => "tell application \"Music\" to next track",
        (Player::Music, Previous) => "tell application \"Music\" to previous track",
        (Player::Music, Restart) => "tell application \"Music\" to set player position to 0",
    }
}

/// AppleScript may print a decimal comma.
fn seconds(text: Option<&str>) -> Option<f64> {
    let n = text?.trim().replace(',', ".").parse::<f64>().ok()?;
    clean_seconds(Some(n))
}

/// The state script's output for one player. Only "playing" and "paused" count: anything else
/// (stopped, an error, odd text) is not a track. The text is cleaned later by `normalised`.
fn parse_state(player: Player, out: &str) -> Option<MediaState> {
    let mut fields = out.strip_suffix('\n').unwrap_or(out).split(SEP);
    let status = fields.next()?;
    if status != "playing" && status != "paused" {
        return None;
    }
    let title = fields.next();
    let artist = fields.next();
    let position = seconds(fields.next());
    let duration = seconds(fields.next()).filter(|d| *d > 0.0);
    Some(MediaState {
        available: true,
        active: true,
        playing: status == "playing",
        title: title.map(str::to_owned),
        artist: artist.map(str::to_owned),
        app: Some(player.app_name().to_owned()),
        position,
        duration,
        can_seek: true,
    })
}

/// What one round found: the state to show and the player a command goes to.
#[derive(Clone, Debug, PartialEq)]
struct Read {
    state: MediaState,
    player: Option<Player>,
}

impl Read {
    fn idle() -> Self {
        Read {
            state: MediaState::idle(),
            player: None,
        }
    }
}

/// The first player that plays wins, else the first that is paused, else idle.
fn choose(found: impl IntoIterator<Item = (Player, MediaState)>) -> Read {
    let mut paused: Option<Read> = None;
    for (player, state) in found {
        if state.playing {
            return Read {
                state,
                player: Some(player),
            };
        }
        paused.get_or_insert(Read {
            state,
            player: Some(player),
        });
    }
    paused.unwrap_or_else(Read::idle)
}

/// Starts the fixed programs. Blocking. A fake takes its place in tests.
pub trait Runner: Send + Sync + 'static {
    /// `Some(output)` when the program ran and exited with zero.
    fn run(&self, file: &'static str, args: &[&str]) -> Option<String>;
}

/// The real programs, started without a shell.
#[cfg(target_os = "macos")]
pub struct SystemRunner;

#[cfg(target_os = "macos")]
impl Runner for SystemRunner {
    fn run(&self, file: &'static str, args: &[&str]) -> Option<String> {
        crate::macos_exec::run(file, args)
    }
}

/// One round: which players are open (`pgrep` exits non-zero when none matches), then the state
/// of each open one, until a player that plays is found. At most 2 + 2 runs.
fn take(runner: &dyn Runner) -> Read {
    let mut found = Vec::with_capacity(PLAYERS.len());
    for player in PLAYERS {
        if runner.run(PGREP, &["-x", player.app_name()]).is_none() {
            continue;
        }
        let Some(state) = runner
            .run(OSASCRIPT, &["-e", player.state_script()])
            .and_then(|out| parse_state(player, &out))
        else {
            continue;
        };
        let plays = state.playing;
        found.push((player, state));
        if plays {
            break;
        }
    }
    choose(found)
}

struct Cache {
    read: Read,
    /// When `read` was taken; `None` when there is nothing fresh.
    at: Option<u64>,
    /// Bumped by every command, so a round that started before it cannot store a stale state.
    generation: u64,
}

struct Shared<R: Runner> {
    runner: R,
    clock: Clock,
    cache: Mutex<Cache>,
    /// Held for the whole of one round, so concurrent reads share it.
    round: Arc<tokio::sync::Mutex<()>>,
}

/// macOS media: no long-lived process, a short bounded round at most once every 2 s.
pub struct MacMedia<R: Runner>(Arc<Shared<R>>);

#[cfg(target_os = "macos")]
impl MacMedia<SystemRunner> {
    pub fn new(clock: Clock) -> Self {
        Self::with_runner(SystemRunner, clock)
    }
}

impl<R: Runner> MacMedia<R> {
    fn with_runner(runner: R, clock: Clock) -> Self {
        MacMedia(Arc::new(Shared {
            runner,
            clock,
            cache: Mutex::new(Cache {
                read: Read {
                    state: MediaState::UNAVAILABLE,
                    player: None,
                },
                at: None,
                generation: 0,
            }),
            round: Arc::new(tokio::sync::Mutex::new(())),
        }))
    }

    /// The cached read, or one new round shared with every caller that waits for it.
    async fn current(&self) -> Read {
        let shared = &self.0;
        if let Some(read) = shared.fresh() {
            return read;
        }
        let guard = Arc::clone(&shared.round).lock_owned().await;
        // Another caller may have finished a round while this one waited.
        if let Some(read) = shared.fresh() {
            return read;
        }
        let generation = shared.lock().generation;
        let task = Arc::clone(shared);
        // The guard moves into the blocking task: the round stays single even if this future is
        // dropped, and the process runs never occupy an async worker.
        let joined = tokio::task::spawn_blocking(move || {
            let read = take(&task.runner);
            let mut cache = task.lock();
            if cache.generation == generation {
                cache.read = read.clone();
                cache.at = Some((task.clock)());
            }
            drop(cache);
            drop(guard);
            read
        })
        .await;
        joined.unwrap_or(Read {
            state: MediaState::UNAVAILABLE,
            player: None,
        })
    }
}

impl<R: Runner> Shared<R> {
    fn lock(&self) -> MutexGuard<'_, Cache> {
        self.cache
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn fresh(&self) -> Option<Read> {
        let cache = self.lock();
        let at = cache.at?;
        ((self.clock)().saturating_sub(at) < CACHE_MS).then(|| cache.read.clone())
    }
}

impl<R: Runner> MediaBackend for MacMedia<R> {
    fn read(&self) -> BoxFut<'_, MediaState> {
        Box::pin(async move { self.current().await.state })
    }

    fn command(&self, action: MediaAction) -> BoxFut<'_, bool> {
        Box::pin(async move {
            let Some(player) = self.current().await.player else {
                return false;
            };
            let shared = Arc::clone(&self.0);
            let ok = tokio::task::spawn_blocking(move || {
                shared
                    .runner
                    .run(OSASCRIPT, &["-e", command_script(player, action)])
                    .is_some()
            })
            .await
            .unwrap_or(false);
            // The next state request must see the change, and a round that started earlier must
            // not store what it saw before it.
            let mut cache = self.0.lock();
            cache.generation += 1;
            cache.at = None;
            ok
        })
    }

    /// There is no long-lived process and no timer, so there is nothing to stop.
    fn dispose(&self) {}
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicU64, Ordering};

    fn sep(parts: &[&str]) -> String {
        parts.join("\u{1f}")
    }

    #[test]
    fn a_playing_spotify_line_is_parsed_with_duration_in_seconds() {
        let out = sep(&["playing", "Song", "Artist", "12,5", "215,5"]) + "\n";
        let s = parse_state(Player::Spotify, &out).unwrap();
        assert!(s.available && s.active && s.playing && s.can_seek);
        assert_eq!(s.title.as_deref(), Some("Song"));
        assert_eq!(s.artist.as_deref(), Some("Artist"));
        assert_eq!(s.app.as_deref(), Some("Spotify"));
        assert_eq!(s.position, Some(12.5));
        assert_eq!(s.duration, Some(215.5));
    }

    #[test]
    fn a_paused_line_is_not_playing() {
        let out = sep(&["paused", "T", "A", "1", "2"]);
        let s = parse_state(Player::Music, &out).unwrap();
        assert!(!s.playing && s.active);
        assert_eq!(s.app.as_deref(), Some("Music"));
    }

    #[test]
    fn stopped_and_odd_states_are_not_a_track() {
        for out in [
            "stopped\n",
            "stopped",
            "",
            "\n",
            "error",
            "Playing\u{1f}x",
            "playing2",
        ] {
            assert_eq!(parse_state(Player::Music, out), None, "{out:?}");
        }
    }

    #[test]
    fn bad_numbers_and_a_zero_duration_become_none() {
        let s = parse_state(Player::Music, &sep(&["playing", "T", "A", "x", "0"])).unwrap();
        assert_eq!((s.position, s.duration), (None, None));
        let s = parse_state(Player::Music, &sep(&["playing", "T", "A", "-3", "inf"])).unwrap();
        assert_eq!((s.position, s.duration), (None, None));
        let s = parse_state(Player::Music, "playing").unwrap();
        assert_eq!((s.title, s.position, s.duration), (None, None, None));
    }

    #[test]
    fn the_first_player_that_plays_wins_else_the_first_paused() {
        let st = |playing: bool, app: &str| MediaState {
            playing,
            app: Some(app.into()),
            ..MediaState::idle()
        };
        let both_paused = choose([
            (Player::Spotify, st(false, "Spotify")),
            (Player::Music, st(false, "Music")),
        ]);
        assert_eq!(both_paused.player, Some(Player::Spotify));
        let second_plays = choose([
            (Player::Spotify, st(false, "Spotify")),
            (Player::Music, st(true, "Music")),
        ]);
        assert_eq!(second_plays.player, Some(Player::Music));
        assert!(second_plays.state.playing);
        assert_eq!(choose([]), Read::idle());
    }

    #[test]
    fn every_action_has_a_fixed_script_for_both_players() {
        let verbs = [
            (MediaAction::Toggle, "playpause"),
            (MediaAction::Play, "play"),
            (MediaAction::Pause, "pause"),
            (MediaAction::Next, "next track"),
            (MediaAction::Previous, "previous track"),
            (MediaAction::Restart, "set player position to 0"),
        ];
        for player in PLAYERS {
            for (action, verb) in verbs {
                assert_eq!(
                    command_script(player, action),
                    format!("tell application \"{}\" to {verb}", player.app_name())
                );
            }
        }
    }

    #[test]
    fn the_state_scripts_name_their_own_app_and_unit() {
        let spotify = Player::Spotify.state_script();
        assert!(spotify.starts_with("tell application \"Spotify\"\n"));
        assert!(spotify.contains("(duration of t) / 1000"));
        let music = Player::Music.state_script();
        assert!(music.starts_with("tell application \"Music\"\n"));
        assert!(!music.contains("/ 1000"));
        assert!(music.ends_with("end tell"));
    }

    /// Answers `pgrep` and `osascript` from a table and counts every run.
    #[derive(Default)]
    struct Fake {
        open: Vec<&'static str>,
        states: HashMap<&'static str, String>,
        runs: Mutex<Vec<(String, Vec<String>)>>,
        command_ok: bool,
    }

    impl Runner for Fake {
        fn run(&self, file: &'static str, args: &[&str]) -> Option<String> {
            self.runs.lock().unwrap().push((
                file.to_owned(),
                args.iter().map(|a| (*a).to_owned()).collect(),
            ));
            if file == PGREP {
                return self.open.contains(&args[1]).then(String::new);
            }
            assert_eq!(file, OSASCRIPT);
            assert_eq!(args[0], "-e");
            for (app, state) in &self.states {
                if args[1].starts_with(&format!("tell application \"{app}\"\nset sep")) {
                    return Some(state.clone());
                }
            }
            // A command script.
            self.command_ok.then(String::new)
        }
    }

    struct Rig {
        media: MacMedia<Arc<Fake>>,
        fake: Arc<Fake>,
        now: Arc<AtomicU64>,
    }

    impl Runner for Arc<Fake> {
        fn run(&self, file: &'static str, args: &[&str]) -> Option<String> {
            Fake::run(self, file, args)
        }
    }

    fn rig(fake: Fake) -> Rig {
        let fake = Arc::new(fake);
        let now = Arc::new(AtomicU64::new(1_000_000));
        let clock: Clock = {
            let now = Arc::clone(&now);
            Arc::new(move || now.load(Ordering::SeqCst))
        };
        Rig {
            media: MacMedia::with_runner(Arc::clone(&fake), clock),
            fake,
            now,
        }
    }

    fn count(fake: &Fake) -> usize {
        fake.runs.lock().unwrap().len()
    }

    #[tokio::test]
    async fn no_player_open_is_idle_and_never_runs_osascript() {
        let r = rig(Fake::default());
        let s = r.media.read().await;
        assert_eq!(s, MediaState::idle());
        let runs = r.fake.runs.lock().unwrap();
        assert_eq!(runs.len(), 2);
        assert!(runs.iter().all(|(f, _)| f == PGREP));
    }

    #[tokio::test]
    async fn a_playing_second_player_is_read_after_a_paused_first() {
        let mut fake = Fake {
            open: vec!["Spotify", "Music"],
            ..Fake::default()
        };
        fake.states
            .insert("Spotify", sep(&["paused", "S", "A", "1", "100000"]));
        fake.states
            .insert("Music", sep(&["playing", "M", "B", "2", "200"]));
        let r = rig(fake);
        let s = r.media.read().await;
        assert!(s.playing);
        assert_eq!(s.title.as_deref(), Some("M"));
        assert_eq!(s.app.as_deref(), Some("Music"));
        // pgrep x2 and osascript x2.
        assert_eq!(count(&r.fake), 4);
    }

    #[tokio::test]
    async fn reads_within_two_seconds_use_the_cache_and_later_ones_do_not() {
        let mut fake = Fake {
            open: vec!["Spotify"],
            ..Fake::default()
        };
        fake.states
            .insert("Spotify", sep(&["playing", "S", "A", "1", "100000"]));
        let r = rig(fake);
        r.media.read().await;
        let after_first = count(&r.fake);
        assert_eq!(after_first, 2);
        r.now.fetch_add(1999, Ordering::SeqCst);
        r.media.read().await;
        assert_eq!(count(&r.fake), after_first);
        r.now.fetch_add(1, Ordering::SeqCst);
        r.media.read().await;
        assert_eq!(count(&r.fake), after_first * 2);
    }

    #[tokio::test]
    async fn concurrent_reads_share_one_round() {
        let mut fake = Fake {
            open: vec!["Music"],
            ..Fake::default()
        };
        fake.states
            .insert("Music", sep(&["playing", "M", "B", "2", "200"]));
        let r = rig(fake);
        let (a, b, c) = tokio::join!(r.media.read(), r.media.read(), r.media.read());
        assert_eq!(a, b);
        assert_eq!(b, c);
        // pgrep Spotify (no), pgrep Music (yes), osascript Music: once, not three times.
        assert_eq!(count(&r.fake), 3);
    }

    #[tokio::test]
    async fn a_command_goes_to_the_chosen_player_and_resets_the_cache() {
        let mut fake = Fake {
            open: vec!["Music"],
            command_ok: true,
            ..Fake::default()
        };
        fake.states
            .insert("Music", sep(&["playing", "M", "B", "2", "200"]));
        let r = rig(fake);
        assert!(r.media.command(MediaAction::Next).await);
        {
            let runs = r.fake.runs.lock().unwrap();
            let last = runs.last().unwrap();
            assert_eq!(last.0, OSASCRIPT);
            assert_eq!(last.1, ["-e", "tell application \"Music\" to next track"]);
        }
        let before = count(&r.fake);
        r.media.read().await;
        assert!(count(&r.fake) > before, "the cache was not reset");
    }

    #[tokio::test]
    async fn a_command_with_no_player_open_is_refused_without_running_it() {
        let r = rig(Fake {
            command_ok: true,
            ..Fake::default()
        });
        assert!(!r.media.command(MediaAction::Play).await);
        assert_eq!(count(&r.fake), 2);
    }

    #[tokio::test]
    async fn a_failed_command_reports_false() {
        let mut fake = Fake {
            open: vec!["Spotify"],
            ..Fake::default()
        };
        fake.states
            .insert("Spotify", sep(&["paused", "S", "A", "1", "100000"]));
        let r = rig(fake);
        assert!(!r.media.command(MediaAction::Toggle).await);
    }

    #[test]
    fn dispose_is_safe_to_call_twice() {
        let r = rig(Fake::default());
        r.media.dispose();
        r.media.dispose();
    }
}
