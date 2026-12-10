import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import { release } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SWIFTC, XCODE_SELECT } from '../bin-paths.ts';
import { run } from '../exec.ts';
import type { LaunchSpec } from './capture.ts';
import { AUDIO_OK, unavailable } from './types.ts';
import type { AudioAvailability, AudioReason } from './types.ts';

/** The shipped Swift source. It is the only code ever compiled, and no binary ships. */
const SOURCE_PATH = fileURLToPath(new URL('../../scripts/audio-tap.swift', import.meta.url));
/** `<repo>/.start-cache/audio-tap`, which is ignored by git. */
const CACHE_ROOT = fileURLToPath(new URL('../../../../.start-cache/audio-tap/', import.meta.url));
const COMPILE_TIMEOUT_MS = 120_000;

/** Core Audio process taps need macOS 14.2, which is Darwin 23.2. */
export function supportsProcessTaps(darwinRelease: string): boolean {
  const [major = 0, minor = 0] = darwinRelease.split('.').map((part) => Number.parseInt(part, 10));
  return major > 23 || (major === 23 && minor >= 2);
}

/** A cheap check that starts no capture and compiles nothing. */
export async function probeMac(): Promise<AudioAvailability> {
  if (!supportsProcessTaps(release())) return unavailable('unsupported');
  // /usr/bin/swiftc exists even without the tools, and running it then opens an installer
  // dialog. So ask xcode-select first.
  const path = await run(XCODE_SELECT, ['-p']);
  return path === null ? unavailable('needs-swiftc') : AUDIO_OK;
}

/** A directory or file this user owns, that is what it should be, and nobody else can write. */
function trusted(stat: Stats, kind: 'dir' | 'file'): boolean {
  const owner = process.getuid?.();
  return (
    (kind === 'dir' ? stat.isDirectory() : stat.isFile()) &&
    !stat.isSymbolicLink() &&
    owner !== undefined &&
    stat.uid === owner &&
    (stat.mode & 0o022) === 0
  );
}

async function check(path: string, kind: 'dir' | 'file'): Promise<boolean> {
  try {
    return trusted(await lstat(path), kind);
  } catch {
    return false;
  }
}

function compile(source: string, out: string): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(
      SWIFTC,
      ['-O', '-o', out, source],
      { timeout: COMPILE_TIMEOUT_MS, maxBuffer: 1024 * 1024, encoding: 'utf8' },
      (error) => {
        resolve(error === null);
      },
    );
  });
}

let compiling: Promise<LaunchSpec | AudioReason> | null = null;

async function prepare(): Promise<LaunchSpec | AudioReason> {
  let source: Buffer;
  try {
    source = await readFile(SOURCE_PATH);
  } catch {
    return 'unsupported';
  }
  // The folder is named after the hash of the source just read, so a binary is only ever run from
  // the folder of exactly this source. The compiler gets the copy written there, not the file.
  const hash = createHash('sha256').update(source).digest('hex').slice(0, 16);
  const dir = join(CACHE_ROOT, hash);
  const bin = join(dir, 'audio-tap');
  const spec: LaunchSpec = { file: bin, args: [] };
  if ((await check(dir, 'dir')) && (await check(bin, 'file'))) return spec;
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    if (!(await check(dir, 'dir'))) return 'unsupported';
    const copy = join(dir, 'audio-tap.swift');
    const temp = join(dir, `audio-tap.${String(process.pid)}.tmp`);
    await writeFile(copy, source, { mode: 0o600 });
    if (!(await compile(copy, temp))) {
      await rm(temp, { force: true });
      return 'needs-swiftc';
    }
    await rename(temp, bin);
  } catch {
    return 'needs-swiftc';
  }
  return (await check(bin, 'file')) ? spec : 'unsupported';
}

/** Compiles the shipped source on first use (once at a time) and returns the program to run. */
export function launchMac(): Promise<LaunchSpec | AudioReason> {
  compiling ??= prepare().finally(() => {
    compiling = null;
  });
  return compiling;
}
