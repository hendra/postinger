import { test, expect } from '@playwright/test';
import fs from 'node:fs';

const APP = 'http://127.0.0.1:5173';
const SB = 'http://127.0.0.1:54321';
const OBJECT_STORE = 'http://127.0.0.1:8790';
const key = fs.readFileSync('/tmp/opencode/supa_service.txt', 'utf8').trim();
const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };

async function rest(path: string, init: RequestInit = {}) {
  const response = await fetch(`${SB}${path}`, { ...init, headers: { ...headers, ...(init.headers as Record<string, string> | undefined) } });
  const body = await response.json().catch(() => null);
  expect(response.ok, `${init.method ?? 'GET'} ${path}: ${JSON.stringify(body)}`).toBeTruthy();
  return body;
}

test('Free user uploads and attaches synthetic PNG; unsupported media is rejected', async ({ page }) => {
  expect(SB).toBe('http://127.0.0.1:54321');
  expect((await fetch(`${SB}/auth/v1/health`)).ok).toBeTruthy();
  expect((await fetch('http://127.0.0.1:8790/')).status).toBe(404); // isolated local object mock, not a remote bucket
  const email = `p5-media-${Date.now()}@example.com`;
  const password = 'Password123!';
  const user = await rest('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true }) });
  let workspaceId: string | undefined;
  let accountId: string | undefined;
  let postId: string | undefined;
  let videoPostId: string | undefined;
  let assetIds: string[] = [];
  try {
    const workspaces = await rest(`/rest/v1/workspaces?select=id&owner_user_id=eq.${user.id}&is_personal=is.true`);
    workspaceId = workspaces[0].id;
    const accounts = await rest('/rest/v1/social_accounts', { method: 'POST', body: JSON.stringify({ user_id: user.id, workspace_id: workspaceId, platform: 'facebook', platform_account_id: `synthetic-${user.id}`, account_name: 'Synthetic FB media', status: 'connected', encrypted_access_token: 'synthetic' }) });
    accountId = accounts[0].id;

    await page.goto(`${APP}/signin`);
    await page.locator('input[type="email"]').fill(email);
    await page.locator('input[type="password"]').fill(password);
    await page.getByRole('button', { name: /masuk|sign in|login/i }).click();
    await page.waitForURL((url) => !url.toString().includes('/signin'));
    await page.goto(`${APP}/composer`);

    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pXcAAAAASUVORK5CYII=', 'base64');
    await page.locator('input[type="file"]').setInputFiles({ name: 'phase5-image.png', mimeType: 'image/png', buffer: png });
    const accountChoice = page.locator('label.choice').filter({ hasText: 'Synthetic FB media' });
    await accountChoice.locator('input[type="checkbox"]').check();
    const caption = `Media attached ${Date.now()}`;
    await page.getByRole('textbox', { name: 'Caption (wajib diisi)' }).fill(caption);
    await page.getByRole('button', { name: 'Simpan sebagai Draf' }).click();
    await page.waitForURL(/filter=draft/);
    const posts = await rest(`/rest/v1/posts?select=id,caption,status,media_asset_ids&workspace_id=eq.${workspaceId}&caption=eq.${encodeURIComponent(caption)}`);
    expect(posts).toHaveLength(1);
    postId = posts[0].id;
    expect(posts[0].status).toBe('draft');
    expect(posts[0].media_asset_ids).toHaveLength(1);
    assetIds = posts[0].media_asset_ids;
    const assets = await rest(`/rest/v1/media_assets?select=id,status,size_bytes,content_type,attached_post_id&workspace_id=eq.${workspaceId}&id=eq.${assetIds[0]}`);
    expect(assets).toHaveLength(1);
    expect(assets[0]).toMatchObject({ status: 'attached', content_type: 'image/png', attached_post_id: postId });
    expect(assets[0].size_bytes).toBe(png.length);

    await page.reload();
    await expect(page.locator('body')).toContainText(caption);
    await page.goto(`${APP}/media`);
    await expect(page.locator('body')).toContainText('Sudah dipakai');

    const videoBytes = Buffer.from('synthetic local video bytes');
    const videoCaption = `Video media attached ${Date.now()}`;
    await page.goto(`${APP}/composer`);
    await page.locator('input[type="file"]').setInputFiles({ name: 'phase5-video.mp4', mimeType: 'video/mp4', buffer: videoBytes });
    await page.locator('label.choice').filter({ hasText: 'Synthetic FB media' }).locator('input[type="checkbox"]').check();
    await page.getByRole('textbox', { name: 'Caption (wajib diisi)' }).fill(videoCaption);
    await page.getByRole('button', { name: 'Simpan sebagai Draf' }).click();
    await page.waitForURL(/filter=draft/);
    const videoPosts = await rest(`/rest/v1/posts?select=id,caption,status,media_asset_ids&workspace_id=eq.${workspaceId}&caption=eq.${encodeURIComponent(videoCaption)}`);
    expect(videoPosts).toHaveLength(1);
    videoPostId = videoPosts[0].id;
    expect(videoPosts[0].status).toBe('draft');
    const videoAssets = await rest(`/rest/v1/media_assets?select=id,object_key,status,size_bytes,content_type,attached_post_id&workspace_id=eq.${workspaceId}&id=eq.${videoPosts[0].media_asset_ids[0]}`);
    expect(videoAssets).toHaveLength(1);
    expect(videoAssets[0]).toMatchObject({ status: 'attached', size_bytes: videoBytes.length, content_type: 'video/mp4', attached_post_id: videoPostId });
    expect((await fetch(`${OBJECT_STORE}/postinger-test-bucket/${videoAssets[0].object_key}`, { method: 'HEAD' })).ok).toBeTruthy();

    await page.goto(`${APP}/composer`);
    await page.locator('input[type="file"]').setInputFiles({ name: 'unsupported.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') });
    await expect(page.getByRole('alert')).toContainText(/tidak didukung|format|file/i);

    await page.goto(`${APP}/composer`);
    await page.locator('input[type="file"]').setInputFiles({ name: 'fail-upload.png', mimeType: 'image/png', buffer: png });
    await page.locator('label.choice').filter({ hasText: 'Synthetic FB media' }).locator('input[type="checkbox"]').check();
    await page.getByRole('textbox', { name: 'Caption (wajib diisi)' }).fill(`Failed upload ${Date.now()}`);
    await page.getByRole('button', { name: 'Simpan sebagai Draf' }).click();
    await expect(page.getByRole('alert')).toContainText('Upload gagal');
    const pending = await rest(`/rest/v1/media_assets?select=id,status&workspace_id=eq.${workspaceId}&status=eq.pending`);
    expect(pending).toHaveLength(0);

    // Verify failed object deletion retains the reservation and can be retried.
    const objectKey = `uploads/${user.id}/delete-retry-${Date.now()}.png`;
    const objectUrl = `${OBJECT_STORE}/postinger-test-bucket/${objectKey}`;
    const stored = await fetch(objectUrl, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: png });
    expect(stored.ok).toBeTruthy();
    const deleteAsset = (await rest('/rest/v1/media_assets', { method: 'POST', body: JSON.stringify({
      user_id: user.id,
      workspace_id: workspaceId,
      object_key: objectKey,
      content_type: 'image/png',
      size_bytes: png.length,
      status: 'pending',
    }) }))[0];
    expect(deleteAsset.status).toBe('pending');
    expect((await fetch(objectUrl, { method: 'HEAD' })).ok).toBeTruthy();

    await fetch(`${OBJECT_STORE}/__control`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ failDelete: true }) });
    await page.goto(`${APP}/media`);
    await expect(page.locator('body')).toContainText('Belum dipakai');
    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Hapus' }).click();
    await expect(page.locator('.alert.error')).toContainText('Kuota tetap ditahan');
    const retained = await rest(`/rest/v1/media_assets?select=id,status,size_bytes&workspace_id=eq.${workspaceId}&id=eq.${deleteAsset.id}`);
    expect(retained).toMatchObject([{ id: deleteAsset.id, status: 'deleting', size_bytes: png.length }]);
    expect((await fetch(objectUrl, { method: 'HEAD' })).ok).toBeTruthy();

    await fetch(`${OBJECT_STORE}/__control`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ failDelete: false }) });
    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Hapus' }).click();
    await expect(page.locator('.alert.ok')).toContainText('Media dihapus');
    const released = await rest(`/rest/v1/media_assets?select=id&id=eq.${deleteAsset.id}`);
    expect(released).toHaveLength(0);
    expect((await fetch(objectUrl, { method: 'HEAD' })).status).toBe(404);
  } finally {
    for (const id of [postId, videoPostId].filter(Boolean)) await rest(`/rest/v1/posts?id=eq.${id}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    if (workspaceId) await rest(`/rest/v1/workspaces?id=eq.${workspaceId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    await rest(`/auth/v1/admin/users/${user.id}`, { method: 'DELETE' });
  }
});
