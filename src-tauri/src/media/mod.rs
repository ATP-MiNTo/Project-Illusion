//! Media player state and the six fixed commands. Ports of `media/types.ts`.

mod macos;
#[cfg(windows)]
pub mod windows;

use crate::guard::MediaAction;
use crate::text::clean_text_default;
use crate::util::{json_opt_str, Clock};
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

const MAX_SECONDS: f64 = 10_000_000.0;

pub type BoxFut<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// Exactly what `GET /api/media` returns. Nothing else ever leaves the helper.
#[derive(Clone, Debug, PartialEq)]
pub struct MediaState {
    pub available: bool,
    pub active: bool,
    pub playing: bool,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub app: Option<String>,
    pub position: Option<f64>,
    pub duration: Option<f64>,
    pub can_seek: bool,
}

impl MediaState {
    pub const UNAVAILABLE: MediaState = MediaState {
        available: false,
        active: false,
        playing: false,
        title: None,
        artist: None,
        app: None,
        position: None,
        duration: None,
        can_seek: false,
    };

    /// Supported system, but no player is open.
    pub fn idle() -> MediaState {
        MediaState {
            available: true,
            ..Self::UNAVAILABLE
        }
    }

    /// Anything unexpected becomes a safe default.
    pub fn normalised(&self) -> MediaState {
        if !self.available {
            return Self::UNAVAILABLE;
        }
        if !self.active {
            return Self::idle();
        }
        let duration = clean_seconds(self.duration).filter(|d| *d > 0.0);
        let mut position = clean_seconds(self.position);
        if let (Some(p), Some(d)) = (position, duration) {
            if p > d {
                position = Some(d);
            }
        }
        MediaState {
            available: true,
            active: true,
            playing: self.playing,
            title: self.title.as_deref().and_then(clean_text_default),
            artist: self.artist.as_deref().and_then(clean_text_default),
            app: self.app.as_deref().and_then(clean_text_default),
            position,
            duration,
            can_seek: self.can_seek,
        }
    }

    /// The response body: the nine fields, rebuilt from validated values.
    pub fn to_body(&self) -> String {
        let s = self.normalised();
        let num = |v: Option<f64>| v.map_or_else(|| "null".to_string(), |n| n.to_string());
        format!(
            "{{\"available\":{},\"active\":{},\"playing\":{},\"title\":{},\"artist\":{},\"app\":{},\"position\":{},\"duration\":{},\"canSeek\":{}}}",
            s.available,
            s.active,
            s.playing,
            json_opt_str(s.title.as_deref()),
            json_opt_str(s.artist.as_deref()),
            json_opt_str(s.app.as_deref()),
            num(s.position),
            num(s.duration),
            s.can_seek,
        )
    }
}

pub fn clean_seconds(value: Option<f64>) -> Option<f64> {
    value.filter(|v| v.is_finite() && *v >= 0.0 && *v <= MAX_SECONDS)
}

/// A readable app name from a Windows app id. Takes the part after `!` (unless it is "App"),
/// otherwise the part before it, then drops the package publisher suffix, a Chromium app hash and
/// `.exe`. "music.youtube.com-5929F88E_vezhnr0wkvrcy!App" becomes "music.youtube.com".
#[cfg_attr(not(windows), allow(dead_code))]
pub fn friendly_app_name(value: Option<&str>) -> Option<String> {
    let mut name = value?.trim().to_owned();
    if let Some(bang) = name.find('!') {
        let after = &name[bang + 1..];
        name = if !after.is_empty() && !after.eq_ignore_ascii_case("app") {
            after.to_owned()
        } else {
            name[..bang].to_owned()
        };
    }
    // `_[a-z0-9]{13}$`, then `-[0-9a-f]{8}$`, as the TypeScript does, in that order.
    let strip = |name: &mut String, sep: u8, len: usize, ok: fn(u8) -> bool| {
        let b = name.as_bytes();
        if b.len() > len && b[b.len() - len - 1] == sep && b[b.len() - len..].iter().all(|c| ok(*c))
        {
            name.truncate(b.len() - len - 1);
        }
    };
    strip(&mut name, b'_', 13, |c| c.is_ascii_alphanumeric());
    strip(&mut name, b'-', 8, |c| c.is_ascii_hexdigit());
    if name.len() >= 4
        && name.is_char_boundary(name.len() - 4)
        && name[name.len() - 4..].eq_ignore_ascii_case(".exe")
    {
        name.truncate(name.len() - 4);
    }
    clean_text_default(&name)
}

/// A backend reads the player state and runs the allow-listed commands.
pub trait MediaBackend: Send + Sync {
    fn read(&self) -> BoxFut<'_, MediaState>;
    fn command(&self, action: MediaAction) -> BoxFut<'_, bool>;
    fn dispose(&self);
}

/// This system has no media control.
#[cfg_attr(any(windows, target_os = "macos"), allow(dead_code))]
pub struct NoMedia;

impl MediaBackend for NoMedia {
    fn read(&self) -> BoxFut<'_, MediaState> {
        Box::pin(async { MediaState::UNAVAILABLE })
    }
    fn command(&self, _: MediaAction) -> BoxFut<'_, bool> {
        Box::pin(async { false })
    }
    fn dispose(&self) {}
}

/// The backend for this system.
pub fn platform_backend(clock: Clock) -> Arc<dyn MediaBackend> {
    #[cfg(windows)]
    {
        Arc::new(windows::WindowsMedia::new(clock))
    }
    #[cfg(target_os = "macos")]
    {
        Arc::new(macos::MacMedia::new(clock))
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = clock;
        Arc::new(NoMedia)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn playing() -> MediaState {
        MediaState {
            available: true,
            active: true,
            playing: true,
            title: Some("  Song \u{202e}".into()),
            artist: Some("Artist".into()),
            app: Some("Spotify".into()),
            position: Some(30.0),
            duration: Some(200.0),
            can_seek: true,
        }
    }

    #[test]
    fn body_has_the_nine_fields_in_order() {
        assert_eq!(
            playing().to_body(),
            "{\"available\":true,\"active\":true,\"playing\":true,\"title\":\"Song\",\"artist\":\"Artist\",\"app\":\"Spotify\",\"position\":30,\"duration\":200,\"canSeek\":true}"
        );
        assert_eq!(
            MediaState::UNAVAILABLE.to_body(),
            "{\"available\":false,\"active\":false,\"playing\":false,\"title\":null,\"artist\":null,\"app\":null,\"position\":null,\"duration\":null,\"canSeek\":false}"
        );
        assert!(MediaState::idle()
            .to_body()
            .starts_with("{\"available\":true,\"active\":false"));
    }

    #[test]
    fn normalise_clamps_and_cleans() {
        let mut s = playing();
        s.position = Some(500.0);
        assert_eq!(s.normalised().position, Some(200.0));
        s.duration = Some(0.0);
        let n = s.normalised();
        assert_eq!(n.duration, None);
        assert_eq!(n.position, Some(500.0));
        s.position = Some(-1.0);
        s.duration = Some(f64::NAN);
        let n = s.normalised();
        assert_eq!((n.position, n.duration), (None, None));
        s.title = Some("   ".into());
        assert_eq!(s.normalised().title, None);
        // Inactive hides everything else.
        let mut s = playing();
        s.active = false;
        assert_eq!(s.normalised(), MediaState::idle());
    }

    #[test]
    fn friendly_names() {
        let f = |s: &str| friendly_app_name(Some(s));
        assert_eq!(
            f("music.youtube.com-5929F88E_vezhnr0wkvrcy!App").as_deref(),
            Some("music.youtube.com")
        );
        assert_eq!(f("Spotify.exe").as_deref(), Some("Spotify"));
        assert_eq!(
            f("SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify").as_deref(),
            Some("Spotify")
        );
        assert_eq!(
            f("Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic").as_deref(),
            Some("Microsoft.ZuneMusic")
        );
        assert_eq!(f("Chrome").as_deref(), Some("Chrome"));
        assert_eq!(f("Pkg_abcdefghijklm!APP").as_deref(), Some("Pkg"));
        assert_eq!(f("   ").as_deref(), None);
        assert_eq!(friendly_app_name(None), None);
        assert_eq!(f("VLC.EXE").as_deref(), Some("VLC"));
    }

    #[tokio::test]
    async fn no_media_is_unavailable() {
        let m = NoMedia;
        assert_eq!(m.read().await, MediaState::UNAVAILABLE);
        assert!(!m.command(MediaAction::Play).await);
    }
}
