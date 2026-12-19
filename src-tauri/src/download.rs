//! The one download the app allows: the settings export. The page builds the file itself and
//! saves it with a `blob:` link; the webview asks the app where to put it. The app accepts only a
//! `blob:` address made by its own page (`blob:http://127.0.0.1:<port>/...`), puts the file in the
//! person's Downloads folder as `illusion-settings.json` (adding " (2)", " (3)" and so on when the
//! name is taken, so nothing is ever overwritten) and refuses every other download. Nothing about
//! the file is logged.

use std::path::{Path, PathBuf};
use tauri::Url;

/// The file name the page asks for, and the only one written.
const NAME_STEM: &str = "illusion-settings";
const NAME_EXT: &str = "json";
/// How many names are tried before giving up.
const MAX_COPIES: u32 = 1000;

/// Whether `url` is a `blob:` address made by the app's own page on `port`.
pub fn accepts(url: &Url, port: u16) -> bool {
    if url.scheme() != "blob" || url.query().is_some() || url.fragment().is_some() {
        return false;
    }
    let Ok(inner) = Url::parse(url.path()) else {
        return false;
    };
    inner.scheme() == "http"
        && inner.host_str() == Some("127.0.0.1")
        && inner.port() == Some(port)
        && inner.username().is_empty()
        && inner.password().is_none()
}

/// A free file name in `dir`. `exists` is injected so the choice can be tested.
pub fn free_path(dir: &Path, exists: impl Fn(&Path) -> bool) -> Option<PathBuf> {
    (1..=MAX_COPIES)
        .map(|n| {
            if n == 1 {
                dir.join(format!("{NAME_STEM}.{NAME_EXT}"))
            } else {
                dir.join(format!("{NAME_STEM} ({n}).{NAME_EXT}"))
            }
        })
        .find(|p| !exists(p))
}

/// Where an accepted download goes: the Downloads folder, never overwriting.
pub fn destination(url: &Url, port: u16) -> Option<PathBuf> {
    if !accepts(url, port) {
        return None;
    }
    let dir = dirs::download_dir()?;
    free_path(&dir, |p| p.exists())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    #[test]
    fn only_a_blob_of_the_apps_own_page_is_accepted() {
        let uuid = "3f2b1c9e-5a0d-4e6f-8a11-0c9d2b7e4f10";
        assert!(accepts(
            &url(&format!("blob:http://127.0.0.1:5173/{uuid}")),
            5173
        ));
        for bad in [
            format!("blob:http://127.0.0.1:5174/{uuid}"),
            format!("blob:http://127.0.0.1/{uuid}"),
            format!("blob:http://localhost:5173/{uuid}"),
            format!("blob:http://127.0.0.1.evil.test:5173/{uuid}"),
            format!("blob:http://user@127.0.0.1:5173/{uuid}"),
            format!("blob:https://127.0.0.1:5173/{uuid}"),
            format!("blob:null/{uuid}"),
            format!("blob:http://127.0.0.1:5173/{uuid}?x=1"),
            format!("blob:http://127.0.0.1:5173/{uuid}#x"),
            format!("http://127.0.0.1:5173/{uuid}"),
            "https://example.com/a.exe".to_string(),
            "data:text/plain;base64,AAAA".to_string(),
            "file:///etc/passwd".to_string(),
            "blob:".to_string(),
        ] {
            assert!(!accepts(&url(&bad), 5173), "{bad}");
        }
    }

    #[test]
    fn a_taken_name_gets_a_number_and_nothing_is_overwritten() {
        let dir = Path::new("/d");
        let taken =
            |names: &'static [&'static str]| move |p: &Path| names.iter().any(|n| p == dir.join(n));
        assert_eq!(
            free_path(dir, taken(&[])),
            Some(dir.join("illusion-settings.json"))
        );
        assert_eq!(
            free_path(dir, taken(&["illusion-settings.json"])),
            Some(dir.join("illusion-settings (2).json"))
        );
        assert_eq!(
            free_path(
                dir,
                taken(&["illusion-settings.json", "illusion-settings (2).json"])
            ),
            Some(dir.join("illusion-settings (3).json"))
        );
        assert_eq!(free_path(dir, |_| true), None, "gives up after the limit");
    }

    #[test]
    fn a_refused_address_has_no_destination() {
        assert!(destination(&url("https://example.com/x"), 5173).is_none());
    }
}
