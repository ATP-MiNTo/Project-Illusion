import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** The repository root, from this file's own place (never from input or the working folder). */
export const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

const FETCH_TIMEOUT_MS = 60000;
const OTHER_TIMEOUT_MS = 15000;
const MAX_BUFFER = 16 * 1024;

/** The fixed argument lists. Nothing here is built from a request. */
export const GIT = {
  toplevel: ['rev-parse', '--show-toplevel'],
  branch: ['symbolic-ref', '--short', 'HEAD'],
  status: ['status', '--porcelain', '--untracked-files=no'],
  fetch: ['fetch', '--no-tags', 'origin', 'main'],
  behind: ['rev-list', '--count', 'HEAD..FETCH_HEAD'],
  merge: ['merge', '--ff-only', 'FETCH_HEAD'],
} as const;

export interface GitResult {
  readonly ok: boolean;
  readonly stdout: string;
}

export type GitRunner = (args: readonly string[], timeoutMs: number) => Promise<GitResult>;

/**
 * Runs `git` (from PATH) with a fixed argument list, no shell, in the repository root. Returns the
 * exit status as `ok` and the output only; neither the output nor the errors are logged.
 */
export const runGit: GitRunner = (args, timeoutMs) =>
  new Promise((resolve) => {
    execFile(
      'git',
      [...args],
      {
        cwd: REPO_ROOT,
        timeout: timeoutMs,
        maxBuffer: MAX_BUFFER,
        windowsHide: true,
        encoding: 'utf8',
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      },
      (error, stdout) => {
        resolve({ ok: error === null, stdout: error === null ? stdout : '' });
      },
    );
  });

export type PullResult = 'updated' | 'up-to-date' | 'not-repo' | 'not-main' | 'dirty' | 'failed';

function samePath(a: string, b: string): boolean {
  const strip = (p: string): string => p.replaceAll('\\', '/').replace(/\/+$/, '');
  const x = strip(a);
  const y = strip(b);
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
}

/** Whether the repository root is a git checkout. Run once at start. */
export async function isSourceCheckout(
  run: GitRunner = runGit,
  root = REPO_ROOT,
): Promise<boolean> {
  const top = await run(GIT.toplevel, OTHER_TIMEOUT_MS);
  return top.ok && samePath(top.stdout.trim(), root);
}

/** The pull, failing closed at every step. Only fast-forwards, never a merge commit. */
export async function pullMain(run: GitRunner = runGit, root = REPO_ROOT): Promise<PullResult> {
  const top = await run(GIT.toplevel, OTHER_TIMEOUT_MS);
  if (!top.ok || !samePath(top.stdout.trim(), root)) return 'not-repo';
  const branch = await run(GIT.branch, OTHER_TIMEOUT_MS);
  if (!branch.ok || branch.stdout.trim() !== 'main') return 'not-main';
  const status = await run(GIT.status, OTHER_TIMEOUT_MS);
  if (!status.ok) return 'failed';
  if (status.stdout.trim() !== '') return 'dirty';
  const fetched = await run(GIT.fetch, FETCH_TIMEOUT_MS);
  if (!fetched.ok) return 'failed';
  const behind = await run(GIT.behind, OTHER_TIMEOUT_MS);
  if (!behind.ok) return 'failed';
  const count = Number(behind.stdout.trim());
  if (!Number.isInteger(count) || count < 0) return 'failed';
  if (count === 0) return 'up-to-date';
  const merged = await run(GIT.merge, OTHER_TIMEOUT_MS);
  return merged.ok ? 'updated' : 'failed';
}
