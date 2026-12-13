use hmac::{Hmac, Mac};
use sha2::Sha256;
use subtle::ConstantTimeEq;

/// How far the sender's clock may differ from ours, in seconds.
pub const MAX_SKEW_SECONDS: f64 = 300.0;

/// The token HomeBase sets for this run: 43 characters of base64url.
pub fn is_valid_token(value: &str) -> bool {
    value.len() == 43
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// Digits only, 1 to 12 of them, and within the allowed skew of `now_ms`.
pub fn is_fresh_timestamp(header: &str, now_ms: u64) -> bool {
    if header.is_empty() || header.len() > 12 || !header.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    let Ok(seconds) = header.parse::<u64>() else {
        return false;
    };
    (seconds as f64 - now_ms as f64 / 1000.0).abs() <= MAX_SKEW_SECONDS
}

fn is_signature_shape(sig: &str) -> bool {
    sig.len() == 71
        && sig.starts_with("sha256=")
        && sig[7..]
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn hex(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push(DIGITS[usize::from(b >> 4)] as char);
        out.push(DIGITS[usize::from(b & 15)] as char);
    }
    out
}

/// `sha256=` and the hex HMAC-SHA256 of `timestamp + "." + body`, keyed with the token.
pub fn sign(token: &str, timestamp: &str, body: &[u8]) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(token.as_bytes())
        .unwrap_or_else(|_| unreachable!("HMAC accepts any key length"));
    mac.update(timestamp.as_bytes());
    mac.update(b".");
    mac.update(body);
    format!("sha256={}", hex(&mac.finalize().into_bytes()))
}

/// True when `signature` matches. The comparison takes the same time wherever the two differ.
pub fn verify_signature(token: &str, timestamp: &str, body: &[u8], signature: &str) -> bool {
    if !is_signature_shape(signature) {
        return false;
    }
    let want = sign(token, timestamp, body);
    bool::from(want.as_bytes().ct_eq(signature.as_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;

    const TOKEN: &str = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ";

    #[test]
    fn token_shape() {
        assert!(is_valid_token(TOKEN));
        assert!(!is_valid_token(&TOKEN[1..]));
        assert!(!is_valid_token(&format!("{TOKEN}x")));
        assert!(!is_valid_token(&format!("{}+", &TOKEN[..42])));
        assert!(!is_valid_token(""));
    }

    #[test]
    fn timestamp_shape_and_skew() {
        let now = 1_700_000_000_000;
        assert!(is_fresh_timestamp("1700000000", now));
        assert!(is_fresh_timestamp("1700000300", now));
        assert!(is_fresh_timestamp("1699999700", now));
        assert!(!is_fresh_timestamp("1700000301", now));
        assert!(!is_fresh_timestamp("1699999699", now));
        assert!(!is_fresh_timestamp("", now));
        assert!(!is_fresh_timestamp("17000000.0", now));
        assert!(!is_fresh_timestamp("-1700000000", now));
        assert!(!is_fresh_timestamp("1700000000000000", now));
        assert!(!is_fresh_timestamp(" 1700000000", now));
    }

    #[test]
    fn known_hmac_vector() {
        // RFC 4231 test case 2 style check through our wrapper: key "Jefe", data "what do ya want for nothing?"
        let mut mac = Hmac::<Sha256>::new_from_slice(b"Jefe").unwrap();
        mac.update(b"what do ya want for nothing?");
        assert_eq!(
            hex(&mac.finalize().into_bytes()),
            "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
        );
    }

    #[test]
    fn signs_timestamp_dot_body() {
        let sig = sign(TOKEN, "1700000000", b"{\"a\":1}");
        assert!(verify_signature(TOKEN, "1700000000", b"{\"a\":1}", &sig));
        assert!(!verify_signature(TOKEN, "1700000001", b"{\"a\":1}", &sig));
        assert!(!verify_signature(TOKEN, "1700000000", b"{\"a\":2}", &sig));
        assert!(!verify_signature(
            "x".repeat(43).as_str(),
            "1700000000",
            b"{\"a\":1}",
            &sig
        ));
    }

    #[test]
    fn rejects_malformed_signatures() {
        let sig = sign(TOKEN, "1", b"x");
        assert!(!verify_signature(TOKEN, "1", b"x", &sig.to_uppercase()));
        assert!(!verify_signature(TOKEN, "1", b"x", &sig[7..]));
        assert!(!verify_signature(TOKEN, "1", b"x", &format!("{sig}0")));
        assert!(!verify_signature(TOKEN, "1", b"x", ""));
    }
}
