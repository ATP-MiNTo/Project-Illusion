import { spawn } from 'node:child_process';
import type { ChildProcessByStdio } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { Readable, Writable } from 'node:stream';
import { POWERSHELL } from '../bin-paths.ts';
import { UNAVAILABLE, friendlyAppName, normaliseState } from './types.ts';
import type { MediaAction, MediaBackend, MediaState } from './types.ts';

/** Absolute path of the shipped script, resolved from this module and never from input. */
const SCRIPT_PATH = fileURLToPath(new URL('../../scripts/media.ps1', import.meta.url));

const ARGS = [
  '-NoProfile',
  '-NonInteractive',
  '-ExecutionPolicy',
  'Bypass',
  '-File',
  SCRIPT_PATH,
] as const;

/** The only words ever written to the child. The script ignores everything else. */
const WORDS: Readonly<Record<MediaAction, string>> = {
  play: 'Play',
  pause: 'Pause',
  toggle: 'TogglePlayPause',
  next: 'Next',
  previous: 'Previous',
  restart: 'Restart',
};

const MAX_LINE = 8 * 1024;
const IDLE_MS = 60_000;
const RESTART_GAP_MS = 30_000;
const FIRST_STATE_WAIT_MS = 2000;
const SETTLE_MS = 450;

type Child = ChildProcessByStdio<Writable, Readable, null>;

/** Keeps lines whole across chunks and drops any line longer than the cap. */
export class LineSplitter {
  private pending = '';
  private skipping = false;

  push(chunk: string, onLine: (line: string) => void): void {
    let rest = chunk;
    for (;;) {
      const nl = rest.indexOf('\n');
      if (nl === -1) {
        if (!this.skipping) {
          this.pending += rest;
          if (this.pending.length > MAX_LINE) {
            this.pending = '';
            this.skipping = true;
          }
        }
        return;
      }
      const piece = rest.slice(0, nl);
      rest = rest.slice(nl + 1);
      if (this.skipping) {
        this.skipping = false;
      } else if (this.pending.length + piece.length <= MAX_LINE) {
        onLine(this.pending + piece);
      }
      this.pending = '';
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Talks to one persistent PowerShell child that wraps the Windows media session API. */
export class WindowsMedia implements MediaBackend {
  private child: Child | null = null;
  private state: MediaState | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private lastStart = -Infinity;
  private stoppedOnPurpose = true;
  private firstLine: Promise<void> = Promise.resolve();

  constructor(private readonly now: () => number = Date.now) {}

  async read(): Promise<MediaState> {
    this.touch();
    if (this.child !== null && this.state === null) {
      await Promise.race([this.firstLine, sleep(FIRST_STATE_WAIT_MS)]);
    }
    return this.state ?? { ...UNAVAILABLE };
  }

  async command(action: MediaAction): Promise<boolean> {
    this.touch();
    const child = this.child;
    if (!child?.stdin.writable) return false;
    child.stdin.write(`${WORDS[action]}\n`);
    // The script reads the new state shortly after the command, so a state request that follows
    // straight away sees it.
    await sleep(SETTLE_MS);
    return true;
  }

  dispose(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    this.stop();
  }

  /** Starts the child when needed and restarts the 60 s idle timer. */
  private touch(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      this.stop();
    }, IDLE_MS);
    this.idleTimer.unref();
    if (this.child !== null) return;
    // After a crash the child may not restart more than once in 30 s.
    if (!this.stoppedOnPurpose && this.now() - this.lastStart < RESTART_GAP_MS) return;
    this.start();
  }

  private start(): void {
    this.lastStart = this.now();
    this.stoppedOnPurpose = false;
    this.state = null;
    let release: () => void = () => undefined;
    this.firstLine = new Promise<void>((resolve) => {
      release = resolve;
    });
    let child: Child;
    try {
      child = spawn(POWERSHELL, [...ARGS], {
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
        shell: false,
      });
    } catch {
      this.state = { ...UNAVAILABLE };
      release();
      return;
    }
    this.child = child;
    child.stdout.setEncoding('utf8');
    const lines = new LineSplitter();
    child.stdout.on('data', (chunk: string) => {
      lines.push(chunk, (line) => {
        try {
          const next = normaliseState(JSON.parse(line) as unknown);
          next.app = friendlyAppName(next.app);
          this.state = next;
        } catch {
          // A line that is not JSON is ignored.
        }
        release();
      });
    });
    child.stdin.on('error', () => undefined);
    const gone = (): void => {
      if (this.child === child) {
        this.child = null;
        this.state = { ...UNAVAILABLE };
      }
      release();
    };
    child.on('error', gone);
    child.on('exit', gone);
  }

  private stop(): void {
    const child = this.child;
    this.stoppedOnPurpose = true;
    this.child = null;
    this.state = null;
    if (child === null) return;
    child.stdin.end();
    child.kill();
  }
}
