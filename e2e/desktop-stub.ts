import type { Page, Route } from '@playwright/test';

export interface DesktopStub {
  /** The `GET /api/app` body; a test may change it between reads. */
  readonly state: Record<string, unknown>;
  /** The path of every `POST /api/app/...` in order. */
  readonly posts: string[];
}

export const screen = (index: number, x: number): Record<string, unknown> => ({
  index,
  primary: index === 0,
  x,
  y: 0,
  width: 1920,
  height: 1080,
  shows: 'same',
});

const json = (route: Route, body: unknown): Promise<void> =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

/**
 * Stands in for the desktop app's routes. A shortcut set to `ctrl-alt-k` is refused (409), as if
 * another app held it.
 */
export async function stubDesktop(
  page: Page,
  fields: Record<string, unknown> = {},
): Promise<DesktopStub> {
  const state: Record<string, unknown> = {
    available: true,
    mode: 'background',
    fullscreenApp: false,
    locked: false,
    covered: false,
    paused: false,
    saver: false,
    desktop: true,
    autostart: false,
    shortcut: 'ctrl-alt-i',
    shortcutActive: true,
    screens: [screen(0, 0), screen(1, 1920)],
    span: false,
    canSpan: true,
    saverAvailable: true,
    saverOn: true,
    saverAfter: 10,
    saverLook: 'same',
    seeThrough: 0,
    ...fields,
  };
  const posts: string[] = [];
  await page.route(/\/api\/app$/, (route) => json(route, state));
  await page.route('**/api/app/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() !== 'POST') return route.fallback();
    posts.push(path);
    const refused = path.endsWith('/shortcut/set/ctrl-alt-k');
    // The app remembers the shortcut it took, as the next read shows.
    const set = /\/shortcut\/set\/(.+)$/.exec(path)?.[1];
    if (set !== undefined && !refused) state.shortcut = set;
    if (path.endsWith('/shortcut/off')) state.shortcut = null;
    return route.fulfill({ status: refused ? 409 : 202, body: '' });
  });
  await page.route('**/api/notify', (route) => json(route, { available: true, connected: true }));
  // One heartbeat and the stream ends; the page asks again later.
  await page.route(/\/api\/(app|notify)\/stream$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '{}\n' }),
  );
  return { state, posts };
}
