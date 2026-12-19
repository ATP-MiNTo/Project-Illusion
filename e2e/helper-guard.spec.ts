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
