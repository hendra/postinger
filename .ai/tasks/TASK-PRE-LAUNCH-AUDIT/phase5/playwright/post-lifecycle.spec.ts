import { test, expect } from '@playwright/test';
import fs from 'node:fs';

const APP = 'http://127.0.0.1:5173';
const API = 'http://127.0.0.1:54321';
const serviceKey = fs.readFileSync('/tmp/opencode/supa_service.txt', 'utf8').trim();

const adminHeaders = {
  apikey: serviceKey,
  Authorization: `Bearer ${serviceKey}`,
  'Content-Type': 'application/json',
  Prefer: 'return=representation',
};

async function adminJson(path: string, init: RequestInit = {}) {
  const response = await fetch(`${API}${path}`, {
    ...init,
    headers: { ...adminHeaders, ...(init.headers as Record<string, string> | undefined) },
  });
  const body = await response.json().catch(() => null);
  expect(response.ok, `${init.method ?? 'GET'} ${path}: ${JSON.stringify(body)}`).toBeTruthy();
  return body;
}

test('Free owner creates, edits, and schedules a Facebook text post', async ({ page }) => {
  // Verify the fixture target is the local disposable Supabase before writing test data.
  expect(API).toMatch(/^http:\/\/127\.0\.0\.1:54321$/);
  const health = await fetch(`${API}/auth/v1/health`);
  expect(health.ok).toBeTruthy();

  const email = `p5-post-lifecycle-${Date.now()}@example.com`;
  const password = 'Password123!';
  const user = await adminJson('/auth/v1/admin/users', {
    method: 'POST',
    body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { name: 'Post Lifecycle E2E' } }),
  });
  let accountId: string | undefined;
  let workspaceId: string | undefined;
  let postId: string | undefined;

  try {
    const workspaces = await adminJson(`/rest/v1/workspaces?select=id&owner_user_id=eq.${user.id}&is_personal=is.true`);
    expect(workspaces).toHaveLength(1);
    workspaceId = workspaces[0].id;
    const account = await adminJson('/rest/v1/social_accounts', {
      method: 'POST',
      body: JSON.stringify({
        user_id: user.id,
        workspace_id: workspaceId,
        platform: 'facebook',
        platform_account_id: `synthetic-${user.id}`,
        account_name: 'Synthetic Facebook (E2E)',
        status: 'connected',
        encrypted_access_token: 'synthetic-test-token',
      }),
    });
    expect(account).toHaveLength(1);
    accountId = account[0].id;
    await page.goto(`${APP}/signin`, { waitUntil: 'networkidle' });
    await page.locator('input[type="email"], input[name="email"]').first().fill(email);
    await page.locator('input[type="password"]').first().fill(password);
    await page.getByRole('button', { name: /masuk|sign in|login/i }).first().click();
    await page.waitForURL((url) => !url.toString().includes('/signin'));

    await page.goto(`${APP}/composer`, { waitUntil: 'networkidle' });
    const initialCaption = `Draft lifecycle ${Date.now()}`;
    const updatedCaption = `${initialCaption} edited`;
    await page.getByLabel(/caption/i).fill(initialCaption);
    const fbAccount = page.locator('label.choice').filter({ hasText: 'Synthetic Facebook (E2E)' });
    await expect(fbAccount).toBeVisible();
    await fbAccount.locator('input[type="checkbox"]').check();
    await page.getByRole('button', { name: 'Simpan sebagai Draf' }).click();
    await expect(page).toHaveURL(/filter=draft/, { timeout: 15000 });
    await expect(page.locator('body')).toContainText(initialCaption);

    let rows = await adminJson(`/rest/v1/posts?select=id,caption,status,scheduled_at,user_id&user_id=eq.${user.id}&caption=eq.${encodeURIComponent(initialCaption)}`);
    expect(rows).toHaveLength(1);
    postId = rows[0].id;
    expect(rows[0].status).toBe('draft');
    let targets = await adminJson(`/rest/v1/post_targets?select=id,post_id,social_account_id,platform,status&post_id=eq.${postId}`);
    expect(targets).toHaveLength(1);
    expect(targets[0]).toMatchObject({ social_account_id: accountId, platform: 'facebook' });
    expect(targets[0].status).toBe('pending');

    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.locator('body')).toContainText(initialCaption);
    const draftCard = page.locator('article, [data-post-id]').filter({ hasText: initialCaption }).first();
    await expect(draftCard).toBeVisible();
    await draftCard.getByRole('link', { name: /edit|ubah/i }).click();
    await expect(page).toHaveURL(/\/composer\?edit=/);
    await page.getByRole('textbox', { name: 'Caption (wajib diisi)' }).fill(updatedCaption);
    await page.getByRole('button', { name: 'Simpan sebagai Draf' }).click();
    await page.waitForURL(/filter=draft/, { timeout: 15000 });
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.locator('body')).toContainText(updatedCaption);

    rows = await adminJson(`/rest/v1/posts?select=id,caption,status,scheduled_at,user_id&user_id=eq.${user.id}&id=eq.${postId}`);
    expect(rows).toHaveLength(1);
    expect(rows[0].caption).toBe(updatedCaption);
    expect(rows[0].status).toBe('draft');

    await page.goto(`${APP}/composer?edit=${postId}`, { waitUntil: 'networkidle' });
    await expect(page.getByRole('textbox', { name: 'Caption (wajib diisi)' })).toHaveValue(updatedCaption);
    await page.getByRole('button', { name: 'Jadwalkan', exact: true }).click();
    const scheduleInput = page.locator('input[type="datetime-local"]');
    const future = new Date(Date.now() + 60 * 60 * 1000);
    future.setMinutes(future.getMinutes() - future.getMinutes() % 5, 0, 0);
    const localFuture = `${future.getFullYear()}-${String(future.getMonth() + 1).padStart(2, '0')}-${String(future.getDate()).padStart(2, '0')}T${String(future.getHours()).padStart(2, '0')}:${String(future.getMinutes()).padStart(2, '0')}`;
    await scheduleInput.fill(localFuture);
    await page.getByRole('button', { name: 'Jadwalkan Postingan' }).click();
    await page.waitForURL((url) => !url.toString().includes('/composer'), { timeout: 15000 });
    await page.goto(`${APP}/?filter=scheduled`, { waitUntil: 'networkidle' });
    await expect(page.locator('body')).toContainText(updatedCaption);

    rows = await adminJson(`/rest/v1/posts?select=id,caption,status,scheduled_at,user_id&user_id=eq.${user.id}&id=eq.${postId}`);
    expect(rows).toHaveLength(1);
    expect(rows[0].caption).toBe(updatedCaption);
    expect(rows[0].status).toBe('scheduled');
    expect(Date.parse(rows[0].scheduled_at)).toBeGreaterThan(Date.now());
    targets = await adminJson(`/rest/v1/post_targets?select=id,post_id,social_account_id,platform,status&post_id=eq.${postId}`);
    expect(targets).toHaveLength(1);
    expect(targets[0]).toMatchObject({ social_account_id: accountId, platform: 'facebook', status: 'pending' });
  } finally {
    if (postId) await adminJson(`/rest/v1/posts?id=eq.${postId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    if (accountId) await adminJson(`/rest/v1/social_accounts?id=eq.${accountId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    if (workspaceId) await adminJson(`/rest/v1/workspaces?id=eq.${workspaceId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    await adminJson(`/auth/v1/admin/users/${user.id}`, { method: 'DELETE' });
  }
});
