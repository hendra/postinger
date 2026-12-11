import { test, expect } from '@playwright/test';
import fs from 'node:fs';
const APP = 'http://127.0.0.1:5173', SB = 'http://127.0.0.1:54321';
const key = fs.readFileSync('/tmp/opencode/supa_service.txt', 'utf8').trim();
const h = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };
async function rest(path: string, init: RequestInit = {}) {
  const r = await fetch(`${SB}${path}`, { ...init, headers: { ...h, ...(init.headers as Record<string, string> | undefined) } });
  const body = await r.json().catch(() => null);
  expect(r.ok, `${init.method ?? 'GET'} ${path}: ${JSON.stringify(body)}`).toBeTruthy();
  return body;
}
test('overdue paused target requires explicit UI reschedule before resume', async ({ page }) => {
  expect((await fetch(`${SB}/auth/v1/health`)).ok).toBeTruthy();
  const email = `p5-paused-${Date.now()}@example.com`, password = 'Password123!';
  const user = await rest('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true }) });
  let workspaceId = '', accountId = '', postId = '', targetId = '';
  try {
    workspaceId = (await rest(`/rest/v1/workspaces?select=id&owner_user_id=eq.${user.id}&is_personal=is.true`))[0].id;
    accountId = (await rest('/rest/v1/social_accounts', { method: 'POST', body: JSON.stringify({ user_id: user.id, workspace_id: workspaceId, platform: 'facebook', platform_account_id: `synthetic-${user.id}`, account_name: 'Paused FB', status: 'connected', encrypted_access_token: 'synthetic' }) }))[0].id;
    const caption = `Paused reschedule ${Date.now()}`;
    postId = (await rest('/rest/v1/posts', { method: 'POST', body: JSON.stringify({ user_id: user.id, workspace_id: workspaceId, caption, scheduled_at: new Date(Date.now() - 60000).toISOString(), status: 'scheduled', media_asset_ids: [] }) }))[0].id;
    targetId = (await rest('/rest/v1/post_targets', { method: 'POST', body: JSON.stringify({ user_id: user.id, workspace_id: workspaceId, post_id: postId, social_account_id: accountId, platform: 'facebook', status: 'paused' }) }))[0].id;

    await page.goto(`${APP}/signin`);
    await page.locator('input[type="email"]').fill(email);
    await page.locator('input[type="password"]').fill(password);
    await page.getByRole('button', { name: /masuk|sign in|login/i }).click();
    await page.waitForURL((url) => !url.toString().includes('/signin'));
    await page.goto(`${APP}/`);
    const card = page.locator('article.queue-card').filter({ hasText: caption });
    await expect(card).toBeVisible();
    await expect(card).toContainText(/Jeda|Dijeda|Paused/i);
    await card.getByRole('button', { name: 'Lanjutkan' }).click();
    await expect(page.getByRole('alert')).toContainText(/jadwal|dijadwalkan ulang|lewat/i);
    let target = await rest(`/rest/v1/post_targets?select=status&id=eq.${targetId}`);
    expect(target[0].status).toBe('paused');

    await card.getByRole('link', { name: 'Jadwalkan ulang' }).click();
    await expect(page).toHaveURL(new RegExp(`/composer\\?edit=${postId}`));
    const dt = new Date(Date.now() + 60 * 60 * 1000);
    dt.setMinutes(dt.getMinutes() - dt.getMinutes() % 5, 0, 0);
    const local = `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}T${String(dt.getHours()).padStart(2,'0')}:${String(dt.getMinutes()).padStart(2,'0')}`;
    await page.locator('input[type="datetime-local"]').fill(local);
    await page.getByRole('button', { name: 'Simpan Perubahan' }).click();
    await page.waitForURL((url) => !url.toString().includes('/composer'));
    const post = await rest(`/rest/v1/posts?select=scheduled_at,status&id=eq.${postId}`);
    expect(post[0].status).toBe('scheduled');
    expect(Date.parse(post[0].scheduled_at)).toBeGreaterThan(Date.now());
    await page.goto(`${APP}/`);
    const scheduledCard = page.locator('article.queue-card').filter({ hasText: caption });
    await scheduledCard.getByRole('button', { name: 'Lanjutkan' }).click();
    await expect(page.locator('.alert.ok')).toContainText('Target publikasi dilanjutkan');
    target = await rest(`/rest/v1/post_targets?select=status&id=eq.${targetId}`);
    expect(target[0].status).toBe('pending');
    const duplicateResume = await page.evaluate(async ({ postId, targetId }) => {
      const session = Object.values(localStorage)
        .map((value) => { try { return JSON.parse(value as string); } catch { return null; } })
        .find((value) => value?.access_token);
      return fetch(`http://127.0.0.1:8789/v1/posts/${postId}/targets/${targetId}/resume`, {
        method: 'POST', headers: { Authorization: `Bearer ${session.access_token}` },
      }).then((response) => response.status);
    }, { postId, targetId });
    expect(duplicateResume).toBe(409);
    target = await rest(`/rest/v1/post_targets?select=status&id=eq.${targetId}`);
    expect(target[0].status).toBe('pending');
  } finally {
    if (workspaceId) await rest(`/rest/v1/workspaces?id=eq.${workspaceId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    await rest(`/auth/v1/admin/users/${user.id}`, { method: 'DELETE' });
  }
});

test('paused targets stay blocked for unavailable platforms and revoked accounts', async ({ page }) => {
  expect((await fetch(`${SB}/auth/v1/health`)).ok).toBeTruthy();
  const email = `p5-paused-entitlement-${Date.now()}@example.com`, password = 'Password123!';
  const user = await rest('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true }) });
  let workspaceId = '';
  const targetIds: string[] = [];
  try {
    workspaceId = (await rest(`/rest/v1/workspaces?select=id&owner_user_id=eq.${user.id}&is_personal=is.true`))[0].id;
    const accounts = await rest('/rest/v1/social_accounts', { method: 'POST', body: JSON.stringify([
      { user_id: user.id, workspace_id: workspaceId, platform: 'threads', platform_account_id: `synthetic-threads-${user.id}`, account_name: 'Synthetic Threads', status: 'connected', encrypted_access_token: 'synthetic' },
      { user_id: user.id, workspace_id: workspaceId, platform: 'facebook', platform_account_id: `synthetic-revoked-${user.id}`, account_name: 'Synthetic Revoked FB', status: 'connected', encrypted_access_token: 'synthetic' },
    ]) });
    const posts = await rest('/rest/v1/posts', { method: 'POST', body: JSON.stringify([
      { user_id: user.id, workspace_id: workspaceId, caption: `Threads paused ${Date.now()}`, scheduled_at: new Date(Date.now() + 3_600_000).toISOString(), status: 'scheduled', media_asset_ids: [] },
      { user_id: user.id, workspace_id: workspaceId, caption: `Revoked paused ${Date.now()}`, scheduled_at: new Date(Date.now() + 7_200_000).toISOString(), status: 'scheduled', media_asset_ids: [] },
    ]) });
    const targets = await rest('/rest/v1/post_targets', { method: 'POST', body: JSON.stringify([
      { user_id: user.id, workspace_id: workspaceId, post_id: posts[0].id, social_account_id: accounts[0].id, platform: 'threads', status: 'paused' },
      { user_id: user.id, workspace_id: workspaceId, post_id: posts[1].id, social_account_id: accounts[1].id, platform: 'facebook', status: 'paused' },
    ]) });
    targetIds.push(...targets.map((target: any) => target.id));
    await rest(`/rest/v1/social_accounts?id=eq.${accounts[1].id}`, { method: 'PATCH', body: JSON.stringify({ status: 'revoked', encrypted_access_token: null }) });

    await page.goto(`${APP}/signin`);
    await page.locator('input[type="email"]').fill(email);
    await page.locator('input[type="password"]').fill(password);
    await page.getByRole('button', { name: /masuk|sign in|login/i }).click();
    await page.waitForURL((url) => !url.toString().includes('/signin'));
    await page.goto(`${APP}/`);
    const threadsCard = page.locator('article.queue-card').filter({ hasText: posts[0].caption });
    await threadsCard.locator('span.target-chip').filter({ hasText: 'Threads' }).getByRole('button', { name: 'Lanjutkan' }).click();
    await expect(page.getByRole('alert')).toContainText('belum tersedia');
    const threadsState = await rest(`/rest/v1/post_targets?select=status&id=eq.${targets[0].id}`);
    expect(threadsState[0].status).toBe('paused');

    const revokedCard = page.locator('article.queue-card').filter({ hasText: posts[1].caption });
    await revokedCard.locator('span.target-chip').filter({ hasText: 'Synthetic Revoked FB' }).getByRole('button', { name: 'Lanjutkan' }).click();
    await expect(page.getByRole('alert')).toContainText('Batas akun media sosial');
    const revokedState = await rest(`/rest/v1/post_targets?select=status&id=eq.${targets[1].id}`);
    expect(revokedState[0].status).toBe('paused');
  } finally {
    if (workspaceId) await rest(`/rest/v1/workspaces?id=eq.${workspaceId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    await rest(`/auth/v1/admin/users/${user.id}`, { method: 'DELETE' });
  }
});
