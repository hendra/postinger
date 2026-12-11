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
test('expired Plus trial falls back to Free limits without deleting workspace content', async ({ page }) => {
  expect((await fetch(`${SB}/auth/v1/health`)).ok).toBeTruthy();
  const email = `p5-subscription-${Date.now()}@example.com`, password = 'Password123!';
  const user = await rest('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true }) });
  let workspaceId = '', postId = '';
  try {
    const workspace = (await rest(`/rest/v1/workspaces?select=id,billing_account_id&owner_user_id=eq.${user.id}&is_personal=is.true`))[0];
    workspaceId = workspace.id;
    const caption = `Preserve after expiry ${Date.now()}`;
    postId = (await rest('/rest/v1/posts', { method: 'POST', body: JSON.stringify({ user_id: user.id, workspace_id: workspaceId, caption, scheduled_at: new Date(Date.now()+86400000).toISOString(), status: 'draft', media_asset_ids: [] }) }))[0].id;
    await rest(`/rest/v1/billing_accounts?id=eq.${workspace.billing_account_id}`, { method: 'PATCH', body: JSON.stringify({ plan: 'plus', plan_status: 'trialing', trial_started_at: new Date(Date.now()-15*86400000).toISOString(), trial_ends_at: new Date(Date.now()-86400000).toISOString(), trial_used_plans: ['plus'] }) });
    await page.goto(`${APP}/signin`);
    await page.locator('input[type="email"]').fill(email);
    await page.locator('input[type="password"]').fill(password);
    await page.getByRole('button', { name: /masuk|sign in|login/i }).click();
    await page.waitForURL((url) => !url.toString().includes('/signin'));
    await page.goto(`${APP}/settings`);
    await expect(page.getByRole('status')).toContainText(/berakhir|Free/i);
    await expect(page.locator('body')).toContainText(/0 \/ 5|API Keys/i);
    const usageResponse = await page.evaluate(async (id) => {
      const session = Object.values(localStorage).map((x) => { try { return JSON.parse(x as string); } catch { return null; } }).find((x) => x?.access_token);
      return fetch(`http://127.0.0.1:8789/v1/workspaces/${id}/usage`, { headers: { Authorization: `Bearer ${session.access_token}` } }).then((r) => r.json());
    }, workspaceId);
    expect(usageResponse.plan).toBe('free');
    const preserved = await rest(`/rest/v1/posts?select=id,caption,status&id=eq.${postId}`);
    expect(preserved).toHaveLength(1);
    expect(preserved[0].caption).toBe(caption);
  } finally {
    if (workspaceId) await rest(`/rest/v1/workspaces?id=eq.${workspaceId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    await rest(`/auth/v1/admin/users/${user.id}`, { method: 'DELETE' });
  }
});
