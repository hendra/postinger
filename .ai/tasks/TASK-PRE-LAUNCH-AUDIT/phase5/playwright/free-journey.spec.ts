import { test, expect } from '@playwright/test';
import fs from 'fs';

const APP = 'http://127.0.0.1:5173';
const SUPABASE = 'http://127.0.0.1:54321';
const SERVICE = fs.readFileSync('/tmp/opencode/supa_service.txt','utf8').trim();

async function createUser(email: string, password: string) {
  const res = await fetch(`${SUPABASE}/auth/v1/admin/users`, { method:'POST', headers:{ apikey:SERVICE, Authorization:`Bearer ${SERVICE}`, 'Content-Type':'application/json' }, body: JSON.stringify({ email, password, email_confirm:true, user_metadata:{ name:'Free E2E' } }) });
  return await res.json();
}

test('Free customer journey (browser)', async ({ page }) => {
  const email = `p5-free-${Date.now()}@example.com`;
  const password = 'Password123!';
  const user = await createUser(email, password);
  expect(user.id).toBeTruthy();

  const reqs: string[] = [];
  page.on('request', r => reqs.push(r.url()));

  await page.goto(`${APP}/signin`, { waitUntil: 'networkidle' });
  await page.locator('input[type="email"], input[name="email"]').first().fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page.getByRole('button', { name: /masuk|sign in|login/i }).first().click();
  await page.waitForURL(url => !url.toString().includes('/signin'), { timeout: 15000 });
  await expect(page.locator('body')).toContainText(/Dashboard|Beranda|Jadwaloka/i);

  // dashboard/plan visible
  await page.goto(`${APP}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  await expect(page.locator('body')).toContainText(/Free|Dashboard|Beranda/i);

  // settings/billing page
  await page.goto(`${APP}/settings`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  await expect(page.locator('body')).toContainText(/Free|Paket|Plan|Billing|Pengaturan/i);

  // accounts page
  await page.goto(`${APP}/accounts`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  await expect(page.locator('body')).toContainText(/Akun|Account|Instagram|Facebook/i);

  // media page
  await page.goto(`${APP}/media`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  await expect(page.locator('body')).toContainText(/Media|Library|Pustaka/i);

  // composer page
  await page.goto(`${APP}/composer`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  await expect(page.locator('body')).toContainText(/Composer|Buat|Caption|Posting/i);

  // queue/calendar
  await page.goto(`${APP}/queue`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  await expect(page.locator('body')).toContainText(/Queue|Antrian|Jadwal|Calendar|Kalender/i);

  // no prod supabase
  expect(reqs.filter(u => u.includes('tjummcneqdxuatraspcn'))).toHaveLength(0);
});
