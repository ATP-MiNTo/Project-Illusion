//! The built web bundle (`dist/`), embedded into the binary at compile time. Only real files and
//! `/` (which is `index.html`) are served. There is no SPA fallback.

use include_dir::{include_dir, Dir};

static DIST: Dir<'static> = include_dir!("$CARGO_MANIFEST_DIR/../dist");

pub struct Asset {
    pub bytes: &'static [u8],
    pub content_type: &'static str,
    pub cache_control: &'static str,
}

fn content_type(path: &str) -> &'static str {
    let ext = path.rsplit_once('.').map_or("", |(_, e)| e);
    match ext.to_ascii_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" | "webmanifest" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "txt" => "text/plain; charset=utf-8",
        "wasm" => "application/wasm",
        _ => "application/octet-stream",
    }
}

/// A safe relative path, or `None` for anything that could leave the folder.
fn relative(path: &str) -> Option<&str> {
    let rel = path.strip_prefix('/')?;
    if rel.is_empty() {
        return Some("index.html");
    }
    let bad = rel.contains('\\')
        || rel.contains('\0')
        || rel
            .split('/')
            .any(|s| s.is_empty() || s == "." || s == "..");
    (!bad).then_some(rel)
}

/// The file for a request path (no query).
pub fn lookup(path: &str) -> Option<Asset> {
    let rel = relative(path)?;
    let file = DIST.get_file(rel)?;
    // `index.html` must always be fetched again so a new version shows at once. Everything under
    // `assets/` has a content hash in its name.
    let cache_control = if rel == "index.html" {
        "no-store"
    } else if rel.starts_with("assets/") {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    Some(Asset {
        bytes: file.contents(),
        content_type: content_type(rel),
        cache_control,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn root_is_index_html() {
        let a = lookup("/").expect("dist/index.html is embedded");
        assert_eq!(a.content_type, "text/html; charset=utf-8");
        assert_eq!(a.cache_control, "no-store");
        assert!(std::str::from_utf8(a.bytes).unwrap().contains("<html"));
        assert!(lookup("/index.html").is_some());
    }

    #[test]
    fn unknown_and_unsafe_paths_are_none() {
        for p in [
            "/nope",
            "/assets",
            "/assets/",
            "/../Cargo.toml",
            "/assets/../index.html",
            "//index.html",
            "/a\\b",
            "index.html",
            "",
            "/./index.html",
        ] {
            assert!(lookup(p).is_none(), "{p}");
        }
    }

    #[test]
    fn hashed_assets_are_immutable_with_the_right_type() {
        let js = DIST
            .get_dir("assets")
            .unwrap()
            .files()
            .find(|f| f.path().extension().is_some_and(|e| e == "js"))
            .unwrap();
        let a = lookup(&format!(
            "/{}",
            js.path().to_string_lossy().replace('\\', "/")
        ))
        .unwrap();
        assert_eq!(a.content_type, "text/javascript; charset=utf-8");
        assert!(a.cache_control.contains("immutable"));
    }

    #[test]
    fn types() {
        assert_eq!(content_type("a.svg"), "image/svg+xml");
        assert_eq!(content_type("a.PNG"), "image/png");
        assert_eq!(content_type("a.bin"), "application/octet-stream");
        assert_eq!(content_type("noext"), "application/octet-stream");
    }
}
