//! The macOS install: the saved `.app.tar.gz` is extracted next to the installed bundle (so the
//! same volume) and swapped in with two renames. The plugin's own installer cannot be used here
//! because it needs a network check first; install mode has none.
//!
//! The archive is already verified against the updater key, and is still treated as hostile:
//! every entry is checked before anything is written. An entry must be a regular file, a
//! directory or a symlink (no hard links, devices or fifos), sit under one top-level `<name>.app`
//! with plain names (no absolute path, no `..`), carry no setuid, setgid or sticky bit, and not
//! lie below an earlier symlink. A symlink must be relative, may start with `..` steps but never
//! use `..` after a name, and must stay inside the bundle. The total unpacked size (1 GiB) and the
//! entry count (100,000) are bounded.
//!
//! Failure never leaves the installed app broken: the old bundle is renamed to a backup, the new
//! one is renamed into place, and if the second rename fails the backup is put back. Not being
//! allowed to write next to the bundle is a plain failure (no prompt).

use std::collections::HashSet;
use std::ffi::OsString;
use std::fs;
use std::io::{self, Read};
use std::path::{Component, Path, PathBuf};
use tar::EntryType;

/// The most the archive may unpack to (1 GiB).
pub const MAX_TOTAL_BYTES: u64 = 1024 * 1024 * 1024;
/// The most entries the archive may hold.
pub const MAX_ENTRIES: usize = 100_000;
/// The most the decompressor may produce: the unpacked size plus tar headers and padding.
const MAX_STREAM_BYTES: u64 = MAX_TOTAL_BYTES + 512 * (MAX_ENTRIES as u64) * 3;

/// The installed bundle of the executable `exe`: `…/X.app/Contents/MacOS/<bin>` gives `…/X.app`.
pub fn bundle_from_exe(exe: &Path) -> Option<PathBuf> {
    let bundle = exe.ancestors().nth(3)?;
    let is_app = bundle.extension().is_some_and(|e| e == "app");
    let in_place =
        exe.parent()?.file_name()? == "MacOS" && exe.parent()?.parent()?.file_name()? == "Contents";
    (is_app && in_place).then(|| bundle.to_path_buf())
}

/// Checks the entries of one archive, one at a time, in order.
#[derive(Default)]
pub struct Validator {
    top: Option<OsString>,
    symlinks: HashSet<PathBuf>,
    total: u64,
    count: usize,
}

/// The parts of a path that name things, or `None` if it holds anything else (`..`, a root, a
/// drive). A `.` is dropped.
fn plain_parts(path: &Path) -> Option<Vec<OsString>> {
    let mut parts = Vec::new();
    for c in path.components() {
        match c {
            Component::Normal(n) => parts.push(n.to_owned()),
            Component::CurDir => {}
            _ => return None,
        }
    }
    Some(parts)
}

impl Validator {
    /// The top-level `<name>.app` the entries sit under, once one was seen.
    pub fn top(&self) -> Option<&OsString> {
        self.top.as_ref()
    }

    /// Accepts or refuses one entry. `link` is the target of a symlink.
    pub fn check(
        &mut self,
        path: &Path,
        kind: EntryType,
        size: u64,
        mode: u32,
        link: Option<&Path>,
    ) -> Result<(), &'static str> {
        self.count += 1;
        if self.count > MAX_ENTRIES {
            return Err("too many entries");
        }
        let parts = plain_parts(path).ok_or("unsafe path")?;
        if parts.is_empty() {
            // The archive's own "./" entry.
            return if kind.is_dir() {
                Ok(())
            } else {
                Err("unsafe path")
            };
        }
        let first = &parts[0];
        match &self.top {
            None => {
                let name = first.to_str().ok_or("bad name")?;
                if name.len() <= 4 || !name.ends_with(".app") || name.chars().any(char::is_control)
                {
                    return Err("not a single .app");
                }
                self.top = Some(first.clone());
            }
            Some(top) if top != first => return Err("more than one top-level entry"),
            Some(_) => {}
        }
        if mode & 0o7000 != 0 {
            return Err("special permission bits");
        }
        // Nothing may be written through a symlink an earlier entry made.
        let mut prefix = PathBuf::new();
        for part in &parts {
            prefix.push(part);
            if self.symlinks.contains(&prefix) {
                return Err("entry below a symlink");
            }
        }
        if parts.len() == 1 && !kind.is_dir() {
            return Err("the .app is not a folder");
        }
        if kind.is_file() {
            self.total = self.total.saturating_add(size);
            if self.total > MAX_TOTAL_BYTES {
                return Err("too large");
            }
        } else if kind.is_symlink() {
            check_symlink(parts.len(), link.ok_or("symlink without a target")?)?;
            self.symlinks.insert(parts.iter().collect());
        } else if !kind.is_dir() {
            return Err("unsupported entry type");
        }
        Ok(())
    }
}

/// A symlink at `depth` path parts (the `.app` itself is part 1) must be relative, take `..`
/// steps only first, and end up inside the `.app`.
fn check_symlink(depth: usize, target: &Path) -> Result<(), &'static str> {
    let mut ups = 0usize;
    let mut names = 0usize;
    for c in target.components() {
        match c {
            Component::ParentDir if names == 0 => ups += 1,
            Component::Normal(_) => names += 1,
            Component::CurDir => {}
            _ => return Err("unsafe symlink"),
        }
    }
    if names == 0 && ups == 0 {
        return Err("unsafe symlink");
    }
    // The link sits in a folder `depth - 1` parts deep; the `.app` folder is at depth 1.
    if ups > depth - 2 {
        return Err("symlink leaves the bundle");
    }
    Ok(())
}

/// Unpacks the gzip-compressed tar `archive` into the existing folder `dest` and returns the path
/// of the `.app` folder it made. Every entry is checked first (see the module notes).
pub fn extract(archive: &[u8], dest: &Path) -> io::Result<PathBuf> {
    let bad = |why: &str| io::Error::new(io::ErrorKind::InvalidData, why.to_owned());
    let stream = flate2::read::GzDecoder::new(archive).take(MAX_STREAM_BYTES);
    let mut tar = tar::Archive::new(stream);
    tar.set_preserve_permissions(true);
    tar.set_unpack_xattrs(false);
    let mut validator = Validator::default();
    for entry in tar.entries()? {
        let mut entry = entry?;
        let path = entry.path()?.into_owned();
        let link = entry.link_name()?.map(|l| l.into_owned());
        let header = entry.header();
        validator
            .check(
                &path,
                header.entry_type(),
                header.size()?,
                header.mode()?,
                link.as_deref(),
            )
            .map_err(bad)?;
        if !entry.unpack_in(dest)? {
            return Err(bad("entry skipped as unsafe"));
        }
    }
    let top = validator.top().ok_or_else(|| bad("empty archive"))?;
    let app = dest.join(top);
    if !app.join("Contents").is_dir() {
        return Err(bad("not an app bundle"));
    }
    Ok(app)
}

/// Replaces the folder `bundle` with the folder `new` (on the same volume): the old one is
/// renamed to a backup next to it, the new one renamed into place, then the backup is removed.
/// If the second rename fails the backup is put back and the error returned.
pub fn swap(bundle: &Path, new: &Path) -> io::Result<()> {
    let parent = bundle
        .parent()
        .ok_or_else(|| io::Error::from(io::ErrorKind::InvalidInput))?;
    let name = bundle
        .file_name()
        .ok_or_else(|| io::Error::from(io::ErrorKind::InvalidInput))?;
    let mut backup_name = OsString::from(".");
    backup_name.push(name);
    backup_name.push(format!(".old-{}", std::process::id()));
    let backup = parent.join(backup_name);
    let _ = fs::remove_dir_all(&backup);
    fs::rename(bundle, &backup)?;
    if let Err(e) = fs::rename(new, bundle) {
        // Put the old app back; if even that fails the error below still says the install failed.
        let _ = fs::rename(&backup, bundle);
        return Err(e);
    }
    let _ = fs::remove_dir_all(&backup);
    Ok(())
}

/// Installs `archive` over the installed `bundle`: extract next to it, swap, clean up.
pub fn install_archive(archive: &[u8], bundle: &Path) -> io::Result<()> {
    let parent = bundle
        .parent()
        .ok_or_else(|| io::Error::from(io::ErrorKind::InvalidInput))?;
    let staging = parent.join(format!(".illusion-update-{}", std::process::id()));
    let _ = fs::remove_dir_all(&staging);
    fs::create_dir(&staging)?;
    let result = extract(archive, &staging).and_then(|new| swap(bundle, &new));
    let _ = fs::remove_dir_all(&staging);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::update::store::tests::TempDir;
    use std::io::Write;

    fn check(v: &mut Validator, path: &str, kind: EntryType) -> Result<(), &'static str> {
        v.check(Path::new(path), kind, 1, 0o644, None)
    }

    fn link(v: &mut Validator, path: &str, target: &str) -> Result<(), &'static str> {
        v.check(
            Path::new(path),
            EntryType::Symlink,
            0,
            0o755,
            Some(Path::new(target)),
        )
    }

    #[test]
    fn the_bundle_comes_from_the_executable_path() {
        let exe = Path::new("/Applications/Project Illusion.app/Contents/MacOS/Project Illusion");
        assert_eq!(
            bundle_from_exe(exe),
            Some(PathBuf::from("/Applications/Project Illusion.app"))
        );
        for bad in [
            "/usr/bin/tool",
            "/Applications/X.app/Contents/Other/bin",
            "/Applications/X.app/Contents/MacOS",
            "/Applications/X/Contents/MacOS/bin",
            "/x/Contents/MacOS/bin",
            "bin",
        ] {
            assert_eq!(bundle_from_exe(Path::new(bad)), None, "{bad}");
        }
    }

    #[test]
    fn plain_entries_under_one_app_are_accepted() {
        let mut v = Validator::default();
        assert_eq!(check(&mut v, "./", EntryType::Directory), Ok(()));
        assert_eq!(check(&mut v, "My App.app/", EntryType::Directory), Ok(()));
        assert_eq!(
            check(&mut v, "./My App.app/Contents", EntryType::Directory),
            Ok(())
        );
        assert_eq!(
            check(&mut v, "My App.app/Contents/Info.plist", EntryType::Regular),
            Ok(())
        );
        assert_eq!(v.top().and_then(|t| t.to_str()), Some("My App.app"));
    }

    #[test]
    fn unsafe_paths_and_tops_are_refused() {
        for path in [
            "/etc/passwd",
            "../X.app/a",
            "X.app/../../a",
            "X.app/Contents/../../a",
            "C:/X.app/a",
        ] {
            let mut v = Validator::default();
            assert!(check(&mut v, path, EntryType::Regular).is_err(), "{path}");
        }
        // The first entry fixes the top; it must be one `.app`.
        for path in ["README", "X.apps/a", ".app/a", "X.app"] {
            let mut v = Validator::default();
            assert!(check(&mut v, path, EntryType::Regular).is_err(), "{path}");
        }
        let mut v = Validator::default();
        check(&mut v, "X.app/", EntryType::Directory).unwrap();
        assert!(
            check(&mut v, "Y.app/a", EntryType::Regular).is_err(),
            "second top"
        );
        assert!(check(&mut v, "evil", EntryType::Regular).is_err());
        assert!(check(&mut Validator::default(), "./x", EntryType::Regular).is_err());
    }

    #[test]
    fn only_files_folders_and_symlinks_without_special_bits() {
        for kind in [
            EntryType::Link,
            EntryType::Char,
            EntryType::Block,
            EntryType::Fifo,
            EntryType::GNUSparse,
        ] {
            let mut v = Validator::default();
            assert!(check(&mut v, "X.app/a", kind).is_err(), "{kind:?}");
        }
        for mode in [0o4755, 0o2755, 0o1755] {
            let mut v = Validator::default();
            assert!(v
                .check(Path::new("X.app/a"), EntryType::Regular, 1, mode, None)
                .is_err());
        }
        let mut v = Validator::default();
        assert!(v
            .check(Path::new("X.app/a"), EntryType::Regular, 1, 0o755, None)
            .is_ok());
    }

    #[test]
    fn symlinks_must_be_relative_and_stay_inside() {
        let mut v = Validator::default();
        check(&mut v, "X.app/", EntryType::Directory).unwrap();
        // Typical framework links.
        assert_eq!(
            link(&mut v, "X.app/Contents/F.framework/Versions/Current", "A"),
            Ok(())
        );
        assert_eq!(
            link(&mut v, "X.app/Contents/F.framework/F", "Versions/Current/F"),
            Ok(())
        );
        assert_eq!(
            link(&mut v, "X.app/Contents/F.framework/Up", "../.."),
            Ok(()),
            "to the .app"
        );
        assert_eq!(
            link(&mut v, "X.app/Contents/Frameworks/L", "../Resources/L"),
            Ok(())
        );
        for (path, target) in [
            ("X.app/l1", "/etc"),
            ("X.app/l2", ".."),
            ("X.app/Contents/l3", "../.."),
            ("X.app/Contents/l4", "../../x"),
            ("X.app/Contents/l5", "a/../../.."),
            ("X.app/Contents/l6", "a/.."),
            ("X.app/Contents/l7", ""),
            ("X.app/Contents/l8", "."),
        ] {
            assert!(link(&mut v, path, target).is_err(), "{path} -> {target}");
        }
        assert!(
            v.check(Path::new("X.app/n"), EntryType::Symlink, 0, 0o755, None)
                .is_err(),
            "no target"
        );
    }

    #[test]
    fn nothing_is_written_through_or_over_a_symlink() {
        let mut v = Validator::default();
        check(&mut v, "X.app/", EntryType::Directory).unwrap();
        link(&mut v, "X.app/d", "Contents").unwrap();
        assert!(check(&mut v, "X.app/d/x", EntryType::Regular).is_err());
        assert!(
            check(&mut v, "X.app/d", EntryType::Directory).is_err(),
            "same name again"
        );
        assert!(
            check(&mut v, "X.app/dd/x", EntryType::Regular).is_ok(),
            "another name"
        );
    }

    #[test]
    fn size_and_count_are_bounded() {
        let mut v = Validator::default();
        assert!(v
            .check(
                Path::new("X.app/a"),
                EntryType::Regular,
                MAX_TOTAL_BYTES,
                0o644,
                None
            )
            .is_ok());
        assert!(v
            .check(Path::new("X.app/b"), EntryType::Regular, 1, 0o644, None)
            .is_err());
        let mut v = Validator::default();
        v.check(Path::new("X.app/"), EntryType::Directory, 0, 0o755, None)
            .unwrap();
        v.count = MAX_ENTRIES - 1;
        assert!(check(&mut v, "X.app/a", EntryType::Directory).is_ok());
        assert_eq!(
            check(&mut v, "X.app/b", EntryType::Directory),
            Err("too many entries")
        );
    }

    /// A gzip tar with the given entries: (path, content or link target, kind).
    fn archive(entries: &[(&str, &str, EntryType)]) -> Vec<u8> {
        let mut tar = tar::Builder::new(Vec::new());
        for (path, data, kind) in entries {
            let mut h = tar::Header::new_gnu();
            h.set_entry_type(*kind);
            h.set_mode(if kind.is_dir() { 0o755 } else { 0o644 });
            h.set_size(if kind.is_file() { data.len() as u64 } else { 0 });
            if kind.is_symlink() {
                h.set_link_name(data).unwrap();
            }
            // `set_path` refuses unsafe paths, so the raw name field is written for those.
            let raw = &mut h.as_old_mut().name;
            raw.fill(0);
            raw[..path.len()].copy_from_slice(path.as_bytes());
            h.set_cksum();
            let body = if kind.is_file() {
                data.as_bytes()
            } else {
                &[][..]
            };
            tar.append(&h, body).unwrap();
        }
        let raw = tar.into_inner().unwrap();
        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        gz.write_all(&raw).unwrap();
        gz.finish().unwrap()
    }

    fn app_entries() -> Vec<(&'static str, &'static str, EntryType)> {
        vec![
            ("X.app/", "", EntryType::Directory),
            ("X.app/Contents/", "", EntryType::Directory),
            ("X.app/Contents/Info.plist", "plist", EntryType::Regular),
            ("X.app/Contents/Current", "Info.plist", EntryType::Symlink),
        ]
    }

    #[test]
    fn a_good_archive_unpacks_with_its_symlink() {
        let t = TempDir::new();
        fs::create_dir_all(&t.0).unwrap();
        let app = extract(&archive(&app_entries()), &t.0).unwrap();
        assert_eq!(app, t.0.join("X.app"));
        assert_eq!(
            fs::read_to_string(app.join("Contents/Info.plist")).unwrap(),
            "plist"
        );
        assert_eq!(
            fs::read_link(app.join("Contents/Current")).unwrap(),
            PathBuf::from("Info.plist")
        );
    }

    #[test]
    fn a_hostile_archive_writes_nothing_outside_and_is_refused() {
        for bad in [
            ("X.app/../escape", "x", EntryType::Regular),
            ("/abs/escape", "x", EntryType::Regular),
            ("Y.app/a", "x", EntryType::Regular),
            ("X.app/Contents/out", "/etc/passwd", EntryType::Symlink),
            ("X.app/Contents/out", "../../../etc", EntryType::Symlink),
            ("X.app/Contents/hard", "Info.plist", EntryType::Link),
        ] {
            let t = TempDir::new();
            fs::create_dir_all(&t.0).unwrap();
            let dest = t.0.join("dest");
            fs::create_dir_all(&dest).unwrap();
            let mut entries = app_entries();
            entries.push(bad);
            assert!(extract(&archive(&entries), &dest).is_err(), "{bad:?}");
            assert!(!t.0.join("escape").exists());
        }
    }

    #[test]
    fn archives_that_are_not_an_app_or_not_gzip_are_refused() {
        let t = TempDir::new();
        fs::create_dir_all(&t.0).unwrap();
        assert!(extract(b"not gzip", &t.0).is_err());
        assert!(extract(&archive(&[]), &t.0).is_err(), "empty");
        let no_contents = archive(&[("X.app/", "", EntryType::Directory)]);
        assert!(extract(&no_contents, &t.0).is_err());
    }

    #[test]
    fn the_swap_replaces_the_bundle_and_removes_the_backup() {
        let t = TempDir::new();
        let (old, new) = (t.0.join("X.app"), t.0.join("stage/X.app"));
        fs::create_dir_all(old.join("Contents")).unwrap();
        fs::write(old.join("Contents/v"), "old").unwrap();
        fs::create_dir_all(new.join("Contents")).unwrap();
        fs::write(new.join("Contents/v"), "new").unwrap();
        swap(&old, &new).unwrap();
        assert_eq!(fs::read_to_string(old.join("Contents/v")).unwrap(), "new");
        assert!(!new.exists());
        let leftovers: Vec<_> = fs::read_dir(&t.0)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert!(
            leftovers.iter().all(|n| !n.contains(".old-")),
            "{leftovers:?}"
        );
    }

    #[test]
    fn a_failed_swap_restores_the_old_bundle() {
        let t = TempDir::new();
        let old = t.0.join("X.app");
        fs::create_dir_all(old.join("Contents")).unwrap();
        fs::write(old.join("Contents/v"), "old").unwrap();
        // The new bundle does not exist, so the second rename fails.
        assert!(swap(&old, &t.0.join("missing/X.app")).is_err());
        assert_eq!(fs::read_to_string(old.join("Contents/v")).unwrap(), "old");
        // A bundle that does not exist cannot be swapped either.
        assert!(swap(&t.0.join("Nope.app"), &old).is_err());
    }

    #[test]
    fn install_archive_swaps_and_cleans_up_and_a_bad_archive_changes_nothing() {
        let t = TempDir::new();
        let bundle = t.0.join("X.app");
        fs::create_dir_all(bundle.join("Contents")).unwrap();
        fs::write(bundle.join("Contents/Info.plist"), "old").unwrap();

        assert!(install_archive(b"junk", &bundle).is_err());
        assert_eq!(
            fs::read_to_string(bundle.join("Contents/Info.plist")).unwrap(),
            "old"
        );

        install_archive(&archive(&app_entries()), &bundle).unwrap();
        assert_eq!(
            fs::read_to_string(bundle.join("Contents/Info.plist")).unwrap(),
            "plist"
        );
        let names: Vec<_> = fs::read_dir(&t.0)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, ["X.app"], "no staging folder or backup left");
    }
}
