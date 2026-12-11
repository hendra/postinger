import { test, expect } from '@playwright/test';

const APP = 'http://127.0.0.1:5173';
const PROD_SUPABASE = 'tjummcneqdxuatraspcn.supabase.co';

test('signin page loads and submits to local supabase only', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', req => requests.push(req.url()));
  await page.goto(`${APP}/signin`, { waitUntil: 'networkidle', timeout: 30000 });
  await expect(page).toHaveURL(/signin/);
  // fill form
  await page.locator('input[type="email"], input[name="email"]').first().fill('nobody@example.com');
  await page.locator('input[type="password"]').first().fill('Password123!');
  await page.getByRole('button', { name: /masuk|sign in|login/i }).first().click();
  await page.waitForTimeout(2000);
  const prodHits = requests.filter(u => u.includes(PROD_SUPABASE));
  expect(prodHits, `prod supabase requests: ${prodHits.join('\n')}`).toHaveLength(0);
  const localSupabase = requests.filter(u => u.includes('127.0.0.1:54321') || u.includes('localhost:54321'));
  console.log('local supabase hits', localSupabase.length);
  console.log('sample', localSupabase.slice(0,3));
  expect(localSupabase.length, 'should call local supabase').toBeGreaterThan(0);
});
