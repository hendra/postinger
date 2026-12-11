import { test, expect } from '@playwright/test';
import fs from 'node:fs';
const ADMIN = 'http://127.0.0.1:5174', SB = 'http://127.0.0.1:54321', API = 'http://127.0.0.1:8789';
const key = fs.readFileSync('/tmp/opencode/supa_service.txt', 'utf8').trim();
const h = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };
async function rest(path: string, init: RequestInit = {}) {
  const r = await fetch(`${SB}${path}`, { ...init, headers: { ...h, ...(init.headers as Record<string, string> | undefined) } });
  const body = await r.json().catch(() => null);
  expect(r.ok, `${path}: ${JSON.stringify(body)}`).toBeTruthy();
  return body;
}
test('admin app blocks customer and loads protected operational data for admin', async ({ page }) => {
  expect((await fetch(`${SB}/auth/v1/health`)).ok).toBeTruthy();
  expect((await fetch(`${ADMIN}/signin`)).ok).toBeTruthy();
  const password = 'Password123!';
  const customerEmail = `p5-customer-${Date.now()}@example.com`;
  const adminEmail = `p5-admin-${Date.now()}@example.com`;
  const customer = await rest('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email: customerEmail, password, email_confirm: true }) });
  const admin = await rest('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email: adminEmail, password, email_confirm: true }) });
  let customerWs = '', adminWs = '', customerBillingId = '';
  try {
    const customerWorkspace = (await rest(`/rest/v1/workspaces?select=id,name,slug,billing_account_id&owner_user_id=eq.${customer.id}&is_personal=is.true`))[0];
    customerWs = customerWorkspace.id;
    customerBillingId = customerWorkspace.billing_account_id;
    const workspaceName = `P5 admin ${Date.now()}`;
    await rest(`/rest/v1/workspaces?id=eq.${customerWs}`, { method: 'PATCH', body: JSON.stringify({ name: workspaceName, slug: `p5-admin-${Date.now()}` }) });
    adminWs = (await rest(`/rest/v1/workspaces?select=id&owner_user_id=eq.${admin.id}&is_personal=is.true`))[0].id;
    await rest(`/rest/v1/profiles?id=eq.${admin.id}`, { method: 'PATCH', body: JSON.stringify({ role: 'admin' }), headers: { Prefer: 'return=representation' } });

    await page.goto(`${ADMIN}/signin`);
    await page.locator('#admin-email').fill(customerEmail);
    await page.locator('#admin-password').fill(password);
    await page.getByRole('button', { name: 'Masuk' }).click();
    await expect(page.getByRole('alert')).toContainText('Akun ini tidak memiliki akses admin');

    await page.getByRole('button', { name: 'Keluar' }).click();
    await page.waitForURL(/signin/);
    const apiDenied = await fetch(`${API}/v1/admin/stats`, { headers: { Authorization: `Bearer ${key}` } });
    expect(apiDenied.status).toBe(401);

    await page.locator('#admin-email').fill(adminEmail);
    await page.locator('#admin-password').fill(password);
    const adminApiResponses: number[] = [];
    page.on('response', (response) => { if (response.url().includes('/v1/admin/')) adminApiResponses.push(response.status()); });
    await page.getByRole('button', { name: 'Masuk' }).click();
    await expect(page.getByRole('tablist', { name: 'Bagian admin' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Pengguna' })).toBeVisible();
    await page.getByRole('tab', { name: 'Pengguna' }).click();
    await page.getByLabel('Cari pengguna').fill(adminEmail);
    const adminUserRow = page.getByRole('row').filter({ hasText: adminEmail });
    await expect(adminUserRow).toContainText('Admin');
    const persistedRole = (await rest(`/rest/v1/profiles?select=role&id=eq.${admin.id}`))[0].role;
    expect(persistedRole).toBe('admin');

    await page.getByRole('tab', { name: /Workspace & Langganan/ }).click();
    await page.getByLabel('Cari workspace').fill(workspaceName);
    const customerWorkspaceRow = page.getByRole('row').filter({ hasText: workspaceName });
    await expect(customerWorkspaceRow).toContainText('Free');
    await customerWorkspaceRow.getByRole('button', { name: 'Ubah paket' }).click();
    const dialog = page.getByRole('dialog', { name: 'Ubah Paket Workspace' });
    await dialog.getByLabel('Paket').selectOption('plus');
    await dialog.getByRole('button', { name: 'Simpan perubahan' }).click();
    await expect(page.locator('.alert.ok')).toContainText('Plus');
    const storedWorkspace = (await rest(`/rest/v1/workspaces?select=plan,plan_status&id=eq.${customerWs}`))[0];
    expect(storedWorkspace).toMatchObject({ plan: 'plus', plan_status: 'active' });
    const billingAccount = (await rest(`/rest/v1/billing_accounts?select=plan,plan_status&id=eq.${customerBillingId}`))[0];
    expect(billingAccount).toMatchObject({ plan: 'plus', plan_status: 'active' });
    await expect(page.locator('body')).toContainText(/Workspace|Langganan|Plus/i);
    expect(adminApiResponses.some((status) => status === 200)).toBeTruthy();

    const accessToken = await page.evaluate(() => Object.keys(localStorage).map((k) => localStorage.getItem(k)).find((v) => v?.includes('access_token')));
    expect(accessToken).toBeTruthy();
    const token = JSON.parse(accessToken!).access_token;
    const allowed = await fetch(`${API}/v1/admin/stats`, { headers: { Authorization: `Bearer ${token}` } });
    expect(allowed.status).toBe(200);
    await page.getByRole('button', { name: /Keluar|Sign out/i }).last().click().catch(() => undefined);
  } finally {
    if (customerWs) await rest(`/rest/v1/workspaces?id=eq.${customerWs}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    if (adminWs) await rest(`/rest/v1/workspaces?id=eq.${adminWs}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    await rest(`/auth/v1/admin/users/${customer.id}`, { method: 'DELETE' });
    await rest(`/auth/v1/admin/users/${admin.id}`, { method: 'DELETE' });
  }
});
