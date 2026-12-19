import { expect, seedSettings, test } from './fixtures.ts';

const OBJECTS = ['triangle', 'cube', 'mobius', 'square', 'pentagon', 'rhombus'] as const;

test('White dwarf and Gravity switch on and off for every object', async ({ page }) => {
  test.slow(); // six objects, each click also hovers (try preview and restore): scene rebuilds are slow under software GL on 2 CPUs
  await seedSettings(page);
  await page.goto('/');
  await page.locator('button.burger').click();
  await page.locator('button.customise-btn').click();

  for (const id of OBJECTS) {
    await page.locator('.studio-nav-item[data-section=shape]').click();
    await expect(page.locator('#studio-shape')).toBeVisible();
    await page.locator(`button.tile[data-id="${id}"]`).click();
    await page.locator('.studio-nav-item[data-section=effects]').click();
    for (const name of ['white-dwarf', 'gravity']) {
      const row = page.locator(`label:has(#${name})`);
      const input = page.locator(`#${name}`);
      await expect(input).not.toBeChecked();
      await row.click();
      await expect(input).toBeChecked();
      await row.click();
      await expect(input).not.toBeChecked();
    }
  }
});
