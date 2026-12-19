import { CLIENT_HEADERS } from '../media/media-poller.ts';
import { parseNotifyAvailability } from '../notify/notify-controller.ts';
import { parseSystem } from '../quality/system-poller.ts';
import type { SystemSample } from '../quality/system-poller.ts';
import { parseAvailability } from '../sound/sound-controller.ts';
import type { SoundReason } from '../store/state.ts';

const TIMEOUT_MS = 4000;

/** One GET with a timeout; the parsed JSON, or undefined on any failure. */
async function readJson(path: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => {
    controller.abort();
  }, TIMEOUT_MS);
  try {
    const response = await fetch(path, {
      method: 'GET',
      headers: CLIENT_HEADERS,
      cache: 'no-store',
      credentials: 'omit',
      signal: controller.signal,
    });
    return response.ok ? ((await response.json()) as unknown) : undefined;
  } catch {
    return undefined;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * The settings window runs no poller and no stream. These are one read each, made when it shows,
 * so its controls know what the helper offers: system power (for Max and Ultra), whether audio
 * exists and whether notices can arrive.
 */
export async function probeSystem(): Promise<SystemSample | null> {
  const data = await readJson('/api/system');
  return data === undefined ? null : parseSystem(data);
}

export async function probeAudio(): Promise<{ available: boolean; reason: SoundReason }> {
  return parseAvailability(await readJson('/api/audio'));
}

export async function probeNotify(): Promise<boolean> {
  return parseNotifyAvailability(await readJson('/api/notify'));
}
