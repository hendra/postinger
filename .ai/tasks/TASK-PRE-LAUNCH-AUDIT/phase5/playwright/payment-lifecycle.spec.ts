import { test, expect } from '@playwright/test';
import fs from 'node:fs';

const APP = 'http://127.0.0.1:5173';
const SB = 'http://127.0.0.1:54321';
const MIDTRANS_MOCK = 'http://127.0.0.1:8792';
const serviceKey = fs.readFileSync('/tmp/opencode/supa_service.txt', 'utf8').trim();
const headers = {
  apikey: serviceKey,
  Authorization: `Bearer ${serviceKey}`,
  'Content-Type': 'application/json',
  Prefer: 'return=representation',
};

async function rest(path: string, init: RequestInit = {}) {
  const response = await fetch(`${SB}${path}`, {
    ...init,
    headers: { ...headers, ...(init.headers as Record<string, string> | undefined) },
  });
  const body = await response.json().catch(() => null);
  expect(response.ok, `${path}: ${JSON.stringify(body)}`).toBeTruthy();
  return body;
}

async function signin(page: import('@playwright/test').Page, email: string, password: string) {
  await page.goto(`${APP}/signin`);
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.getByRole('button', { name: /masuk|sign in|login/i }).click();
  await page.waitForURL((url) => !url.toString().includes('/signin'));
}

test('browser checkout activates verified yearly payment and preserves billing history', async ({ page }) => {
  expect((await fetch(`${SB}/auth/v1/health`)).ok).toBe(true);
  const email = `p5-payment-success-${Date.now()}@example.com`;
  const password = 'Password123!';
  const user = await rest('/auth/v1/admin/users', {
    method: 'POST', body: JSON.stringify({ email, password, email_confirm: true }),
  });
  let workspaceId = '', billingAccountId = '';
  try {
    const workspace = (await rest(`/rest/v1/workspaces?select=id,billing_account_id&owner_user_id=eq.${user.id}&is_personal=is.true`))[0];
    workspaceId = workspace.id;
    billingAccountId = workspace.billing_account_id;
    await signin(page, email, password);
    await page.goto(`${APP}/settings#paket-tagihan`);
    await expect(page.getByRole('heading', { name: 'Paket & Tagihan' })).toBeVisible();
    await page.getByLabel('Interval').selectOption('yearly');
    await expect(page.locator('form').getByText(/Rp 1\.490\.000/)).toBeVisible();
    await page.getByRole('button', { name: 'Lanjut ke Pembayaran' }).click();
    await page.waitForURL(/127\.0\.0\.1:8792\/mock-checkout/);
    await expect(page.getByText('Local Mock Checkout')).toBeVisible();

    const payments = await rest(`/rest/v1/billing_payments?select=id,provider_order_id,amount_idr,plan_id,billing_interval,status,billing_account_id&billing_account_id=eq.${workspace.billing_account_id}`);
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({ amount_idr: 1_490_000, plan_id: 'plus', billing_interval: 'yearly', status: 'pending' });

    await page.goto(`${APP}/settings#paket-tagihan`);
    await expect(page.getByText(/Plus · Tahunan/)).toBeVisible();
    await fetch(`${MIDTRANS_MOCK}/__control`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'settlement' }) });
    await page.getByRole('button', { name: 'Periksa status' }).click();
    await expect(page.getByText('Berhasil', { exact: true })).toBeVisible();

    const settled = await rest(`/rest/v1/billing_payments?select=id,status,paid_at,period_start,period_end&billing_account_id=eq.${workspace.billing_account_id}`);
    expect(settled).toHaveLength(1);
    expect(settled[0].status).toBe('succeeded');
    expect(settled[0].paid_at).toBeTruthy();
    const account = (await rest(`/rest/v1/billing_accounts?select=plan,plan_status,billing_interval,current_period_start,current_period_end&id=eq.${workspace.billing_account_id}`))[0];
    expect(account).toMatchObject({ plan: 'plus', plan_status: 'active', billing_interval: 'yearly' });
    expect(Date.parse(account.current_period_end)).toBeGreaterThan(Date.parse(account.current_period_start));
  } finally {
    await fetch(`${MIDTRANS_MOCK}/__control`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'pending' }) }).catch(() => undefined);
    if (billingAccountId) {
      const payments = await rest(`/rest/v1/billing_payments?select=id,provider_order_id&billing_account_id=eq.${billingAccountId}`);
      for (const payment of payments) {
        await rest(`/rest/v1/billing_webhook_events?provider_order_id=eq.${encodeURIComponent(payment.provider_order_id)}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
      }
      await rest(`/rest/v1/billing_payments?billing_account_id=eq.${billingAccountId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    }
    if (workspaceId) await rest(`/rest/v1/workspaces?id=eq.${workspaceId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    await rest(`/auth/v1/admin/users/${user.id}`, { method: 'DELETE' });
  }
});

test('browser checkout cancellation never activates the paid plan', async ({ page }) => {
  expect((await fetch(`${SB}/auth/v1/health`)).ok).toBe(true);
  const email = `p5-payment-cancel-${Date.now()}@example.com`;
  const password = 'Password123!';
  const user = await rest('/auth/v1/admin/users', {
    method: 'POST', body: JSON.stringify({ email, password, email_confirm: true }),
  });
  let workspaceId = '', billingAccountId = '';
  try {
    const workspace = (await rest(`/rest/v1/workspaces?select=id,billing_account_id&owner_user_id=eq.${user.id}&is_personal=is.true`))[0];
    workspaceId = workspace.id;
    billingAccountId = workspace.billing_account_id;
    await signin(page, email, password);
    await page.goto(`${APP}/settings#paket-tagihan`);
    await expect(page.getByRole('heading', { name: 'Paket & Tagihan' })).toBeVisible();
    await page.getByRole('button', { name: 'Lanjut ke Pembayaran' }).click();
    await page.waitForURL(/127\.0\.0\.1:8792\/mock-checkout/);
    await page.goto(`${APP}/settings#paket-tagihan`);
    await fetch(`${MIDTRANS_MOCK}/__control`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'cancel' }) });
    await page.getByRole('button', { name: 'Periksa status' }).click();
    await expect(page.getByText('Dibatalkan', { exact: true })).toBeVisible();

    const payment = (await rest(`/rest/v1/billing_payments?select=status&billing_account_id=eq.${workspace.billing_account_id}`))[0];
    const account = (await rest(`/rest/v1/billing_accounts?select=plan,plan_status&id=eq.${workspace.billing_account_id}`))[0];
    expect(payment.status).toBe('canceled');
    expect(account).toMatchObject({ plan: 'free', plan_status: 'active' });
  } finally {
    await fetch(`${MIDTRANS_MOCK}/__control`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'pending' }) }).catch(() => undefined);
    if (billingAccountId) {
      const payments = await rest(`/rest/v1/billing_payments?select=id,provider_order_id&billing_account_id=eq.${billingAccountId}`);
      for (const payment of payments) {
        await rest(`/rest/v1/billing_webhook_events?provider_order_id=eq.${encodeURIComponent(payment.provider_order_id)}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
      }
      await rest(`/rest/v1/billing_payments?billing_account_id=eq.${billingAccountId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    }
    if (workspaceId) await rest(`/rest/v1/workspaces?id=eq.${workspaceId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    await rest(`/auth/v1/admin/users/${user.id}`, { method: 'DELETE' });
  }
});

test('provider failure and expiry remain terminal without activating a paid plan', async ({ page }) => {
  expect((await fetch(`${SB}/auth/v1/health`)).ok).toBe(true);
  const email = `p5-payment-terminal-${Date.now()}@example.com`;
  const password = 'Password123!';
  const user = await rest('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true }) });
  let workspaceId = '', billingAccountId = '';
  try {
    const workspace = (await rest(`/rest/v1/workspaces?select=id,billing_account_id&owner_user_id=eq.${user.id}&is_personal=is.true`))[0];
    workspaceId = workspace.id;
    billingAccountId = workspace.billing_account_id;
    await signin(page, email, password);
    await page.goto(`${APP}/settings#paket-tagihan`);
    await expect(page.getByRole('heading', { name: 'Paket & Tagihan' })).toBeVisible();

    for (const scenario of [
      { providerStatus: 'deny', label: 'Gagal', persistedStatus: 'failed' },
      { providerStatus: 'expire', label: 'Kedaluwarsa', persistedStatus: 'expired' },
    ]) {
      await fetch(`${MIDTRANS_MOCK}/__control`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: scenario.providerStatus }) });
      await page.getByRole('button', { name: 'Lanjut ke Pembayaran' }).click();
      await page.waitForURL(/127\.0\.0\.1:8792\/mock-checkout/);
      await page.goto(`${APP}/settings#paket-tagihan`);
      await page.getByRole('button', { name: 'Periksa status' }).click();
      await expect(page.getByText(scenario.label, { exact: true }).last()).toBeVisible();

      const payments = await rest(`/rest/v1/billing_payments?select=id,status&billing_account_id=eq.${billingAccountId}&order=created_at.asc`);
      expect(payments.at(-1)?.status).toBe(scenario.persistedStatus);
      const billing = (await rest(`/rest/v1/billing_accounts?select=plan,plan_status&id=eq.${billingAccountId}`))[0];
      expect(billing).toMatchObject({ plan: 'free', plan_status: 'active' });
    }
  } finally {
    await fetch(`${MIDTRANS_MOCK}/__control`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'pending' }) }).catch(() => undefined);
    if (billingAccountId) {
      const payments = await rest(`/rest/v1/billing_payments?select=id,provider_order_id&billing_account_id=eq.${billingAccountId}`);
      for (const payment of payments) {
        await rest(`/rest/v1/billing_webhook_events?provider_order_id=eq.${encodeURIComponent(payment.provider_order_id)}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
      }
      await rest(`/rest/v1/billing_payments?billing_account_id=eq.${billingAccountId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    }
    if (workspaceId) await rest(`/rest/v1/workspaces?id=eq.${workspaceId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    await rest(`/auth/v1/admin/users/${user.id}`, { method: 'DELETE' });
  }
});
