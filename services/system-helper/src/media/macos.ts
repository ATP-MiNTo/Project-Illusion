import { OSASCRIPT, PGREP } from '../bin-paths.ts';
import { run } from '../exec.ts';
import { IDLE, UNAVAILABLE, cleanSeconds, cleanText } from './types.ts';
import type { MediaAction, MediaBackend, MediaState } from './types.ts';

const CACHE_MS = 2000;

type Player = 'spotify' | 'music';
const PLAYERS: readonly Player[] = ['spotify', 'music'];
const APP_NAMES: Readonly<Record<Player, string>> = { spotify: 'Spotify', music: 'Music' };

const SEP = '\u001f';

/** Player state, then title, artist, position (seconds) and duration, joined by unit separators. */
function stateScript(app: Player): string {
  const duration =
    app === 'spotify' ? '((duration of t) / 1000) as text' : '(duration of t) as text';
  return [
    `tell application "${APP_NAMES[app]}"`,
    'set sep to (character id 31)',
    'set s to (player state as text)',
    'if s is "stopped" then return s',
    'set t to current track',
    `return s & sep & (name of t) & sep & (artist of t) & sep & (player position as text) & sep & ${duration}`,
    'end tell',
  ].join('\n');
}

const VERBS: Readonly<Record<MediaAction, string>> = {
  toggle: 'playpause',
  play: 'play',
  pause: 'pause',
  next: 'next track',
  previous: 'previous track',
  restart: 'set player position to 0',
};

function commandScript(app: Player, action: MediaAction): string {
  return `tell application "${APP_NAMES[app]}" to ${VERBS[action]}`;
}

/** AppleScript may print a decimal comma. */
function seconds(text: string | undefined): number | null {
  if (text === undefined) return null;
  const n = Number(text.trim().replace(',', '.'));
  return cleanSeconds(n);
}

interface Read {
  readonly state: MediaState;
  readonly player: Player | null;
}

async function readPlayer(app: Player): Promise<MediaState | null> {
  const out = await run(OSASCRIPT, ['-e', stateScript(app)]);
  if (out === null) return null;
  const [status, title, artist, position, duration] = out.replace(/\n$/, '').split(SEP);
  if (status !== 'playing' && status !== 'paused') return null;
  const total = seconds(duration);
  return {
    available: true,
    active: true,
    playing: status === 'playing',
    title: cleanText(title),
    artist: cleanText(artist),
    app: APP_NAMES[app],
    position: seconds(position),
    duration: total !== null && total > 0 ? total : null,
    canSeek: true,
  };
}

/** No long-lived process: a few short `osascript` runs, at most one round every 2 s. */
export class MacMedia implements MediaBackend {
  private inFlight: Promise<Read> | null = null;
  private cached: Read = { state: { ...UNAVAILABLE }, player: null };
  private cachedAt = -Infinity;

  constructor(private readonly now: () => number = Date.now) {}

  async read(): Promise<MediaState> {
    return (await this.current()).state;
  }

  async command(action: MediaAction): Promise<boolean> {
    const { player } = await this.current();
    if (player === null) return false;
    const out = await run(OSASCRIPT, ['-e', commandScript(player, action)]);
    // The next state request must see the change.
    this.cachedAt = -Infinity;
    return out !== null;
  }

  dispose(): void {
    this.inFlight = null;
  }

  private current(): Promise<Read> {
    if (this.now() - this.cachedAt < CACHE_MS) return Promise.resolve(this.cached);
    this.inFlight ??= this.take().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async take(): Promise<Read> {
    // pgrep exits non-zero when nothing matches, so a non-null answer means the app runs. This
    // never launches an app and never triggers a "where is" prompt.
    const open: Player[] = [];
    for (const app of PLAYERS) {
      if ((await run(PGREP, ['-x', APP_NAMES[app]])) !== null) open.push(app);
    }
    let found: Read | null = null;
    let paused: Read | null = null;
    for (const app of open) {
      const state = await readPlayer(app);
      if (state === null) continue;
      if (state.playing) {
        found = { state, player: app };
        break;
      }
      paused ??= { state, player: app };
    }
    const result: Read = found ?? paused ?? { state: { ...IDLE }, player: null };
    this.cached = result;
    this.cachedAt = this.now();
    return result;
  }
}
