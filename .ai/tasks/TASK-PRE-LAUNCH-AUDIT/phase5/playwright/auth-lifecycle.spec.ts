import { test, expect } from '@playwright/test';
import fs from 'node:fs';
const APP = 'http://127.0.0.1:5173';
const SB = 'http://127.0.0.1:54321';
const MAILPIT = 'http://127.0.0.1:54324/api/v1';
const key = fs.readFileSync('/tmp/opencode/supa_service.txt', 'utf8').trim();
const h = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };
async function rest(path: string, init: RequestInit = {}) {
  const r = await fetch(`${SB}${path}`, { ...init, headers: { ...h, ...(init.headers as Record<string, string> | undefined) } });
  const body = await r.json().catch(() => null);
  expect(r.ok, `${path}: ${JSON.stringify(body)}`).toBeTruthy();
  return body;
}

async function capturedMessageLink(email: string) {
  await expect.poll(async () => {
    const list = await fetch(`${MAILPIT}/messages`).then((response) => response.json());
    return list.messages?.some((message: any) => JSON.stringify(message).toLowerCase().includes(email.toLowerCase())) ?? false;
  }, { timeout: 15000 }).toBe(true);
  const list = await fetch(`${MAILPIT}/messages`).then((response) => response.json());
  const message = list.messages.find((item: any) => JSON.stringify(item).toLowerCase().includes(email.toLowerCase()));
  const id = message.ID ?? message.id;
  const detail = await fetch(`${MAILPIT}/message/${encodeURIComponent(id)}`).then((response) => response.json());
  const contents = [detail.Text, detail.HTML, detail.Snippet, JSON.stringify(detail)]
    .filter(Boolean).join('\n').replaceAll('&amp;', '&').replaceAll('\\u0026', '&').replaceAll('\\/', '/');
  const link = contents.match(/https?:\/\/[^\s"'<>]+/g)?.find((candidate) => candidate.includes('/auth/v1/verify'));
  expect(link, `verification/recovery link in captured email: ${contents.slice(0, 600)}`).toBeTruthy();
  return link!.replace(/[),.;]+$/, '');
}

test('local user signin failure, session persistence, protected route, and signout', async ({ page }) => {
  expect((await fetch(`${SB}/auth/v1/health`)).ok).toBeTruthy();
  const email = `p5-auth-${Date.now()}@example.com`, password = 'Password123!';
  const user = await rest('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true }) });
  let workspaceId = '';
  try {
    const ws = await rest(`/rest/v1/workspaces?select=id,owner_user_id,is_personal&owner_user_id=eq.${user.id}`);
    expect(ws).toHaveLength(1);
    workspaceId = ws[0].id;
    expect(ws[0]).toMatchObject({ owner_user_id: user.id, is_personal: true });
    await page.goto(`${APP}/signin`);
    await page.locator('input[type="email"]').fill(email);
    await page.locator('input[type="password"]').fill('WrongPassword123!');
    await page.getByRole('button', { name: /masuk|sign in|login/i }).click();
    await expect(page).toHaveURL(/signin/);
    await expect(page.getByRole('alert')).toBeVisible();
    await page.locator('input[type="password"]').fill(password);
    await page.getByRole('button', { name: /masuk|sign in|login/i }).click();
    await page.waitForURL((url) => !url.toString().includes('/signin'));
    await page.reload();
    await expect(page.locator('body')).toContainText(email);
    const beforeRefresh = await page.evaluate(() => {
      const entry = Object.entries(localStorage).map(([key, value]) => {
        try { return { key, session: JSON.parse(value) }; } catch { return null; }
      }).find((item) => item?.session?.access_token && item?.session?.refresh_token);
      if (!entry) return null;
      entry.session.expires_at = Math.floor(Date.now() / 1000) - 60;
      entry.session.expires_in = 0;
      localStorage.setItem(entry.key, JSON.stringify(entry.session));
      return { key: entry.key, refreshToken: entry.session.refresh_token };
    });
    expect(beforeRefresh).toBeTruthy();
    await page.reload();
    await expect(page.locator('body')).toContainText(email);
    await expect.poll(async () => page.evaluate(() => {
      const session = Object.values(localStorage).map((value) => {
        try { return JSON.parse(value as string); } catch { return null; }
      }).find((value) => value?.access_token && value?.refresh_token);
      return session?.expires_at > Math.floor(Date.now() / 1000) + 30;
    }), { timeout: 15000 }).toBe(true);
    await page.goto(`${APP}/composer`);
    await expect(page.getByRole('heading', { name: 'Buat postingan' })).toBeVisible();
    await page.getByRole('button', { name: 'Keluar' }).click();
    await expect(page).toHaveURL(/signin|login/);
    await page.goto(`${APP}/composer`);
    await expect(page).toHaveURL(/signin|login/);
  } finally {
    if (workspaceId) await rest(`/rest/v1/workspaces?id=eq.${workspaceId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    await rest(`/auth/v1/admin/users/${user.id}`, { method: 'DELETE' });
  }
});

test('browser signup provisions Free workspace; verifies email when local mailer requires it', async ({ page }) => {
  expect((await fetch(`${SB}/auth/v1/health`)).ok).toBeTruthy();
  const email = `p5-signup-${Date.now()}@example.com`;
  await page.goto(`${APP}/signup`);
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill('Password123!');
  await page.getByRole('button', { name: 'Daftar Gratis' }).click();
  await expect(page.locator('body')).toContainText(email);
  let profile: any;
  try {
    const messageList = await fetch(`${MAILPIT}/messages`).then((response) => response.json());
    if (messageList.messages?.some((message: any) => JSON.stringify(message).toLowerCase().includes(email.toLowerCase()))) {
      const confirmation = await capturedMessageLink(email);
      await page.goto(confirmation);
      await expect(page).not.toHaveURL(/auth\/callback/);
    }
    profile = (await rest(`/rest/v1/profiles?select=id,email&email=eq.${encodeURIComponent(email)}`))[0];
    expect(profile).toBeTruthy();
    const workspaces = await rest(`/rest/v1/workspaces?select=id,plan,is_personal&owner_user_id=eq.${profile.id}`);
    expect(workspaces).toHaveLength(1);
    expect(workspaces[0]).toMatchObject({ plan: 'free', is_personal: true });

    await page.goto(`${APP}/signout`);
    await page.waitForURL(/signin/);
    await page.goto(`${APP}/signup`);
    await page.locator('input[type="email"]').fill(email);
    await page.locator('input[type="password"]').fill('Password123!');
    await page.getByRole('button', { name: 'Daftar Gratis' }).click();
    await expect(page.getByRole('status').or(page.getByRole('alert'))).toBeVisible();
    const duplicateProfiles = await rest(`/rest/v1/profiles?select=id&email=eq.${encodeURIComponent(email)}`);
    const duplicateWorkspaces = await rest(`/rest/v1/workspaces?select=id&owner_user_id=eq.${profile.id}`);
    expect(duplicateProfiles).toHaveLength(1);
    expect(duplicateWorkspaces).toHaveLength(1);
  } finally {
    profile ??= (await rest(`/rest/v1/profiles?select=id,email&email=eq.${encodeURIComponent(email)}`))[0];
    if (profile?.id) {
      const workspaces = await rest(`/rest/v1/workspaces?select=id&owner_user_id=eq.${profile.id}`);
      for (const workspace of workspaces) await rest(`/rest/v1/workspaces?id=eq.${workspace.id}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
      await rest(`/auth/v1/admin/users/${profile.id}`, { method: 'DELETE' });
    }
  }
});

test('password reset email opens recovery session, updates password, and allows new signin', async ({ page }) => {
  expect((await fetch(`${SB}/auth/v1/health`)).ok).toBeTruthy();
  const email = `p5-reset-${Date.now()}@example.com`, oldPassword = 'Password123!', newPassword = 'NewPassword456!';
  const user = await rest('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password: oldPassword, email_confirm: true }) });
  let workspaceId = '';
  try {
    workspaceId = (await rest(`/rest/v1/workspaces?select=id&owner_user_id=eq.${user.id}&is_personal=is.true`))[0].id;
    await page.goto(`${APP}/forgot-password`);
    await page.locator('input[type="email"]').fill(email);
    await page.getByRole('button', { name: 'Kirim tautan reset' }).click();
    await expect(page.getByRole('status')).toContainText('tautan reset password sudah dikirim');
    const recoveryLink = await capturedMessageLink(email);
    await page.goto(recoveryLink);
    await expect(page).toHaveURL(/update-password/);
    await page.getByPlaceholder('Minimal 8 karakter').fill(newPassword);
    await page.getByPlaceholder('Ulangi password baru').fill(newPassword);
    await page.getByRole('button', { name: 'Simpan password baru' }).click();
    await expect(page).toHaveURL(/signin/);
    await page.locator('input[type="email"]').fill(email);
    await page.locator('input[type="password"]').fill(newPassword);
    await page.getByRole('button', { name: /masuk|sign in|login/i }).click();
    await page.waitForURL((url) => !url.toString().includes('/signin'));
    await expect(page.locator('body')).toContainText(email);
  } finally {
    if (workspaceId) await rest(`/rest/v1/workspaces?id=eq.${workspaceId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    await rest(`/auth/v1/admin/users/${user.id}`, { method: 'DELETE' });
  }
});

test('workspace member permissions are enforced and cross-tenant workspace selection is denied', async ({ page }) => {
  expect((await fetch(`${SB}/auth/v1/health`)).ok).toBeTruthy();
  const password = 'Password123!';
  const owner = await rest('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email: `p5-role-owner-${Date.now()}@example.com`, password, email_confirm: true }) });
  const member = await rest('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email: `p5-role-member-${Date.now()}@example.com`, password, email_confirm: true }) });
  const stranger = await rest('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email: `p5-role-outsider-${Date.now()}@example.com`, password, email_confirm: true }) });
  let ownerWorkspaceId = '';
  let strangerWorkspaceId = '';
  try {
    const ownerWorkspace = (await rest(`/rest/v1/workspaces?select=id,billing_account_id&owner_user_id=eq.${owner.id}&is_personal=is.true`))[0];
    ownerWorkspaceId = ownerWorkspace.id;
    strangerWorkspaceId = (await rest(`/rest/v1/workspaces?select=id&owner_user_id=eq.${stranger.id}&is_personal=is.true`))[0].id;
    await rest(`/rest/v1/billing_accounts?id=eq.${ownerWorkspace.billing_account_id}`, { method: 'PATCH', body: JSON.stringify({ plan: 'plus', plan_status: 'active' }) });
    await rest('/rest/v1/workspace_members', { method: 'POST', body: JSON.stringify({ workspace_id: ownerWorkspaceId, user_id: member.id, role: 'member', status: 'active' }) });

    await page.goto(`${APP}/signin`);
    await page.locator('input[type="email"]').fill(member.email);
    await page.locator('input[type="password"]').fill(password);
    await page.getByRole('button', { name: /masuk|sign in|login/i }).click();
    await page.waitForURL((url) => !url.toString().includes('/signin'));
    const responses = await page.evaluate(async ({ ownerWorkspaceId, strangerWorkspaceId }) => {
      const session = Object.values(localStorage)
        .map((value) => { try { return JSON.parse(value as string); } catch { return null; } })
        .find((value) => value?.access_token);
      const headers = { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' };
      const memberRead = await fetch(`http://127.0.0.1:8789/v1/me`, { headers: { ...headers, 'x-workspace-id': ownerWorkspaceId } });
      const invite = await fetch(`http://127.0.0.1:8789/v1/workspaces/${ownerWorkspaceId}/invitations`, {
        method: 'POST', headers: { ...headers, 'x-workspace-id': ownerWorkspaceId },
        body: JSON.stringify({ email: 'unauthorized-invite@example.com', role: 'member' }),
      });
      const crossTenant = await fetch(`http://127.0.0.1:8789/v1/me`, { headers: { ...headers, 'x-workspace-id': strangerWorkspaceId } });
      const crossTenantPosts = await fetch(`http://127.0.0.1:8789/v1/posts?limit=10`, { headers: { ...headers, 'x-workspace-id': strangerWorkspaceId } });
      return { memberRead: memberRead.status, invite: invite.status, crossTenant: crossTenant.status, crossTenantPosts: crossTenantPosts.status };
    }, { ownerWorkspaceId, strangerWorkspaceId });
    expect(responses).toEqual({ memberRead: 200, invite: 403, crossTenant: 403, crossTenantPosts: 403 });
    const forbiddenInvites = await rest(`/rest/v1/workspace_invitations?select=id&workspace_id=eq.${ownerWorkspaceId}&email=eq.unauthorized-invite%40example.com`);
    expect(forbiddenInvites).toHaveLength(0);
  } finally {
    for (const user of [owner, member, stranger]) {
      const workspaces = await rest(`/rest/v1/workspaces?select=id&owner_user_id=eq.${user.id}`);
      for (const workspace of workspaces) await rest(`/rest/v1/workspaces?id=eq.${workspace.id}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
      await rest(`/auth/v1/admin/users/${user.id}`, { method: 'DELETE' });
    }
  }
});
