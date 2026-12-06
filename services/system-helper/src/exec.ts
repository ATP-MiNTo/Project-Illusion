import { execFile } from 'node:child_process';

const TIMEOUT_MS = 4000;
const MAX_BUFFER = 256 * 1024;

/** Runs a fixed command without a shell. Resolves to the output, or null on any failure. */
export function run(file: string, args: readonly string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      file,
      [...args],
      { timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER, windowsHide: true, encoding: 'utf8' },
      (error, stdout) => {
        resolve(error ? null : stdout);
      },
    );
  });
}
