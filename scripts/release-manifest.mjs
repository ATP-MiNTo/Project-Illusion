// Builds what a release needs from the two desktop bundles: the updater manifest `latest.json`,
// the files to upload (spaces in names replaced, because GitHub rewrites them) and the release
// notes. Node only, no dependencies. Used by the `release` job of `.github/workflows/desktop.yml`:
//
//   node scripts/release-manifest.mjs --tag v0.15.0 --windows <dir> --macos <dir> \
//        --out <dir> --notes <file>
//
// The functions are exported so they can be checked on their own.
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
export const REPO = 'ATP-MiNTo/Project-Illusion';
/** How many CHANGELOG entries `notes` carries. */
export const NOTES_ENTRIES = 30;
const SEMVER = /^\d+\.\d+\.\d+$/;
const ENTRY = /^## \[(\d+\.\d+\.\d+)\] - \d{4}-\d{2}-\d{2}$/;

/** The CHANGELOG entries as `{ version, text }`, newest first, each as its raw markdown. */
export function changelogEntries(changelog) {
  const entries = [];
  let current = null;
  for (const line of changelog.split(/\r?\n/)) {
    if (line.startsWith('## ')) {
      current = null;
      const m = ENTRY.exec(line);
      if (m) {
        current = { version: m[1], lines: [line] };
        entries.push(current);
      }
    } else if (current) {
      current.lines.push(line);
    }
  }
  return entries.map((e) => ({ version: e.version, text: e.lines.join('\n').trimEnd() }));
}

/** The newest `count` entries joined, as the manifest `notes`. */
export function notesFor(changelog, count = NOTES_ENTRIES) {
  return `${changelogEntries(changelog)
    .slice(0, count)
    .map((e) => e.text)
    .join('\n\n')}\n`;
}

/** One entry, as the release notes. Throws when the changelog has none for the version. */
export function releaseNotesFor(changelog, version) {
  const entry = changelogEntries(changelog).find((e) => e.version === version);
  if (!entry) throw new Error(`CHANGELOG.md has no entry for ${version}.`);
  return `${entry.text}\n`;
}

/** The version of a `vX.Y.Z` tag. Throws unless it is that and equals `VERSION`. */
export function versionOfTag(tag, version) {
  const m = /^v(\d+\.\d+\.\d+)$/.exec(tag);
  if (!m || !SEMVER.test(version)) throw new Error(`The tag "${tag}" is not vX.Y.Z.`);
  if (m[1] !== version) throw new Error(`The tag ${tag} does not equal VERSION ${version}.`);
  return version;
}

/** The name an asset is uploaded under. GitHub turns spaces into dots, so spaces become dashes. */
export function assetName(name) {
  return name.replaceAll(/\s+/g, '-');
}

/** The download address of an uploaded asset. */
export function assetUrl(tag, name) {
  return `https://github.com/${REPO}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(assetName(name))}`;
}

/** Every file below `dir`, as full paths. */
export function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else out.push(path);
  }
  return out;
}

/** The one file whose name matches `pattern`. Throws when there is none or more than one. */
export function only(files, pattern, what) {
  const found = files.filter((f) => pattern.test(basename(f)));
  if (found.length !== 1) throw new Error(`Expected one ${what}, found ${String(found.length)}.`);
  return found[0];
}

/** The manifest the updater reads. `platforms` maps a target to `{ signature, url }`. */
export function buildManifest({ version, notes, pubDate, platforms }) {
  return { version, notes, pub_date: pubDate, platforms };
}

function platform(tag, files, installer, what) {
  const file = only(files, installer, what);
  const sig = `${file}.sig`;
  if (!files.includes(sig)) throw new Error(`${basename(file)} has no .sig next to it.`);
  const signature = readFileSync(sig, 'utf8').trim();
  if (!signature) throw new Error(`${basename(sig)} is empty.`);
  return { signature, url: assetUrl(tag, basename(file)) };
}

/** Files that are uploaded as they are: the installers, the updater archive and the signatures. */
const UPLOAD = /\.(dmg|msi|exe|sig)$|\.app\.tar\.gz$/;

export function run({ tag, windows, macos, out, notes, now = new Date() }) {
  const version = versionOfTag(tag, readFileSync(join(root, 'VERSION'), 'utf8').trim());
  const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
  // Everything that can fail is read before the first file is written.
  const releaseNotes = releaseNotesFor(changelog, version);
  const winFiles = walk(windows);
  const macFiles = walk(macos);
  const platforms = {
    'darwin-aarch64': platform(tag, macFiles, /\.app\.tar\.gz$/, 'macOS .app.tar.gz'),
    'windows-x86_64': platform(tag, winFiles, /-setup\.exe$/, 'Windows -setup.exe'),
  };
  mkdirSync(out, { recursive: true });
  const names = new Set();
  for (const file of [...macFiles, ...winFiles].filter((f) => UPLOAD.test(basename(f)))) {
    const name = assetName(basename(file));
    if (names.has(name)) throw new Error(`Two files would be uploaded as ${name}.`);
    names.add(name);
    copyFileSync(file, join(out, name));
  }
  const manifest = buildManifest({
    version,
    notes: notesFor(changelog),
    pubDate: now.toISOString(),
    platforms,
  });
  writeFileSync(join(out, 'latest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(notes, releaseNotes);
  return { version, assets: [...names, 'latest.json'] };
}

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  const value = i === -1 ? undefined : process.argv[i + 1];
  if (!value) throw new Error(`--${name} is required.`);
  return value;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = run({
      tag: arg('tag'),
      windows: arg('windows'),
      macos: arg('macos'),
      out: arg('out'),
      notes: arg('notes'),
    });
    console.log(`release-manifest: ${result.version}, ${String(result.assets.length)} files.`);
  } catch (error) {
    console.error(`release-manifest failed: ${error instanceof Error ? error.message : 'error'}`);
    process.exit(1);
  }
}
