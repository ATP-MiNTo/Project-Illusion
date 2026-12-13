//! HomeBase notices: the signed webhook, the envelope, the hub and the page stream.

pub mod dedupe;
pub mod envelope;
pub mod hub;
pub mod signature;
pub mod stream;
pub mod time;
pub mod webhook;

/// A notice that passed every check. Only these fields ever leave the helper.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Notice {
    pub id: String,
    /// The id of the HomeBase app that sent it.
    pub from: String,
    pub kind: String,
    pub priority: String,
    pub title: String,
    pub body: Option<String>,
    /// The sender's time, as an ISO string.
    pub created_at: String,
    /// `created_at` in milliseconds since the epoch.
    pub created_ms: i64,
}

/// What the page is sent for each notice: known fields in a fixed order, one JSON line.
pub fn to_notice_line(n: &Notice) -> String {
    use crate::util::{json_opt_str, json_str};
    format!(
        "{{\"id\":{},\"from\":{},\"type\":{},\"priority\":{},\"title\":{},\"body\":{},\"createdAt\":{}}}\n",
        json_str(&n.id),
        json_str(&n.from),
        json_str(&n.kind),
        json_str(&n.priority),
        json_str(&n.title),
        json_opt_str(n.body.as_deref()),
        json_str(&n.created_at),
    )
}

pub const HEARTBEAT_LINE: &str = "{}\n";
