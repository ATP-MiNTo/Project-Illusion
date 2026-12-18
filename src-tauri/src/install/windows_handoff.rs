//! The Windows hand-off: start the verified NSIS installer and let the process end.
//!
//! The installer is written to `<app data>/update/install.exe` (temp file, then rename), closed,
//! and opened again read-only with a share mode that allows only reading. While that handle is
//! held nobody can write, truncate or delete the file, and the signature is checked again on the
//! bytes read back from that handle, so the file that runs is the file that was checked. The
//! process is made with `CreateProcessW`: the absolute path as the application name, the command
//! line `"<path>" /P /UPDATE` (passive install, an update; no `/R`, no `/ARGS`), no shell, no
//! inherited handles, a working directory of the update folder and an environment built from a
//! fixed allow-list (never any `HOMEBASE*` value). The handle is released after `CreateProcessW`
//! returns. The installer restarts nothing: HomeBase starts the app when install mode has ended
//! and the installer is gone.

/// The variables the installer gets, and nothing else. Names compare without regard to case.
const ENV_ALLOW: &[&str] = &[
    "SystemRoot",
    "SystemDrive",
    "windir",
    "TEMP",
    "TMP",
    "USERPROFILE",
    "LOCALAPPDATA",
    "APPDATA",
    "HOMEDRIVE",
    "HOMEPATH",
    "USERNAME",
    "PATH",
    "PATHEXT",
    "ComSpec",
    "ProgramFiles",
    "ProgramFiles(x86)",
    "ProgramData",
    "PUBLIC",
    "OS",
    "PROCESSOR_ARCHITECTURE",
    "NUMBER_OF_PROCESSORS",
];

/// The installer's command line: the quoted path, then the fixed arguments.
fn command_line(path: &str) -> String {
    format!("\"{path}\" /P /UPDATE")
}

/// The UTF-16 environment block of the installer: `NAME=value` entries, each ended by a NUL, in
/// case-insensitive name order, then one more NUL. Only allow-listed names, once each; an empty
/// environment is two NULs.
fn environment_block(vars: impl IntoIterator<Item = (String, String)>) -> Vec<u16> {
    let mut kept: Vec<(String, String)> = vars
        .into_iter()
        .filter(|(name, _)| {
            !name.to_ascii_uppercase().starts_with("HOMEBASE")
                && ENV_ALLOW.iter().any(|a| a.eq_ignore_ascii_case(name))
        })
        .collect();
    kept.sort_by_key(|(name, _)| name.to_ascii_uppercase());
    kept.dedup_by_key(|(name, _)| name.to_ascii_uppercase());
    let mut block: Vec<u16> = Vec::new();
    for (name, value) in kept {
        block.extend(format!("{name}={value}").encode_utf16());
        block.push(0);
    }
    if block.is_empty() {
        block.push(0);
    }
    block.push(0);
    block
}

#[cfg(windows)]
pub fn start_installer(
    dir: &std::path::Path,
    bytes: &[u8],
    verify: &dyn Fn(&[u8]) -> bool,
) -> bool {
    use crate::update::store::{self, INSTALL_EXE, MAX_PENDING_BYTES};
    use std::io::Read;
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::fs::OpenOptionsExt;
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        CreateProcessW, CREATE_UNICODE_ENVIRONMENT, PROCESS_INFORMATION, STARTUPINFOW,
    };

    /// Only reading is shared: no writer, and no delete or rename, while the handle is open.
    const FILE_SHARE_READ: u32 = 1;

    if !dir.is_absolute() || !store::write_atomic(dir, INSTALL_EXE, bytes) {
        return false;
    }
    let path = dir.join(INSTALL_EXE);
    let Some(path_text) = path.to_str().filter(|p| !p.contains('"')) else {
        return false;
    };
    let Ok(held) = std::fs::OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .open(&path)
    else {
        return false;
    };
    // The file that runs is the file checked: read it back from the handle that is held.
    let mut back = Vec::with_capacity(bytes.len());
    if (&held)
        .take(MAX_PENDING_BYTES + 1)
        .read_to_end(&mut back)
        .is_err()
        || back.len() != bytes.len()
        || !verify(&back)
    {
        return false;
    }
    drop(back);

    let wide = |text: &str| -> Vec<u16> { text.encode_utf16().chain(Some(0)).collect() };
    let application = wide(path_text);
    // CreateProcessW may write to the command line buffer, so it is its own mutable copy.
    let mut command = wide(&command_line(path_text));
    let current_dir: Vec<u16> = dir.as_os_str().encode_wide().chain(Some(0)).collect();
    let env = environment_block(
        std::env::vars_os()
            .filter_map(|(k, v)| Some((k.into_string().ok()?, v.into_string().ok()?))),
    );
    let startup = STARTUPINFOW {
        cb: std::mem::size_of::<STARTUPINFOW>() as u32,
        ..Default::default()
    };
    let mut info = PROCESS_INFORMATION::default();
    // SAFETY: every pointer is to a NUL-terminated UTF-16 buffer (or a plain struct) that lives
    // until the call returns; the environment block ends with the extra NUL it needs and is
    // flagged as Unicode; handles are not inherited; nothing is shared with the new process.
    let started = unsafe {
        CreateProcessW(
            PCWSTR(application.as_ptr()),
            Some(PWSTR(command.as_mut_ptr())),
            None,
            None,
            false,
            CREATE_UNICODE_ENVIRONMENT,
            Some(env.as_ptr().cast()),
            PCWSTR(current_dir.as_ptr()),
            &startup,
            &mut info,
        )
    };
    if started.is_err() {
        return false;
    }
    // SAFETY: both handles were just returned by CreateProcessW and are closed once, here.
    unsafe {
        let _ = CloseHandle(info.hProcess);
        let _ = CloseHandle(info.hThread);
    }
    // Only now can the file change again (the installer holds its own image of it).
    drop(held);
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vars(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    fn decode(block: &[u16]) -> Vec<String> {
        String::from_utf16(block)
            .unwrap()
            .split('\0')
            .map(str::to_owned)
            .collect()
    }

    #[test]
    fn the_command_line_is_the_quoted_path_and_two_fixed_arguments() {
        assert_eq!(
            command_line(r"C:\Users\a b\AppData\Roaming\com.atpminto.illusion\update\install.exe"),
            r#""C:\Users\a b\AppData\Roaming\com.atpminto.illusion\update\install.exe" /P /UPDATE"#
        );
    }

    #[test]
    fn only_allow_listed_names_pass_and_never_homebase() {
        let block = environment_block(vars(&[
            ("HOMEBASE", "1"),
            ("HOMEBASE_HUB_TOKEN", "secret"),
            ("HOMEBASE_HUB_URL", "http://127.0.0.1:4300/hub/v1"),
            ("HOMEBASE_DESKTOP_UPDATE", "1"),
            ("homebase_x", "1"),
            ("SECRET", "x"),
            ("RUST_LOG", "debug"),
            ("Path", r"C:\Windows"),
            ("TEMP", r"C:\T"),
            ("ProgramFiles(x86)", r"C:\PF86"),
            ("systemroot", r"C:\Windows"),
        ]));
        assert_eq!(
            decode(&block),
            [
                r"Path=C:\Windows",
                r"ProgramFiles(x86)=C:\PF86",
                r"systemroot=C:\Windows",
                r"TEMP=C:\T",
                "",
                ""
            ]
        );
        let text = String::from_utf16(&block).unwrap();
        assert!(!text.to_ascii_uppercase().contains("HOMEBASE"));
        assert!(!text.contains("secret"));
    }

    #[test]
    fn the_block_is_sorted_without_case_and_has_no_repeats() {
        let block = environment_block(vars(&[
            ("USERNAME", "u"),
            ("APPDATA", "a"),
            ("Appdata", "dup"),
            ("OS", "Windows_NT"),
        ]));
        let names: Vec<String> = decode(&block)
            .iter()
            .filter(|e| !e.is_empty())
            .map(|e| e.split('=').next().unwrap().to_ascii_uppercase())
            .collect();
        assert_eq!(names, ["APPDATA", "OS", "USERNAME"]);
    }

    #[test]
    fn an_empty_environment_is_two_nuls() {
        assert_eq!(environment_block(vars(&[("SECRET", "x")])), [0, 0]);
        assert_eq!(environment_block(Vec::new()), [0, 0]);
    }
}
