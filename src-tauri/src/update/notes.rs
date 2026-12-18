//! The release notes of an update: a plain `x.y.z` comparison and a parser that turns the
//! `latest.json` `notes` text (the newest CHANGELOG sections, as raw markdown) into bounded,
//! cleaned entries. Pure: no clock, no I/O.

use crate::text::clean_text;
use std::cmp::Ordering;

/// Most entries kept, most groups per entry, most items per group.
pub const MAX_ENTRIES: usize = 30;
pub const MAX_GROUPS: usize = 8;
pub const MAX_ITEMS: usize = 40;
/// Longest bullet, group title and notes text read (UTF-8 bytes of the notes).
const MAX_ITEM_LEN: usize = 600;
const MAX_TITLE_LEN: usize = 40;
pub const MAX_NOTES_BYTES: usize = 256 * 1024;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Group {
    pub title: String,
    pub items: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Entry {
    pub version: String,
    /// `YYYY-MM-DD`, or empty when the heading carried no valid date.
    pub date: String,
    pub groups: Vec<Group>,
}

/// The notes cut to [`MAX_NOTES_BYTES`] on a character boundary.
pub fn bounded_notes(notes: &str) -> &str {
    let mut end = notes.len().min(MAX_NOTES_BYTES);
    while !notes.is_char_boundary(end) {
        end -= 1;
    }
    &notes[..end]
}

/// `x.y.z` of plain digits only (no prefix, no pre-release, no build). Each part is at most nine
/// digits, so it fits a `u32`.
pub fn parse_version(text: &str) -> Option<(u32, u32, u32)> {
    let mut parts = text.split('.');
    let mut next = || {
        let p = parts.next()?;
        if p.is_empty() || p.len() > 9 || !p.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        p.parse::<u32>().ok()
    };
    let (a, b, c) = (next()?, next()?, next()?);
    parts.next().is_none().then_some((a, b, c))
}

/// Orders two `x.y.z` versions. `None` when either is not one.
pub fn compare_versions(a: &str, b: &str) -> Option<Ordering> {
    Some(parse_version(a)?.cmp(&parse_version(b)?))
}

/// `YYYY-MM-DD` shape, digits only.
fn valid_date(text: &str) -> bool {
    let b = text.as_bytes();
    b.len() == 10
        && b.iter().enumerate().all(|(i, c)| {
            if i == 4 || i == 7 {
                *c == b'-'
            } else {
                c.is_ascii_digit()
            }
        })
}

/// `## [x.y.z] - YYYY-MM-DD` gives the version and the date (empty when it is not a date).
fn parse_heading(line: &str) -> Option<(String, String)> {
    let rest = line.strip_prefix("## [")?;
    let (version, rest) = rest.split_once(']')?;
    parse_version(version)?;
    let date = rest
        .trim()
        .strip_prefix('-')
        .map(str::trim)
        .filter(|d| valid_date(d))
        .unwrap_or("");
    Some((version.to_owned(), date.to_owned()))
}

/// Finishes the bullet being read and adds it to the current group.
fn flush(item: &mut Option<String>, group: &mut Option<Group>) {
    if let (Some(text), Some(group)) = (item.take(), group.as_mut()) {
        if group.items.len() < MAX_ITEMS {
            if let Some(clean) = clean_text(&text, MAX_ITEM_LEN) {
                group.items.push(clean);
            }
        }
    }
}

fn close_group(group: &mut Option<Group>, groups: &mut Vec<Group>) {
    if let Some(g) = group.take() {
        if !g.items.is_empty() && groups.len() < MAX_GROUPS {
            groups.push(g);
        }
    }
}

/// The entries of `notes` newer than `installed` up to and including `target`, newest first, at
/// most [`MAX_ENTRIES`]. Anything that is not a recognised heading, group or bullet is skipped.
/// Wrapped bullet lines (indented) join the bullet above them.
pub fn parse_notes(notes: &str, installed: &str, target: &str) -> Vec<Entry> {
    let (Some(installed), Some(target)) = (parse_version(installed), parse_version(target)) else {
        return Vec::new();
    };
    // A bounded prefix, cut on a character boundary.
    let mut end = notes.len().min(MAX_NOTES_BYTES);
    while !notes.is_char_boundary(end) {
        end -= 1;
    }

    let mut entries: Vec<Entry> = Vec::new();
    let mut wanted = false;
    let mut current: Option<Entry> = None;
    let mut group: Option<Group> = None;
    let mut item: Option<String> = None;

    let finish = |current: &mut Option<Entry>,
                  group: &mut Option<Group>,
                  item: &mut Option<String>,
                  entries: &mut Vec<Entry>| {
        flush(item, group);
        if let Some(mut entry) = current.take() {
            close_group(group, &mut entry.groups);
            if entries.len() < MAX_ENTRIES {
                entries.push(entry);
            }
        }
        *group = None;
    };

    for raw in notes[..end].lines() {
        let line = raw.trim_end();
        if line.starts_with("## ") {
            finish(&mut current, &mut group, &mut item, &mut entries);
            wanted = false;
            if let Some((version, date)) = parse_heading(line) {
                if let Some(v) = parse_version(&version) {
                    if v > installed && v <= target {
                        wanted = true;
                        current = Some(Entry {
                            version,
                            date,
                            groups: Vec::new(),
                        });
                    }
                }
            }
            continue;
        }
        if !wanted {
            continue;
        }
        if let Some(title) = line.strip_prefix("### ") {
            flush(&mut item, &mut group);
            if let Some(entry) = current.as_mut() {
                close_group(&mut group, &mut entry.groups);
            }
            group = clean_text(title, MAX_TITLE_LEN).map(|title| Group {
                title,
                items: Vec::new(),
            });
        } else if let Some(text) = line.strip_prefix("- ") {
            flush(&mut item, &mut group);
            if group.is_none() {
                group = Some(Group {
                    title: "Changes".to_owned(),
                    items: Vec::new(),
                });
            }
            item = Some(text.to_owned());
        } else if line.starts_with(' ') && !line.trim().is_empty() {
            if let Some(text) = item.as_mut() {
                // Stop growing a runaway bullet; the cap is applied when it is flushed.
                if text.len() < MAX_ITEM_LEN * 4 {
                    text.push(' ');
                    text.push_str(line.trim());
                }
            }
        } else {
            // A blank line or other text ends the bullet.
            flush(&mut item, &mut group);
        }
    }
    finish(&mut current, &mut group, &mut item, &mut entries);

    entries.sort_by(|a, b| compare_versions(&b.version, &a.version).unwrap_or(Ordering::Equal));
    entries
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOTES: &str = "\
## [0.16.0] - 2027-01-02

### Added

- A new thing that is long and
  wraps onto a second line.
- Another thing.

### Fixed

- A bug.

## [0.15.1] - 2027-01-01

### Changed

- Tweaked.

## [0.15.0] - 2026-12-15

### Added

- The update checker.

## [0.14.1] - 2026-12-14

### Fixed

- Old.
";

    #[test]
    fn versions_are_plain_x_y_z() {
        assert_eq!(parse_version("0.15.0"), Some((0, 15, 0)));
        assert_eq!(parse_version("10.0.123"), Some((10, 0, 123)));
        for bad in [
            "",
            "1",
            "1.2",
            "1.2.3.4",
            "v1.2.3",
            "1.2.3-rc.1",
            "1.2.3+b",
            "1..3",
            "1.2.x",
            " 1.2.3",
            "1.2.3 ",
            "-1.2.3",
            "+1.2.3",
            "1.2.1234567890",
            "٣.٢.١",
        ] {
            assert_eq!(parse_version(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn versions_compare_by_number_not_text() {
        assert_eq!(compare_versions("0.9.0", "0.10.0"), Some(Ordering::Less));
        assert_eq!(
            compare_versions("1.0.0", "0.99.99"),
            Some(Ordering::Greater)
        );
        assert_eq!(compare_versions("0.15.0", "0.15.0"), Some(Ordering::Equal));
        assert_eq!(compare_versions("0.15.2", "0.15.10"), Some(Ordering::Less));
        assert_eq!(compare_versions("0.15", "0.15.0"), None);
    }

    #[test]
    fn keeps_installed_exclusive_and_target_inclusive_newest_first() {
        let entries = parse_notes(NOTES, "0.15.0", "0.16.0");
        let versions: Vec<_> = entries.iter().map(|e| e.version.as_str()).collect();
        assert_eq!(versions, ["0.16.0", "0.15.1"]);
        assert_eq!(entries[0].date, "2027-01-02");
        assert_eq!(entries[0].groups.len(), 2);
        assert_eq!(entries[0].groups[0].title, "Added");
        assert_eq!(
            entries[0].groups[0].items,
            [
                "A new thing that is long and wraps onto a second line.",
                "Another thing."
            ]
        );
        assert_eq!(entries[0].groups[1].items, ["A bug."]);
        // A target below the newest section leaves the newer ones out.
        let versions: Vec<_> = parse_notes(NOTES, "0.14.1", "0.15.1")
            .iter()
            .map(|e| e.version.clone())
            .collect();
        assert_eq!(versions, ["0.15.1", "0.15.0"]);
        assert!(parse_notes(NOTES, "0.16.0", "0.16.0").is_empty());
        assert!(parse_notes(NOTES, "bad", "0.16.0").is_empty());
        assert!(parse_notes("", "0.1.0", "0.2.0").is_empty());
    }

    #[test]
    fn unordered_notes_are_sorted_newest_first() {
        let notes = "## [0.2.0] - 2027-01-01\n\n### Added\n\n- b\n\n## [0.10.0] - 2027-02-01\n\n### Added\n\n- a\n";
        let entries = parse_notes(notes, "0.1.0", "0.10.0");
        assert_eq!(entries[0].version, "0.10.0");
        assert_eq!(entries[1].version, "0.2.0");
    }

    #[test]
    fn bad_input_is_skipped_not_trusted() {
        let notes = "\
preamble

## [x.y.z] - 2027-01-01
### Added
- nope
## [0.2.0] - not a date
- loose bullet before any group
### \u{202e}Fixed\u{202e}
- with \u{7} control
<script>alert(1)</script>
### Empty
";
        let entries = parse_notes(notes, "0.1.0", "0.2.0");
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].date, "");
        assert_eq!(entries[0].groups[0].title, "Changes");
        assert_eq!(
            entries[0].groups[0].items,
            ["loose bullet before any group"]
        );
        assert_eq!(entries[0].groups[1].title, "Fixed");
        assert_eq!(entries[0].groups[1].items, ["with  control"]);
        assert_eq!(
            entries[0].groups.len(),
            2,
            "a group with no items is dropped"
        );
    }

    #[test]
    fn the_output_is_bounded() {
        let mut notes = String::new();
        for i in 1..=50 {
            notes.push_str(&format!("## [0.{i}.0] - 2027-01-01\n\n### Added\n\n"));
            for j in 0..60 {
                notes.push_str(&format!("- item {j} {}\n", "x".repeat(900)));
            }
            notes.push('\n');
        }
        let entries = parse_notes(&notes, "0.0.1", "0.50.0");
        assert!(entries.len() <= MAX_ENTRIES);
        for e in &entries {
            for g in &e.groups {
                assert!(g.items.len() <= MAX_ITEMS);
                assert!(g
                    .items
                    .iter()
                    .all(|i| i.encode_utf16().count() <= MAX_ITEM_LEN));
            }
        }
        // Many groups are capped too.
        let mut many = String::from("## [0.2.0] - 2027-01-01\n\n");
        for i in 0..20 {
            many.push_str(&format!("### G{i}\n\n- a\n\n"));
        }
        assert_eq!(
            parse_notes(&many, "0.1.0", "0.2.0")[0].groups.len(),
            MAX_GROUPS
        );
    }

    #[test]
    fn a_huge_text_is_read_only_in_part() {
        let notes = format!(
            "## [0.2.0] - 2027-01-01\n\n### Added\n\n- {}\n",
            "é".repeat(400_000)
        );
        let entries = parse_notes(&notes, "0.1.0", "0.2.0");
        assert_eq!(entries.len(), 1);
        assert!(entries[0].groups[0].items[0].encode_utf16().count() <= MAX_ITEM_LEN);
    }
}
