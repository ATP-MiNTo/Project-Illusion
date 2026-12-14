//! Runs a fixed macOS command without a shell. Used by the power reading (`pmset`) and by the
//! media control (`pgrep`, `osascript`). The program is always an absolute path from a constant,
//! the arguments come from constants too, and no request data ever reaches this function.

use std::io::Read;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const TIMEOUT: Duration = Duration::from_secs(4);
const MAX_OUTPUT: u64 = 256 * 1024;

/// Runs `file` with `args`, no shell. `None` on any failure, a non-zero exit or after 4 s. The
/// output is cut at 256 KiB. Blocks: call it from a blocking thread, never from an async worker.
pub fn run(file: &str, args: &[&str]) -> Option<String> {
    let mut child = Command::new(file)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let started = Instant::now();
    loop {
        match child.try_wait().ok()? {
            Some(status) if status.success() => break,
            Some(_) => return None,
            None if started.elapsed() > TIMEOUT => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
            None => std::thread::sleep(Duration::from_millis(20)),
        }
    }
    let mut out = String::new();
    child
        .stdout
        .take()?
        .take(MAX_OUTPUT)
        .read_to_string(&mut out)
        .ok()?;
    Some(out)
}
