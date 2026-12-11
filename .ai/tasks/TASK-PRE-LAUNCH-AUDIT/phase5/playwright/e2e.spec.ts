import { test, expect } from '@playwright/test';

const APP = 'http://127.0.0.1:5173';
const ADMIN = 'http://127.0.0.1:5174';
const PROD_SUPABASE = 'tjummcneqdxuatraspcn.supabase.co';

test('dashboard loads and uses local supabase only', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', req => requests.push(req.url()));
  await page.goto(APP, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(2000);
  const prodHits = requests.filter(u => u.includes(PROD_SUPABASE));
  expect(prodHits, `prod supabase requests: ${prodHits.join('\n')}`).toHaveLength(0);
  // should have hit local supabase or local API
  const localHits = requests.filter(u => u.includes('127.0.0.1:54321') || u.includes('127.0.0.1:8789') || u.includes('localhost:54321') || u.includes('localhost:8789'));
  console.log('local hits', localHits.length);
  await expect(page.locator('body')).toBeVisible();
});
