import { expect, test } from '@playwright/test';

const CLIENT = { 'X-Illusion-Client': '1' };

test('/api/app without the client header is refused', async ({ request }) => {
  expect((await request.get('/api/app')).status()).toBe(403);
});

test('/api/app with the client header answers and reports no desktop app', async ({ request }) => {
  const response = await request.get('/api/app', { headers: CLIENT });
  expect(response.status()).toBe(200);
  const body = (await response.json()) as { available: boolean };
  expect(body.available).toBe(false);
});

test('/api/app refuses POST', async ({ request }) => {
  expect((await request.post('/api/app', { headers: CLIENT })).status()).toBe(405);
});

test('an unknown /api/app path is not found', async ({ request }) => {
  expect((await request.get('/api/app/nothing-here', { headers: CLIENT })).status()).toBe(404);
});

test('the overlay and shortcut routes are checked first and absent without the desktop app', async ({
  request,
  baseURL,
}) => {
  const page = { ...CLIENT, Origin: new URL(baseURL ?? '').origin };
  for (const path of [
    'overlay/close',
    'overlay/drag',
    'shortcut/set/ctrl-alt-i',
    'shortcut/set/f8',
    'shortcut/off',
    'shortcut/default',
    'shortcut/record/on',
    'shortcut/record/off',
    'screen/0/number',
    'apply/on/5/same/0',
  ]) {
    const url = `/api/app/${path}`;
    expect((await request.get(url, { headers: CLIENT })).status(), url).toBe(405);
    expect((await request.post(url, { headers: CLIENT })).status(), url).toBe(403);
    expect((await request.post(`${url}?x=1`, { headers: page })).status(), url).toBe(400);
    expect((await request.post(url, { headers: page })).status(), url).toBe(404);
  }
  for (const path of ['shortcut/set/shift-i', 'start-in/last', 'start-hidden/on']) {
    const url = `/api/app/${path}`;
    expect((await request.post(url, { headers: page })).status(), url).toBe(404);
  }
});

test('/api/system refuses a query and answers numbers without one', async ({ request }) => {
  expect((await request.get('/api/system?x=1')).status()).toBe(400);

  const response = await request.get('/api/system');
  expect(response.status()).toBe(200);
  const body = (await response.json()) as { cpu: unknown; memory: unknown; power: unknown };
  expect(typeof body.cpu).toBe('number');
  expect(typeof body.memory).toBe('number');
  expect(typeof body.power).toBe('string');
});

test('/api/system refuses POST', async ({ request }) => {
  expect((await request.post('/api/system')).status()).toBe(405);
});

test('/api/update/pull refuses GET, a missing client header and a query before any git call', async ({
  request,
}) => {
  expect((await request.get('/api/update/pull', { headers: CLIENT })).status()).toBe(405);
  expect((await request.post('/api/update/pull')).status()).toBe(403);
  expect((await request.post('/api/update/pull?x=1', { headers: CLIENT })).status()).toBe(400);
});
