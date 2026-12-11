import { test, expect } from '@playwright/test';
import fs from 'node:fs';

const APP = 'http://127.0.0.1:5173';
const SB = 'http://127.0.0.1:54321';
const key = fs.readFileSync('/tmp/opencode/supa_service.txt', 'utf8').trim();
const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };
async function rest(path: string, init: RequestInit = {}) {
  const response = await fetch(`${SB}${path}`, { ...init, headers: { ...headers, ...(init.headers as Record<string, string> | undefined) } });
  const body = await response.json().catch(() => null);
  expect(response.ok, `${init.method ?? 'GET'} ${path}: ${JSON.stringify(body)}`).toBeTruthy();
  return body;
}

test('browser AI generation consumes one shared Free credit and shows generated draft', async ({ page }) => {
  expect((await fetch(`${SB}/auth/v1/health`)).ok).toBeTruthy();
  expect((await fetch('http://127.0.0.1:8791/health')).status).toBe(405);
  const email = `p5-ai-${Date.now()}@example.com`;
  const password = 'Password123!';
  const user = await rest('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true }) });
  let workspaceId = '';
  try {
    const workspace = await rest(`/rest/v1/workspaces?select=id,billing_account_id&owner_user_id=eq.${user.id}&is_personal=is.true`);
    workspaceId = workspace[0].id;
    const billingId = workspace[0].billing_account_id;
    await page.goto(`${APP}/signin`);
    await page.locator('input[type="email"]').fill(email);
    await page.locator('input[type="password"]').fill(password);
    await page.getByRole('button', { name: /masuk|sign in|login/i }).click();
    await page.waitForURL((url) => !url.toString().includes('/signin'));
    await page.goto(`${APP}/composer`);
    await page.getByText('Bantu tulis caption (AI draft)').click();
    const topic = `Promo kopi lokal ${Date.now()}`;
    await page.getByPlaceholder(/Topik\/konteks/).fill(topic);
    await page.getByRole('button', { name: 'Generate draf' }).click();
    const generated = page.locator('.composer-ai-result');
    await expect(generated).toContainText('Caption sintetis untuk');
    await expect(generated).toContainText('#lokal');
    const reservations = await rest(`/rest/v1/billing_ai_credit_reservations?select=id,amount,status,billing_account_id&billing_account_id=eq.${billingId}&status=eq.consumed`);
    expect(reservations.length).toBeGreaterThan(0);
    expect(reservations.reduce((sum: number, row: { amount: number }) => sum + row.amount, 0)).toBeGreaterThanOrEqual(1);
    await page.getByRole('button', { name: 'Pakai draf' }).click();
    await expect(page.getByRole('textbox', { name: 'Caption (wajib diisi)' })).toHaveValue(/Caption sintetis/);
  } finally {
    if (workspaceId) {
      await rest(`/rest/v1/billing_ai_credit_reservations?billing_account_id=eq.${(await rest(`/rest/v1/workspaces?select=billing_account_id&id=eq.${workspaceId}`))[0].billing_account_id}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
      await rest(`/rest/v1/workspaces?id=eq.${workspaceId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    }
    await rest(`/auth/v1/admin/users/${user.id}`, { method: 'DELETE' });
  }
});

test('failed Groq response releases reservation and does not consume Free AI credit', async ({ page }) => {
  expect((await fetch(`${SB}/auth/v1/health`)).ok).toBeTruthy();
  const email = `p5-ai-failure-${Date.now()}@example.com`, password = 'Password123!';
  const user = await rest('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true }) });
  let workspaceId = '', billingId = '';
  try {
    const ws = (await rest(`/rest/v1/workspaces?select=id,billing_account_id&owner_user_id=eq.${user.id}&is_personal=is.true`))[0];
    workspaceId = ws.id;
    billingId = ws.billing_account_id;
    await page.goto(`${APP}/signin`);
    await page.locator('input[type="email"]').fill(email);
    await page.locator('input[type="password"]').fill(password);
    await page.getByRole('button', { name: /masuk|sign in|login/i }).click();
    await page.waitForURL((url) => !url.toString().includes('/signin'));
    await page.goto(`${APP}/composer`);
    await page.getByText('Bantu tulis caption (AI draft)').click();
    await page.getByPlaceholder(/Topik\/konteks/).fill(`FAIL_MOCK provider interruption ${Date.now()}`);
    await page.getByRole('button', { name: 'Generate draf' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    const rows = await rest(`/rest/v1/billing_ai_credit_reservations?select=id,status,amount,billing_account_id&billing_account_id=eq.${billingId}`);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row: { status: string }) => row.status !== 'consumed')).toBe(true);
    expect(rows.some((row: { status: string }) => row.status === 'released')).toBe(true);
  } finally {
    if (billingId) await rest(`/rest/v1/billing_ai_credit_reservations?billing_account_id=eq.${billingId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    if (workspaceId) await rest(`/rest/v1/workspaces?id=eq.${workspaceId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    await rest(`/auth/v1/admin/users/${user.id}`, { method: 'DELETE' });
  }
});
