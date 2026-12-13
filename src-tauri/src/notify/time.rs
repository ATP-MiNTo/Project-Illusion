//! ISO 8601 timestamps, enough for HomeBase's `createdAt` (`new Date().toISOString()`):
//! `YYYY-MM-DD`, or `YYYY-MM-DDTHH:MM[:SS[.fraction]]` with `Z` or `+HH:MM` / `-HH:MM`.
//! Stricter than JavaScript's `Date.parse`, which accepts many more shapes; a time without an
//! offset is read as UTC.

/// Days since 1970-01-01 for a civil date (proleptic Gregorian).
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

fn is_leap(y: i64) -> bool {
    (y % 4 == 0 && y % 100 != 0) || y % 400 == 0
}

fn days_in_month(y: i64, m: i64) -> i64 {
    match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        _ => {
            if is_leap(y) {
                29
            } else {
                28
            }
        }
    }
}

fn digits(s: &[u8], from: usize, len: usize) -> Option<i64> {
    let part = s.get(from..from + len)?;
    if !part.iter().all(u8::is_ascii_digit) {
        return None;
    }
    Some(
        part.iter()
            .fold(0i64, |acc, b| acc * 10 + i64::from(b - b'0')),
    )
}

/// Milliseconds since the epoch, or `None` when the text is not a valid ISO timestamp.
pub fn parse_iso_ms(text: &str) -> Option<i64> {
    let s = text.as_bytes();
    let year = digits(s, 0, 4)?;
    if s.get(4) != Some(&b'-') {
        return None;
    }
    let month = digits(s, 5, 2)?;
    if s.get(7) != Some(&b'-') {
        return None;
    }
    let day = digits(s, 8, 2)?;
    if !(1..=12).contains(&month) || day < 1 || day > days_in_month(year, month) {
        return None;
    }
    let mut ms = days_from_civil(year, month, day) * 86_400_000;
    if s.len() == 10 {
        return Some(ms);
    }
    if s.get(10) != Some(&b'T') {
        return None;
    }
    let hour = digits(s, 11, 2)?;
    if s.get(13) != Some(&b':') {
        return None;
    }
    let minute = digits(s, 14, 2)?;
    let mut at = 16;
    let mut second = 0;
    let mut millis = 0;
    if s.get(at) == Some(&b':') {
        second = digits(s, at + 1, 2)?;
        at += 3;
        if s.get(at) == Some(&b'.') {
            at += 1;
            let start = at;
            while s.get(at).is_some_and(u8::is_ascii_digit) {
                at += 1;
            }
            if at == start {
                return None;
            }
            // Milliseconds: the first three digits of the fraction.
            for i in 0..3 {
                let d = s
                    .get(start + i)
                    .filter(|_| start + i < at)
                    .map_or(0, |b| i64::from(b - b'0'));
                millis = millis * 10 + d;
            }
        }
    }
    if hour > 24
        || minute > 59
        || second > 59
        || (hour == 24 && (minute > 0 || second > 0 || millis > 0))
    {
        return None;
    }
    ms += ((hour * 60 + minute) * 60 + second) * 1000 + millis;
    let offset = match s.get(at..)? {
        b"" | b"Z" => 0,
        rest if (rest[0] == b'+' || rest[0] == b'-') && rest.len() == 6 && rest[3] == b':' => {
            let oh = digits(rest, 1, 2)?;
            let om = digits(rest, 4, 2)?;
            if oh > 23 || om > 59 {
                return None;
            }
            let total = (oh * 60 + om) * 60_000;
            if rest[0] == b'+' {
                total
            } else {
                -total
            }
        }
        _ => return None,
    };
    Some(ms - offset)
}

/// `new Date(ms).toISOString()` for years 0000 to 9999.
pub fn format_iso(ms: i64) -> String {
    let days = ms.div_euclid(86_400_000);
    let rem = ms.rem_euclid(86_400_000);
    let (y, m, d) = civil_from_days(days);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z",
        rem / 3_600_000,
        rem / 60_000 % 60,
        rem / 1000 % 60,
        rem % 1000
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_to_iso_string() {
        let ms = 1_765_641_600_123; // 2025-12-13T16:00:00.123Z
        assert_eq!(format_iso(ms), "2025-12-13T16:00:00.123Z");
        assert_eq!(parse_iso_ms("2025-12-13T16:00:00.123Z"), Some(ms));
        assert_eq!(format_iso(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(
            parse_iso_ms("2024-02-29T12:00:00Z")
                .map(format_iso)
                .as_deref(),
            Some("2024-02-29T12:00:00.000Z")
        );
    }

    #[test]
    fn offsets_and_shapes() {
        assert_eq!(
            parse_iso_ms("2026-01-01T02:00:00+02:00"),
            parse_iso_ms("2026-01-01T00:00:00Z")
        );
        assert_eq!(
            parse_iso_ms("2026-01-01T00:00:00-01:30"),
            parse_iso_ms("2026-01-01T01:30:00Z")
        );
        assert_eq!(
            parse_iso_ms("2026-01-01"),
            parse_iso_ms("2026-01-01T00:00:00.000Z")
        );
        assert_eq!(
            parse_iso_ms("2026-01-01T10:20Z"),
            parse_iso_ms("2026-01-01T10:20:00Z")
        );
        assert_eq!(
            parse_iso_ms("2026-01-01T10:20:30.5Z"),
            parse_iso_ms("2026-01-01T10:20:30.500Z")
        );
        assert_eq!(
            parse_iso_ms("2026-01-01T10:20:30.123456Z"),
            parse_iso_ms("2026-01-01T10:20:30.123Z")
        );
    }

    #[test]
    fn rejects_bad_text() {
        for bad in [
            "",
            "yesterday",
            "2026-13-01",
            "2026-02-30",
            "2025-02-29",
            "2026-01-01 10:00",
            "2026-01-01T25:00:00Z",
            "2026-01-01T10:60:00Z",
            "2026-01-01T10:00:00.Z",
            "2026-01-01T10:00:00+0200",
            "2026-1-1",
            "2026-01-01T10:00:00Zjunk",
        ] {
            assert_eq!(parse_iso_ms(bad), None, "{bad}");
        }
    }
}
