import { test, expect } from '@playwright/test';
import fs from 'node:fs';
const APP = 'http://127.0.0.1:5173', SB = 'http://127.0.0.1:54321';
const key = fs.readFileSync('/tmp/opencode/supa_service.txt', 'utf8').trim();
const h = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };
async function rest(path: string, init: RequestInit = {}) {
  const r = await fetch(`${SB}${path}`, { ...init, headers: { ...h, ...(init.headers as Record<string, string> | undefined) } });
  const body = await r.json().catch(() => null);
  expect(r.ok, `${path}: ${JSON.stringify(body)}`).toBeTruthy();
  return body;
}

async function browserUsage(page: import('@playwright/test').Page, workspaceId: string) {
  return page.evaluate(async (id) => {
    const session = Object.values(localStorage)
      .map((value) => { try { return JSON.parse(value as string); } catch { return null; } })
      .find((value) => value?.access_token);
    const response = await fetch(`http://127.0.0.1:8789/v1/workspaces/${id}/usage`, {
      headers: { Authorization: `Bearer ${session.access_token}` },
    });
    return response.json();
  }, workspaceId);
}

test('Free usage is displayed and owner can activate a Plus trial', async ({ page }) => {
  expect((await fetch(`${SB}/auth/v1/health`)).ok).toBeTruthy();
  const email = `p5-plan-${Date.now()}@example.com`, password = 'Password123!';
  const user = await rest('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true }) });
  let workspaceId = '';
  try {
    workspaceId = (await rest(`/rest/v1/workspaces?select=id,plan,plan_status&owner_user_id=eq.${user.id}&is_personal=is.true`))[0].id;
    const initial = await rest(`/rest/v1/workspaces?select=plan,plan_status&id=eq.${workspaceId}`);
    expect(initial[0]).toMatchObject({ plan: 'free', plan_status: 'active' });
    await page.goto(`${APP}/signin`);
    await page.locator('input[type="email"]').fill(email);
    await page.locator('input[type="password"]').fill(password);
    await page.getByRole('button', { name: /masuk|sign in|login/i }).click();
    await page.waitForURL((url) => !url.toString().includes('/signin'));
    await page.goto(`${APP}/settings`);
    await expect(page.locator('body')).toContainText('Kredit AI Bulan Ini');
    await expect(page.locator('body')).toContainText('Penyimpanan Media');
    await expect(page.locator('body')).toContainText(/5 GB|500 MB|500 MiB/i);
    expect(await browserUsage(page, workspaceId)).toMatchObject({
      plan: 'free',
      limits: { maxUsers: 1, maxSocialAccounts: 5, maxSocialAccountsPerPlatform: 3, maxWorkspaces: 1, maxPublicationsPerDay: 10, maxPublicationsPerMonth: 100, maxActiveScheduledPublications: 30, maxAiCreditsPerMonth: 30, maxApiKeys: 5, apiRequestsPerMonth: 5000, maxStorageBytes: 524288000, analyticsHistoryDays: 30 },
    });
    const upgrade = page.getByRole('link', { name: 'Upgrade Paket' });
    await expect(upgrade).toHaveAttribute('href', /mailto:|https?:/);
    await page.getByRole('button', { name: /Mulai Uji Coba 14 Hari — Plus/ }).click();
    await expect(page.locator('.alert.ok')).toContainText(/uji coba|aktif/i);
    const upgraded = await rest(`/rest/v1/workspaces?select=plan,plan_status,trial_started_at,trial_ends_at,trial_used_plans&id=eq.${workspaceId}`);
    expect(upgraded).toHaveLength(1);
    expect(upgraded[0].plan).toBe('plus');
    expect(upgraded[0].plan_status).toBe('trialing');
    expect(upgraded[0].trial_used_plans).toContain('plus');
    expect(Date.parse(upgraded[0].trial_ends_at)).toBeGreaterThan(Date.now());
    await page.reload();
    await expect(page.locator('body')).toContainText('Plus · Rp 149rb/bln');
    await expect(page.locator('body')).toContainText('Uji Coba 14 Hari');
    expect(await browserUsage(page, workspaceId)).toMatchObject({
      plan: 'plus',
      limits: { maxUsers: 3, maxSocialAccounts: 10, maxSocialAccountsPerPlatform: 5, maxWorkspaces: 3, maxPublicationsPerDay: 100, maxPublicationsPerMonth: 3000, maxActiveScheduledPublications: 300, maxAiCreditsPerMonth: 300, maxApiKeys: 5, apiRequestsPerMonth: 30000, maxStorageBytes: 5368709120, analyticsHistoryDays: 180 },
    });
  } finally {
    if (workspaceId) await rest(`/rest/v1/workspaces?id=eq.${workspaceId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    await rest(`/auth/v1/admin/users/${user.id}`, { method: 'DELETE' });
  }
});

test('Pro entitlement boundary values are returned by the real usage route and rendered in Settings', async ({ page }) => {
  expect((await fetch(`${SB}/auth/v1/health`)).ok).toBeTruthy();
  const email = `p5-plan-pro-${Date.now()}@example.com`, password = 'Password123!';
  const user = await rest('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true }) });
  let workspaceId = '';
  try {
    const workspace = (await rest(`/rest/v1/workspaces?select=id,billing_account_id&owner_user_id=eq.${user.id}&is_personal=is.true`))[0];
    workspaceId = workspace.id;
    await rest(`/rest/v1/billing_accounts?id=eq.${workspace.billing_account_id}`, { method: 'PATCH', body: JSON.stringify({ plan: 'pro', plan_status: 'active', billing_interval: 'monthly' }) });
    await page.goto(`${APP}/signin`);
    await page.locator('input[type="email"]').fill(email);
    await page.locator('input[type="password"]').fill(password);
    await page.getByRole('button', { name: /masuk|sign in|login/i }).click();
    await page.waitForURL((url) => !url.toString().includes('/signin'));
    await page.goto(`${APP}/settings`);
    await expect(page.locator('body')).toContainText('Pro · Rp 299rb/bln');
    await expect(page.locator('body')).toContainText(/20 GB|20 GiB/i);
    expect(await browserUsage(page, workspaceId)).toMatchObject({
      plan: 'pro',
      limits: { maxUsers: 10, maxSocialAccounts: 25, maxSocialAccountsPerPlatform: 10, maxWorkspaces: 10, maxPublicationsPerDay: 300, maxPublicationsPerMonth: 9000, maxActiveScheduledPublications: 1000, maxAiCreditsPerMonth: 1000, maxApiKeys: 10, apiRequestsPerMonth: 100000, maxStorageBytes: 21474836480, analyticsHistoryDays: 365 },
    });
  } finally {
    if (workspaceId) await rest(`/rest/v1/workspaces?id=eq.${workspaceId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    await rest(`/auth/v1/admin/users/${user.id}`, { method: 'DELETE' });
  }
});
