import { expect, seedSettings, test } from './fixtures.ts';

const snapshot = (state: string) => ({
  supported: true,
  installable: true,
  state,
  current: '1.0.0',
  latest: '9.0.0',
  entries: [],
  mode: state === 'available' ? null : 'now',
  progress: null,
  whatsNew: null,
  homebase: false,
});

test('the update countdown turns red on hover and a click cancels it', async ({ page }) => {
  let state = 'available';
  let installs = 0;
  await page.route(/\/api\/update(\/check)?$/, (route) => route.fulfill({ json: snapshot(state) }));
  await page.route('**/api/update/download', (route) => {
    state = 'ready';
    return route.fulfill({ status: 202 });
  });
  await page.route('**/api/update/install', (route) => {
    installs += 1;
    return route.fulfill({ status: 202 });
  });
  await page.clock.install();
  await seedSettings(page);
  await page.goto('/');

  await page.getByRole('button', { name: 'Update now' }).click();
  const countdown = page.locator('.update-countdown');
  await expect(countdown).toBeVisible();
  // Stops the 5 s countdown, so it cannot end in the middle of the checks.
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 100);

  await countdown.hover();
  await expect(countdown).toHaveCSS('background-color', 'rgb(255, 107, 107)');
  await expect(countdown).toHaveCSS('color', 'rgb(20, 20, 20)');
  await expect(countdown).toHaveText(/Cancel update/, { useInnerText: true });

  await countdown.click();
  await expect(countdown).toBeHidden();
  await page.clock.runFor(10_000);
  await expect(page.getByRole('button', { name: 'Update now' })).toBeVisible();
  expect(installs).toBe(0);
});

test('opening the dialog from the pill shows a release published since', async ({ page }) => {
  let latest = '9.0.0';
  let checks = 0;
  const answer = () => ({ ...snapshot('available'), latest });
  await page.route('**/api/update', (route) => route.fulfill({ json: answer() }));
  await page.route('**/api/update/check', (route) => {
    checks += 1;
    return route.fulfill({ json: answer() });
  });
  await seedSettings(page);
  await page.goto('/');

  // The dialog the check opened by itself asks nothing more.
  await expect(page.getByRole('heading', { name: 'Update to v9.0.0' })).toBeVisible();
  await page.getByRole('button', { name: 'Later' }).click();
  expect(checks).toBe(1);

  latest = '9.1.0';
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.locator('.update-pill').click();
  await expect(page.getByRole('heading', { name: 'Update to v9.1.0' })).toBeVisible();
  expect(checks).toBe(2);
});

test('"Update now" checks again before it asks for the download', async ({ page }) => {
  const posts: string[] = [];
  let state = 'available';
  await page.route('**/api/update', (route) => route.fulfill({ json: snapshot(state) }));
  await page.route('**/api/update/check', (route) => {
    posts.push('check');
    return route.fulfill({ json: snapshot(state) });
  });
  await page.route('**/api/update/download', (route) => {
    posts.push('download');
    state = 'downloading';
    return route.fulfill({ status: 202 });
  });
  await seedSettings(page);
  await page.goto('/');

  await page.getByRole('button', { name: 'Update now' }).click();
  await expect.poll(() => posts).toEqual(['check', 'check', 'download']);
});
