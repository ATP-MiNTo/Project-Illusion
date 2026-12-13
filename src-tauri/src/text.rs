//! Text cleaning, identical to `packages/schema/src/text.ts` (`cleanText`). It works on UTF-16
//! code units, as the TypeScript does, so lengths and cuts agree.

use serde_json::Value;

pub const DEFAULT_MAX: usize = 200;

fn is_stripped(code: u16) -> bool {
    code <= 0x1f
        || (0x7f..=0x9f).contains(&code)
        || code == 0x2028
        || code == 0x2029
        || (0x202a..=0x202e).contains(&code)
        || (0x2066..=0x2069).contains(&code)
        || code == 0xfeff
}

/// The whitespace `String.prototype.trim` removes.
fn is_js_space(code: u16) -> bool {
    matches!(
        code,
        0x09..=0x0d
            | 0x20
            | 0xa0
            | 0x1680
            | 0x2000..=0x200a
            | 0x2028
            | 0x2029
            | 0x202f
            | 0x205f
            | 0x3000
            | 0xfeff
    )
}

/// Control and bidirectional override characters removed, trimmed, capped at `max` UTF-16 units.
/// Returns `None` when nothing is left.
pub fn clean_text(value: &str, max: usize) -> Option<String> {
    // A bounded prefix, so a huge string costs nothing.
    let mut out: Vec<u16> = value
        .encode_utf16()
        .take(max * 4)
        .filter(|c| !is_stripped(*c))
        .collect();
    let start = out
        .iter()
        .position(|c| !is_js_space(*c))
        .unwrap_or(out.len());
    let end = out
        .iter()
        .rposition(|c| !is_js_space(*c))
        .map_or(start, |i| i + 1);
    out.truncate(end);
    out.drain(..start);
    out.truncate(max);
    // Do not end on half of a surrogate pair.
    if let Some(last) = out.last() {
        if (0xd800..=0xdbff).contains(last) {
            out.pop();
        }
    }
    if out.is_empty() {
        None
    } else {
        Some(String::from_utf16_lossy(&out))
    }
}

pub fn clean_text_default(value: &str) -> Option<String> {
    clean_text(value, DEFAULT_MAX)
}

/// The same for an untrusted JSON value: anything but a string is `None`.
pub fn clean_value(value: Option<&Value>, max: usize) -> Option<String> {
    match value {
        Some(Value::String(s)) => clean_text(s, max),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn strips_controls_and_bidi() {
        assert_eq!(
            clean_text("a\u{0}b\u{202e}c\u{2066}d\u{feff}", 200).as_deref(),
            Some("abcd")
        );
        assert_eq!(
            clean_text("x\u{7f}\u{85}\u{9f}y", 200).as_deref(),
            Some("xy")
        );
        assert_eq!(
            clean_text("l1\nl2\u{2028}l3", 200).as_deref(),
            Some("l1l2l3")
        );
    }

    #[test]
    fn trims_and_caps() {
        assert_eq!(clean_text("  hi \u{3000}", 200).as_deref(), Some("hi"));
        assert_eq!(clean_text("abcdef", 3).as_deref(), Some("abc"));
        assert_eq!(clean_text("   ", 200), None);
        assert_eq!(clean_text("", 200), None);
    }

    #[test]
    fn does_not_end_on_half_a_surrogate_pair() {
        // U+1F600 is two UTF-16 units: a cap of 3 would cut the second emoji in half.
        let s = "ab\u{1F600}";
        assert_eq!(clean_text(s, 3).as_deref(), Some("ab"));
        assert_eq!(clean_text(s, 4).as_deref(), Some(s));
    }

    #[test]
    fn only_strings_count() {
        assert_eq!(clean_value(Some(&json!(5)), 10), None);
        assert_eq!(clean_value(None, 10), None);
        assert_eq!(clean_value(Some(&json!(" a ")), 10).as_deref(), Some("a"));
    }

    #[test]
    fn huge_input_is_bounded() {
        let big = "x".repeat(1_000_000);
        assert_eq!(clean_text(&big, 200).map(|s| s.len()), Some(200));
    }
}
