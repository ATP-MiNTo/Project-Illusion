import { spawn } from 'node:child_process';
import type { ChildProcessByStdio } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import { LineSplitter } from '../line-splitter.ts';
import { MAX_AUDIO_LINE, parseAudioLine, unavailable } from './types.ts';
import type {
  AudioAvailability,
  AudioBackend,
  AudioFrame,
  AudioReason,
  AudioSession,
  AudioSink,
} from './types.ts';

/** The capture child stops this long after the last listener left. */
export const STOP_AFTER_MS = 2000;
/** After a crash, or after the child said it cannot capture, nothing restarts sooner than this. */
export const RESTART_GAP_MS = 30_000;
/** Frames closer together than this are dropped, so a misbehaving child cannot flood the page. */
const MIN_FRAME_GAP_MS = 20;

/** A fixed program with fixed arguments. Never built from a request. */
export interface LaunchSpec {
  readonly file: string;
  readonly args: readonly string[];
}

export interface CaptureOptions {
  /** A cheap check that starts no capture. */
  probe(): Promise<AudioAvailability>;
  /** Prepares the program (the macOS build may compile first), or says why it cannot. */
  launch(): Promise<LaunchSpec | AudioReason>;
  now?: () => number;
}

type Child = ChildProcessByStdio<Writable, Readable, null>;

interface Listener {
  readonly sink: AudioSink;
  done: boolean;
}

/**
 * One capture child shared by at most one listener. The child starts when a stream opens, stops
 * two seconds after the last one closes and when the server closes, and restarts at most once
 * every 30 s after a crash. Every line it prints is validated before it is forwarded.
 */
export class ChildAudio implements AudioBackend {
  private active: Listener | null = null;
  private child: Child | null = null;
  private launching = false;
  private disposed = false;
  private stopTimer: NodeJS.Timeout | null = null;
  private lastStart = -Infinity;
  private crashed = false;
  private lastFrame = -Infinity;
  private known: { readonly value: AudioAvailability; readonly at: number } | null = null;
  private readonly now: () => number;

  constructor(private readonly options: CaptureOptions) {
    this.now = options.now ?? Date.now;
  }

  async availability(): Promise<AudioAvailability> {
    const known = this.known;
    if (known && this.now() - known.at < RESTART_GAP_MS) return known.value;
    return this.options.probe();
  }

  open(sink: AudioSink): AudioSession {
    if (this.active) this.finish(this.active);
    if (this.stopTimer) clearTimeout(this.stopTimer);
    this.stopTimer = null;
    const listener: Listener = { sink, done: false };
    if (this.disposed) {
      this.finish(listener);
      return { close: () => undefined };
    }
    this.active = listener;
    void this.ensureChild(listener);
    return {
      close: () => {
        this.release(listener);
      },
    };
  }

  dispose(): void {
    this.disposed = true;
    if (this.stopTimer) clearTimeout(this.stopTimer);
    this.stopTimer = null;
    if (this.active) this.finish(this.active);
    this.stopChild();
  }

  /** The listener is over: tell it, and stop the child soon if nobody else listens. */
  private finish(listener: Listener): void {
    if (listener.done) return;
    listener.done = true;
    if (this.active === listener) this.active = null;
    try {
      listener.sink.end();
    } catch {
      // A sink that fails has nothing more to receive.
    }
    this.scheduleStop();
  }

  /** The listener left by itself. */
  private release(listener: Listener): void {
    if (listener.done) return;
    listener.done = true;
    if (this.active === listener) this.active = null;
    this.scheduleStop();
  }

  private scheduleStop(): void {
    if (this.active !== null || this.child === null || this.stopTimer) return;
    this.stopTimer = setTimeout(() => {
      this.stopTimer = null;
      if (this.active === null) this.stopChild();
    }, STOP_AFTER_MS);
    this.stopTimer.unref();
  }

  private remember(reason: AudioReason): void {
    this.known = { value: unavailable(reason), at: this.now() };
  }

  private async ensureChild(listener: Listener): Promise<void> {
    if (this.child !== null || this.launching) return;
    const known = this.known;
    if (known && !known.value.available && this.now() - known.at < RESTART_GAP_MS) {
      this.finish(listener);
      return;
    }
    if (this.crashed && this.now() - this.lastStart < RESTART_GAP_MS) {
      this.finish(listener);
      return;
    }
    this.launching = true;
    let spec: LaunchSpec | AudioReason;
    try {
      spec = await this.options.launch();
    } catch {
      spec = 'unsupported';
    }
    this.launching = false;
    if (typeof spec === 'string') {
      this.remember(spec);
      if (this.active) this.finish(this.active);
      return;
    }
    // Everyone left while the program was being prepared: start nothing.
    if (this.disposed || this.active === null) return;
    this.start(spec);
  }

  private start(spec: LaunchSpec): void {
    this.lastStart = this.now();
    this.crashed = false;
    let child: Child;
    try {
      child = spawn(spec.file, [...spec.args], {
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
        shell: false,
      });
    } catch {
      this.crashed = true;
      if (this.active) this.finish(this.active);
      return;
    }
    this.child = child;
    child.stdout.setEncoding('utf8');
    const lines = new LineSplitter(MAX_AUDIO_LINE);
    child.stdout.on('data', (chunk: string) => {
      if (this.child !== child) return;
      lines.push(chunk, (line) => {
        this.onLine(line);
      });
    });
    // The child never reads from stdin: it only ends when stdin closes.
    child.stdin.on('error', () => undefined);
    const gone = (): void => {
      if (this.child !== child) return;
      this.child = null;
      this.crashed = true;
      if (this.active) this.finish(this.active);
    };
    child.on('error', gone);
    child.on('exit', gone);
  }

  private onLine(line: string): void {
    const parsed = parseAudioLine(line);
    if (parsed === null) return;
    if (parsed.kind === 'unavailable') {
      this.remember(parsed.reason);
      if (this.active) this.finish(this.active);
      this.stopChild();
      return;
    }
    const listener = this.active;
    if (listener === null) return;
    const t = this.now();
    if (t - this.lastFrame < MIN_FRAME_GAP_MS) return;
    this.lastFrame = t;
    deliver(listener, parsed.frame);
  }

  private stopChild(): void {
    const child = this.child;
    this.child = null;
    this.crashed = false;
    if (child === null) return;
    child.stdin.end();
    child.kill();
  }
}

function deliver(listener: Listener, frame: AudioFrame): void {
  if (listener.done) return;
  try {
    listener.sink.frame(frame);
  } catch {
    // A sink that fails loses this frame only.
  }
}
