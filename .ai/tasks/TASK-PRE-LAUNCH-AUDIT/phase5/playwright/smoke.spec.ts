import { test, expect } from '@playwright/test';

test('browser smoke - can load example page', async ({ page }) => {
  await page.goto('data:text/html,<h1>Jadwaloka Smoke</h1><p id="ok">ready</p>');
  await expect(page.locator('#ok')).toHaveText('ready');
});
