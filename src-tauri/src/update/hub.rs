//! The one call the desktop app makes to HomeBase's hub, and only when HomeBase started it with
//! `HOMEBASE_DESKTOP_UPDATE=1`: `POST <hub>/self/update` with the version of an update that is
//! saved and verified. HomeBase then stops the app and runs it with `--install-update`.
//!
//! The hub address is accepted only as `http://127.0.0.1:<port>/hub/v1` (so the call can only go
//! to this machine), the request carries the run's bearer token and no `Origin` or
//! `Sec-Fetch-Site`, it has a 5 s limit and only the status line is read. The token, the address
//! and the body are never logged. The page never reaches this code.

use crate::media::BoxFut;
use bytes::Bytes;
use http_body_util::Full;
use hyper::header::{AUTHORIZATION, CONNECTION, CONTENT_TYPE, HOST};
use hyper::{Method, Request, StatusCode};
use hyper_util::rt::TokioIo;
use std::net::Ipv4Addr;
use std::time::Duration;
use tokio::net::TcpStream;

/// The whole request, connect to status, may take this long.
const TIMEOUT: Duration = Duration::from_secs(5);
const HUB_PATH: &str = "/hub/v1/self/update";

/// The seam to the hub. The real one is [`LoopbackHub`]; tests use a fake.
pub trait HubClient: Send + Sync {
    /// Asks HomeBase to stop the app and run the installer for `version`. `true` only for the
    /// answer 202; anything else (another status, a timeout, no connection) is `false`.
    fn request_update(&self, version: &str) -> BoxFut<'_, bool>;
}

/// The port of `http://127.0.0.1:<port>/hub/v1` (one optional trailing slash). Anything else, such
/// as another host, scheme, path, query, userinfo, a port with a sign or leading zero, or a port
/// outside 1 to 65535, is `None`.
pub fn parse_hub_url(url: &str) -> Option<u16> {
    let rest = url.strip_prefix("http://127.0.0.1:")?;
    let (port, path) = rest.split_once('/')?;
    if path != "hub/v1" && path != "hub/v1/" {
        return None;
    }
    if port.is_empty() || port.len() > 5 || port.starts_with('0') {
        return None;
    }
    if !port.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    port.parse::<u16>().ok().filter(|p| *p >= 1)
}

/// The version HomeBase accepts: digits and dots, 1 to 32 characters.
fn valid_version(version: &str) -> bool {
    (1..=32).contains(&version.len()) && version.bytes().all(|b| b.is_ascii_digit() || b == b'.')
}

/// The managed flag: HomeBase started this copy, set `HOMEBASE_DESKTOP_UPDATE` to exactly "1" and
/// gave a hub address and a valid token. Returns the hub's port. Any missing or bad piece means
/// "not managed" (today's behaviour).
pub fn managed_port(
    homebase: bool,
    desktop_update: Option<&str>,
    hub_url: Option<&str>,
    token: Option<&str>,
) -> Option<u16> {
    if !homebase || desktop_update != Some("1") || token.is_none() {
        return None;
    }
    hub_url.and_then(parse_hub_url)
}

/// A client for the hub on this machine.
pub struct LoopbackHub {
    port: u16,
    token: String,
    timeout: Duration,
}

impl LoopbackHub {
    pub fn new(port: u16, token: String) -> Self {
        Self {
            port,
            token,
            timeout: TIMEOUT,
        }
    }

    /// The status the hub answered, or `None`.
    async fn post(&self, version: &str) -> Option<StatusCode> {
        let stream = TcpStream::connect((Ipv4Addr::LOCALHOST, self.port))
            .await
            .ok()?;
        let (mut sender, conn) = hyper::client::conn::http1::handshake(TokioIo::new(stream))
            .await
            .ok()?;
        let driver = tokio::spawn(async move {
            let _ = conn.await;
        });
        let result = async {
            let mut auth =
                hyper::header::HeaderValue::from_str(&format!("Bearer {}", self.token)).ok()?;
            auth.set_sensitive(true);
            let body = serde_json::json!({ "version": version }).to_string();
            let request = Request::builder()
                .method(Method::POST)
                .uri(HUB_PATH)
                .header(HOST, format!("127.0.0.1:{}", self.port))
                .header(AUTHORIZATION, auth)
                .header(CONTENT_TYPE, "application/json")
                .header(CONNECTION, "close")
                .body(Full::new(Bytes::from(body)))
                .ok()?;
            // Only the status is read; the response body is dropped unread.
            sender.send_request(request).await.ok().map(|r| r.status())
        }
        .await;
        driver.abort();
        result
    }
}

impl HubClient for LoopbackHub {
    fn request_update(&self, version: &str) -> BoxFut<'_, bool> {
        let version = version.to_owned();
        Box::pin(async move {
            if !valid_version(&version) {
                return false;
            }
            let status = tokio::time::timeout(self.timeout, self.post(&version)).await;
            matches!(status, Ok(Some(StatusCode::ACCEPTED)))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    const TOKEN: &str = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ";

    #[test]
    fn the_hub_url_is_exactly_loopback_hub_v1() {
        assert_eq!(parse_hub_url("http://127.0.0.1:4300/hub/v1"), Some(4300));
        assert_eq!(parse_hub_url("http://127.0.0.1:4300/hub/v1/"), Some(4300));
        assert_eq!(parse_hub_url("http://127.0.0.1:1/hub/v1"), Some(1));
        assert_eq!(parse_hub_url("http://127.0.0.1:65535/hub/v1"), Some(65535));
        for bad in [
            "",
            "http://127.0.0.1/hub/v1",
            "http://127.0.0.1:/hub/v1",
            "http://127.0.0.1:0/hub/v1",
            "http://127.0.0.1:65536/hub/v1",
            "http://127.0.0.1:099/hub/v1",
            "http://127.0.0.1:+80/hub/v1",
            "http://127.0.0.1:80a/hub/v1",
            "http://127.0.0.1:4300/hub/v1//",
            "http://127.0.0.1:4300/hub/v1?x=1",
            "http://127.0.0.1:4300/hub/v1#x",
            "http://127.0.0.1:4300/hub/v2",
            "http://127.0.0.1:4300/hub",
            "http://127.0.0.1:4300/",
            "http://127.0.0.1:4300",
            "http://localhost:4300/hub/v1",
            "http://127.0.0.2:4300/hub/v1",
            "http://user@127.0.0.1:4300/hub/v1",
            "http://127.0.0.1:4300@evil.test/hub/v1",
            "https://127.0.0.1:4300/hub/v1",
            "HTTP://127.0.0.1:4300/hub/v1",
            " http://127.0.0.1:4300/hub/v1",
            "http://127.0.0.1:4300/hub/v1 ",
            "http://[::1]:4300/hub/v1",
            "http://example.com:4300/hub/v1",
        ] {
            assert_eq!(parse_hub_url(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn managed_needs_every_piece() {
        let url = Some("http://127.0.0.1:4300/hub/v1");
        let token = Some(TOKEN);
        assert_eq!(managed_port(true, Some("1"), url, token), Some(4300));
        assert_eq!(managed_port(false, Some("1"), url, token), None);
        for off in [
            None,
            Some("0"),
            Some("true"),
            Some(""),
            Some("11"),
            Some(" 1"),
        ] {
            assert_eq!(managed_port(true, off, url, token), None, "{off:?}");
        }
        assert_eq!(managed_port(true, Some("1"), None, token), None);
        assert_eq!(
            managed_port(true, Some("1"), Some("http://evil/"), token),
            None
        );
        assert_eq!(managed_port(true, Some("1"), url, None), None);
    }

    #[test]
    fn only_digits_and_dots_up_to_32_are_a_version() {
        assert!(valid_version("0.20.0"));
        assert!(valid_version(&"1".repeat(32)));
        for bad in [
            "",
            "v1.0.0",
            "1.0.0-rc.1",
            "1 .0",
            "1.0.0\n",
            "\"1\"",
            &"1".repeat(33),
        ] {
            assert!(!valid_version(bad), "{bad:?}");
        }
    }

    /// A hub on a free port that answers every request with `status` and sends back what it read.
    async fn fake_hub(status: &'static str) -> (u16, tokio::task::JoinHandle<String>) {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let task = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut seen = Vec::new();
            let mut buf = [0u8; 1024];
            // The request is small: read until the JSON body (ends in `}`) has arrived.
            loop {
                let n = socket.read(&mut buf).await.unwrap();
                seen.extend_from_slice(&buf[..n]);
                if n == 0 || seen.ends_with(b"}") {
                    break;
                }
            }
            let reply =
                format!("HTTP/1.1 {status}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n");
            socket.write_all(reply.as_bytes()).await.unwrap();
            String::from_utf8_lossy(&seen).into_owned()
        });
        (port, task)
    }

    #[tokio::test]
    async fn a_202_is_accepted_and_the_request_has_the_contract_shape() {
        let (port, task) = fake_hub("202 Accepted").await;
        let hub = LoopbackHub::new(port, TOKEN.to_owned());
        assert!(hub.request_update("0.21.0").await);
        let seen = task.await.unwrap();
        let lower = seen.to_ascii_lowercase();
        assert!(
            seen.starts_with("POST /hub/v1/self/update HTTP/1.1\r\n"),
            "{seen}"
        );
        assert!(lower.contains(&format!("host: 127.0.0.1:{port}\r\n")));
        assert!(lower.contains(&format!(
            "authorization: bearer {}\r\n",
            TOKEN.to_lowercase()
        )));
        assert!(lower.contains("content-type: application/json\r\n"));
        assert!(!lower.contains("origin:"));
        assert!(!lower.contains("sec-fetch-site:"));
        assert!(seen.ends_with("{\"version\":\"0.21.0\"}"), "{seen}");
    }

    #[tokio::test]
    async fn any_other_status_is_a_refusal() {
        for status in [
            "200 OK",
            "204 No Content",
            "401 Unauthorized",
            "409 Conflict",
            "500 Oops",
        ] {
            let (port, task) = fake_hub(status).await;
            let hub = LoopbackHub::new(port, TOKEN.to_owned());
            assert!(!hub.request_update("0.21.0").await, "{status}");
            task.await.unwrap();
        }
    }

    #[tokio::test]
    async fn no_listener_and_a_silent_hub_are_refusals() {
        // Nothing listens: bind a port, then free it.
        let port = {
            let l = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
            l.local_addr().unwrap().port()
        };
        let hub = LoopbackHub::new(port, TOKEN.to_owned());
        assert!(!hub.request_update("0.21.0").await);

        // A hub that accepts and never answers: the limit ends the wait.
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let _held = tokio::spawn(async move {
            let (socket, _) = listener.accept().await.unwrap();
            std::future::pending::<()>().await;
            drop(socket);
        });
        let mut hub = LoopbackHub::new(port, TOKEN.to_owned());
        hub.timeout = Duration::from_millis(200);
        assert!(!hub.request_update("0.21.0").await);
    }

    #[tokio::test]
    async fn a_bad_version_sends_nothing() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let hub = LoopbackHub::new(port, TOKEN.to_owned());
        assert!(!hub.request_update("1.0.0\"}").await);
        let accepted = tokio::time::timeout(Duration::from_millis(100), listener.accept()).await;
        assert!(accepted.is_err(), "no connection was made");
    }
}
