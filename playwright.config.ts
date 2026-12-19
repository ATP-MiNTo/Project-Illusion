import { defineConfig, devices } from '@playwright/test';

const PORT = 5174;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const CI = process.env.CI !== undefined && process.env.CI !== '';
// Optional: use an already installed Chromium instead of the one `playwright install` fetches.
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 2,
  retries: CI ? 1 : 0,
  reporter: CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  timeout: 30_000,
  expect: { timeout: 7_000 },
  use: {
    baseURL: BASE_URL,
    trace: CI ? 'retain-on-failure' : 'off',
    reducedMotion: 'reduce',
    viewport: { width: 1280, height: 800 },
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 },
        launchOptions: {
          // Software WebGL, so the scene renders on machines without a GPU (CI).
          args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
          ...(executablePath !== undefined && executablePath !== '' ? { executablePath } : {}),
        },
      },
    },
  ],
  webServer: {
    command: `node scripts/start.mjs --port ${PORT} --no-browser`,
    url: BASE_URL,
    reuseExistingServer: !CI,
    timeout: 120_000,
  },
});
