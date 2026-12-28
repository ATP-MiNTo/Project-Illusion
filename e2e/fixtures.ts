import { test as base, expect } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * Every test fails on a console error or an uncaught page error. A file that stubs a refusal names
 * that one message in `allowedError`.
 */
export const test = base.extend<{ page: Page; allowedError: RegExp | null }>({
  allowedError: [null, { option: true }],
  page: async ({ page, allowedError }, use) => {
    const problems: string[] = [];
    page.on('console', (message) => {
      if (message.type() !== 'error' || allowedError?.test(message.text()) === true) return;
      problems.push(`console: ${message.text()}`);
    });
    page.on('pageerror', (error) => {
      problems.push(`page error: ${error.message}`);
    });
    // No e2e test may update the checkout: the source pull and the checkout flag are always stubbed.
    // A test that needs them registers its own route, which wins over these.
    await page.route('**/api/update/pull', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '{"result":"failed"}' }),
    );
    await page.route(/\/api\/update(\/check)?$/, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '{"supported":false}' }),
    );
    await use(page);
    expect(problems, 'console and page errors').toEqual([]);
  },
});

export { expect };

/** The browser's storage key of the saved settings, and the one marker that hides the welcome. */
export const SETTINGS_KEY = 'project-illusion:settings';

/** Starts the page as a returning person: saved settings (so no welcome), plus the given fields. */
export async function seedSettings(
  page: Page,
  settings: Record<string, unknown> = {},
): Promise<void> {
  await page.addInitScript(
    ([key, value]) => {
      // Only on the first load of the page, so a reload keeps what the app saved.
      if (window.sessionStorage.getItem('e2e-seeded') === null) {
        window.localStorage.setItem(key, value);
        window.sessionStorage.setItem('e2e-seeded', '1');
      }
    },
    [SETTINGS_KEY, JSON.stringify(settings)] as const,
  );
}
