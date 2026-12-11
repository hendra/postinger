import { test, expect } from '@playwright/test';
import fs from 'node:fs';
const APP = 'http://127.0.0.1:5173';
const SB = 'http://127.0.0.1:54321';
const API = 'http://127.0.0.1:8789';
const key = fs.readFileSync('/tmp/opencode/supa_service.txt', 'utf8').trim();
const h = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };
async function rest(path: string, init: RequestInit = {}) {
  const r = await fetch(`${SB}${path}`, { ...init, headers: { ...h, ...(init.headers as Record<string, string> | undefined) } });
  const body = await r.json().catch(() => null);
  expect(r.ok, `${path}: ${JSON.stringify(body)}`).toBeTruthy();
  return body;
}

test('owner creates, uses, and revokes an agent token in browser', async ({ page }) => {
  expect((await fetch(`${SB}/auth/v1/health`)).ok).toBeTruthy();
  const email = `p5-agent-${Date.now()}@example.com`, password = 'Password123!';
  const user = await rest('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true }) });
  let workspaceId = '';
  try {
    workspaceId = (await rest(`/rest/v1/workspaces?select=id&owner_user_id=eq.${user.id}&is_personal=is.true`))[0].id;
    await page.goto(`${APP}/signin`);
    await page.locator('input[type="email"]').fill(email);
    await page.locator('input[type="password"]').fill(password);
    await page.getByRole('button', { name: /masuk|sign in|login/i }).click();
    await page.waitForURL((url) => !url.toString().includes('/signin'));
    await page.goto(`${APP}/settings`);
    const tokenHeading = page.getByRole('heading', { name: 'Token Akses Agen (MCP)' });
    await expect(tokenHeading).toBeVisible();
    await page.getByLabel('Nama token').fill('Phase5 browser read token');
    await page.getByRole('button', { name: 'Buat token' }).click();
    const tokenNotice = page.locator('.alert').filter({ hasText: 'Token baru (salin sekarang)' });
    await expect(tokenNotice).toBeVisible();
    const rawToken = (await tokenNotice.locator('code').innerText()).trim();
    expect(rawToken.length).toBeGreaterThan(20);
    const created = await rest(`/rest/v1/workspace_agent_tokens?select=id,name,scopes,revoked_at,token_hash&workspace_id=eq.${workspaceId}&name=eq.${encodeURIComponent('Phase5 browser read token')}`);
    expect(created).toHaveLength(1);
    expect(created[0].scopes).toContain('read');
    expect(created[0].token_hash).not.toBe(rawToken);

    const mcp = await fetch(`${API}/v1/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${rawToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'phase5', version: '1' } } }) });
    expect(mcp.status).toBe(200);
    expect(await mcp.json()).toMatchObject({ jsonrpc: '2.0', id: 1 });
    const deniedDraft = await fetch(`${API}/v1/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${rawToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'create_draft', arguments: { caption: 'forbidden by read-only token' } } }) });
    const deniedPayload = await deniedDraft.json();
    expect(deniedDraft.status).toBe(200);
    expect(deniedPayload.result.content[0].text).toContain('insufficient scope');
    page.on('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Cabut' }).click();
    await expect(page.locator('.alert.ok')).toContainText('Token dicabut');
    const denied = await fetch(`${API}/v1/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${rawToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) });
    expect(denied.status).toBe(401);
    const state = await rest(`/rest/v1/workspace_agent_tokens?select=id,revoked_at&workspace_id=eq.${workspaceId}&id=eq.${created[0].id}`);
    expect(state).toHaveLength(1);
    expect(state[0].revoked_at).toBeTruthy();

    const account = (await rest('/rest/v1/social_accounts', { method: 'POST', body: JSON.stringify({
      user_id: user.id,
      workspace_id: workspaceId,
      platform: 'facebook',
      platform_account_id: `synthetic-api-${user.id}`,
      account_name: 'Synthetic API Facebook',
      status: 'connected',
      encrypted_access_token: 'synthetic-only',
    }) }))[0];
    await page.getByLabel('Nama token').fill('Phase5 REST draft and schedule scopes');
    await page.getByLabel('draft').check();
    await page.getByLabel('schedule').check();
    await page.getByRole('button', { name: 'Buat token' }).click();
    const scopedNotice = page.locator('.alert').filter({ hasText: 'Token baru (salin sekarang)' });
    await expect(scopedNotice).toBeVisible();
    const scopedRawToken = (await scopedNotice.locator('code').innerText()).trim();
    const scopedRows = await rest(`/rest/v1/workspace_agent_tokens?select=id,scopes,revoked_at&workspace_id=eq.${workspaceId}&name=eq.${encodeURIComponent('Phase5 REST draft and schedule scopes')}`);
    expect(scopedRows).toHaveLength(1);
    expect(scopedRows[0].scopes.sort()).toEqual(['draft', 'read', 'schedule']);

    const draftCaption = `REST token draft ${Date.now()}`;
    const draftResponse = await fetch(`${API}/v1/api/posts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${scopedRawToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ caption: draftCaption, status: 'draft' }),
    });
    expect(draftResponse.status).toBe(201);
    const draftPayload = await draftResponse.json();
    const persistedDraft = await rest(`/rest/v1/posts?select=id,caption,status,scheduled_at&workspace_id=eq.${workspaceId}&caption=eq.${encodeURIComponent(draftCaption)}`);
    expect(persistedDraft).toMatchObject([{ id: draftPayload.post.id, caption: draftCaption, status: 'draft', scheduled_at: null }]);

    const scheduledCaption = `REST token scheduled ${Date.now()}`;
    const scheduledAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const scheduleResponse = await fetch(`${API}/v1/api/posts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${scopedRawToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ caption: scheduledCaption, scheduledAt, targetAccountIds: [account.id] }),
    });
    expect(scheduleResponse.status).toBe(201);
    const schedulePayload = await scheduleResponse.json();
    const persistedSchedule = await rest(`/rest/v1/posts?select=id,caption,status,scheduled_at&workspace_id=eq.${workspaceId}&caption=eq.${encodeURIComponent(scheduledCaption)}`);
    expect(persistedSchedule).toMatchObject([{ id: schedulePayload.post.id, caption: scheduledCaption, status: 'scheduled' }]);
    expect(Date.parse(persistedSchedule[0].scheduled_at)).toBeGreaterThan(Date.now());
    const persistedTarget = await rest(`/rest/v1/post_targets?select=platform,status&post_id=eq.${schedulePayload.post.id}`);
    expect(persistedTarget).toMatchObject([{ platform: 'facebook', status: 'pending' }]);

    const publishDenied = await fetch(`${API}/v1/api/posts/${schedulePayload.post.id}/publish`, {
      method: 'POST', headers: { Authorization: `Bearer ${scopedRawToken}` },
    });
    expect(publishDenied.status).toBe(403);
    const scopedTokenRow = page.locator('.tz-item').filter({ hasText: 'Phase5 REST draft and schedule scopes' });
    await scopedTokenRow.getByRole('button', { name: 'Cabut' }).click();
    await expect(scopedTokenRow).toContainText('dicabut');
  } finally {
    if (workspaceId) await rest(`/rest/v1/workspace_agent_tokens?workspace_id=eq.${workspaceId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }).catch(() => null);
    if (workspaceId) await rest(`/rest/v1/workspaces?id=eq.${workspaceId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    await rest(`/auth/v1/admin/users/${user.id}`, { method: 'DELETE' });
  }
});
