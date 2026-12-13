//! Validates one envelope from HomeBase field by field and rebuilds it from known fields.
//! A port of `notify/envelope.ts`. `data` and everything else are ignored.

use super::time::{format_iso, parse_iso_ms};
use super::Notice;
use crate::text::clean_value;
use serde_json::Value;

pub const RECEIVER: &str = "illusion";
pub const NOTICE_TITLE_MAX: usize = 120;
pub const NOTICE_BODY_MAX: usize = 240;
pub const NOTICE_TYPES: [&str; 4] = ["pr.merged", "ticket.moved", "pr.new", "ci.failed"];
pub const NOTICE_PRIORITIES: [&str; 4] = ["low", "normal", "high", "urgent"];

/// `^[A-Za-z0-9_-]{1,64}$`
pub fn is_valid_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// A HomeBase app id: lower case letters, digits and hyphens, 1 to 32 characters.
pub fn is_app_id(id: &str) -> bool {
    (1..=32).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// Returns `None` for anything unexpected.
pub fn parse_envelope(raw: &Value, header_id: Option<&str>) -> Option<Notice> {
    let r = raw.as_object()?;
    if r.get("version").and_then(Value::as_f64) != Some(1.0) {
        return None;
    }
    let id = r.get("id")?.as_str()?;
    if !is_valid_id(id) || Some(id) != header_id {
        return None;
    }
    let from = r.get("from")?.as_str()?;
    if !is_app_id(from) || from == RECEIVER {
        return None;
    }
    if r.get("to").and_then(Value::as_str) != Some(RECEIVER) {
        return None;
    }
    let kind = r.get("type")?.as_str()?;
    if !NOTICE_TYPES.contains(&kind) {
        return None;
    }
    let priority = r
        .get("priority")
        .and_then(Value::as_str)
        .filter(|p| NOTICE_PRIORITIES.contains(p))
        .unwrap_or("normal");
    let title = clean_value(r.get("title"), NOTICE_TITLE_MAX)?;
    let body = match r.get("body") {
        None => None,
        some => clean_value(some, NOTICE_BODY_MAX),
    };
    let created = r.get("createdAt")?.as_str()?;
    if created.encode_utf16().count() > 40 {
        return None;
    }
    let created_ms = parse_iso_ms(created)?;
    Some(Notice {
        id: id.to_owned(),
        from: from.to_owned(),
        kind: kind.to_owned(),
        priority: priority.to_owned(),
        title,
        body,
        created_at: format_iso(created_ms),
        created_ms,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn good() -> Value {
        json!({
            "version": 1, "id": "msg_1-A", "from": "pr-bot", "to": "illusion", "type": "pr.merged",
            "priority": "high", "title": "  Merged \u{202e}!  ", "body": "Body",
            "createdAt": "2026-12-13T10:00:00.000Z", "data": {"x": 1}
        })
    }

    #[test]
    fn accepts_a_good_envelope_and_cleans_text() {
        let n = parse_envelope(&good(), Some("msg_1-A")).unwrap();
        assert_eq!(n.title, "Merged !");
        assert_eq!(n.body.as_deref(), Some("Body"));
        assert_eq!(n.priority, "high");
        assert_eq!(n.created_at, "2026-12-13T10:00:00.000Z");
        assert_eq!(n.kind, "pr.merged");
    }

    #[test]
    fn line_has_the_seven_known_fields_in_order() {
        let n = parse_envelope(&good(), Some("msg_1-A")).unwrap();
        assert_eq!(
            crate::notify::to_notice_line(&n),
            "{\"id\":\"msg_1-A\",\"from\":\"pr-bot\",\"type\":\"pr.merged\",\"priority\":\"high\",\"title\":\"Merged !\",\"body\":\"Body\",\"createdAt\":\"2026-12-13T10:00:00.000Z\"}\n"
        );
    }

    #[test]
    fn header_id_must_match() {
        assert!(parse_envelope(&good(), Some("other")).is_none());
        assert!(parse_envelope(&good(), None).is_none());
    }

    #[test]
    fn rejects_each_bad_field() {
        let cases: Vec<(&str, Value)> = vec![
            ("version", json!(2)),
            ("version", json!("1")),
            ("id", json!("has space")),
            ("id", json!("x".repeat(65))),
            ("from", json!("illusion")),
            ("from", json!("Upper")),
            ("from", json!(5)),
            ("to", json!("someone")),
            ("type", json!("nope")),
            ("title", json!("   ")),
            ("title", json!(7)),
            ("createdAt", json!("not a date")),
            ("createdAt", json!("2026-12-13T10:00:00.000Z".repeat(2))),
            ("createdAt", json!(5)),
        ];
        for (key, value) in cases {
            let mut v = good();
            v[key] = value.clone();
            let header = v["id"].as_str().map(str::to_owned);
            assert!(
                parse_envelope(&v, header.as_deref()).is_none(),
                "{key}={value}"
            );
        }
        assert!(parse_envelope(&json!([1]), Some("a")).is_none());
        assert!(parse_envelope(&json!(null), Some("a")).is_none());
    }

    #[test]
    fn unknown_priority_is_normal_and_body_is_optional() {
        let mut v = good();
        v["priority"] = json!("bogus");
        v.as_object_mut().unwrap().remove("body");
        let n = parse_envelope(&v, Some("msg_1-A")).unwrap();
        assert_eq!(n.priority, "normal");
        assert_eq!(n.body, None);
        let mut v = good();
        v["body"] = json!(5);
        assert_eq!(parse_envelope(&v, Some("msg_1-A")).unwrap().body, None);
    }

    #[test]
    fn long_text_is_capped() {
        let mut v = good();
        v["title"] = json!("t".repeat(500));
        v["body"] = json!("b".repeat(500));
        let n = parse_envelope(&v, Some("msg_1-A")).unwrap();
        assert_eq!(n.title.len(), NOTICE_TITLE_MAX);
        assert_eq!(n.body.unwrap().len(), NOTICE_BODY_MAX);
    }
}
