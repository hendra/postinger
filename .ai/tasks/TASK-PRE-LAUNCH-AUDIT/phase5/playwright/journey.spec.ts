import { test, expect } from '@playwright/test';
import fs from 'fs';

const APP = 'http://127.0.0.1:5173';
const SUPABASE = 'http://127.0.0.1:54321';
const SERVICE = fs.readFileSync('/tmp/opencode/supa_service.txt','utf8').trim();
const ANON = fs.readFileSync('/tmp/opencode/supa_anon.txt','utf8').trim();

async function createUser(email: string, password: string) {
  const res = await fetch(`${SUPABASE}/auth/v1/admin/users`, { method:'POST', headers:{ apikey:SERVICE, Authorization:`Bearer ${SERVICE}`, 'Content-Type':'application/json' }, body: JSON.stringify({ email, password, email_confirm:true, user_metadata:{ name:'E2E User' } }) });
  return await res.json();
}

test('Free user can sign in via browser and reach dashboard', async ({ page }) => {
  const email = `p5-browser-${Date.now()}@example.com`;
  const password = 'Password123!';
  const user = await createUser(email, password);
  expect(user.id).toBeTruthy();

  const requests: string[] = [];
  page.on('request', req => requests.push(req.url()));
  await page.goto(`${APP}/signin`, { waitUntil: 'networkidle', timeout: 30000 });
  await page.locator('input[type="email"], input[name="email"]').first().fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page.getByRole('button', { name: /masuk|sign in|login/i }).first().click();
  await page.waitForURL(url => !url.toString().includes('/signin'), { timeout: 15000 });
  await page.waitForTimeout(2000);
  // should be on dashboard/home
  const url = page.url();
  console.log('landed on', url);
  expect(url).not.toContain('/signin');
  // no prod supabase
  const prodHits = requests.filter(u => u.includes('tjummcneqdxuatraspcn'));
  expect(prodHits).toHaveLength(0);
  // local supabase was used
  expect(requests.some(u => u.includes('127.0.0.1:54321'))).toBeTruthy();
  await expect(page.locator('body')).toContainText(/Jadwaloka|Dashboard|Beranda|Workspace/i);
});
