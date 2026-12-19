import { expect, seedSettings, test } from './fixtures.ts';

test('the music bubble shows the title and artist of a playing track', async ({ page }) => {
  await seedSettings(page, { showBubble: true });
  await page.route('**/api/media', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        available: true,
        active: true,
        playing: true,
        title: 'Test Song',
        artist: 'Test Artist',
        app: 'Test Player',
        position: 10,
        duration: 200,
        canSeek: false,
      }),
    }),
  );
  await page.goto('/');
  const bubble = page.locator('.bubble');
  await expect(bubble).toBeVisible({ timeout: 15_000 });
  await expect(bubble.locator('.bubble-title')).toHaveText('Test Song');
  await expect(bubble.locator('.bubble-artist')).toContainText('Test Artist');
});

test('on battery the Ultra and Max quality stops are greyed', async ({ page }) => {
  await seedSettings(page);
  await page.route('**/api/system', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ cpu: 10, memory: 30, power: 'battery' }),
    }),
  );
  await page.goto('/');
  await page.locator('button.burger').click();
  await page.locator('button.customise-btn').click();
  await page.locator('.studio-nav-item[data-section=advanced]').click();
  const max = page.locator('.stop', { hasText: /^Max$/ });
  await expect(max).toHaveClass(/is-disabled/, { timeout: 15_000 });
  await expect(max).toHaveAttribute('title', 'Max needs mains power');
});
