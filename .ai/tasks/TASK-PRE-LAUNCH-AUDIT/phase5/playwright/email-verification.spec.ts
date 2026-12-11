import { test, expect } from '@playwright/test';
import fs from 'node:fs';

const APP = 'http://127.0.0.1:5173';
const SB = 'http://127.0.0.1:54321';
const MAILPIT = 'http://127.0.0.1:54324/api/v1';
const serviceKey = fs.readFileSync('/tmp/opencode/supa_service.txt', 'utf8').trim();
const anonKey = fs.readFileSync('/tmp/opencode/supa_anon.txt', 'utf8').trim();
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
  expect(response.ok, `${init.method ?? 'GET'} ${path}: ${JSON.stringify(body)}`).toBeTruthy();
  return body;
}

async function findAuthUser(email: string) {
  const response = await rest('/auth/v1/admin/users?page=1&per_page=1000');
  return (response.users as Array<Record<string, unknown>>).find((user) => user.email === email) ?? null;
}

async function findVerificationEmail(email: string) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const response = await fetch(`${MAILPIT}/messages`);
    expect(response.ok, 'local Inbucket message API is reachable').toBeTruthy();
    const body = await response.json();
    const message = (body.messages as Array<Record<string, unknown>>).find((item) =>
      JSON.stringify(item).toLowerCase().includes(email.toLowerCase()),
    );
    if (message) {
      const id = String(message.ID ?? message.id ?? '');
      expect(id, 'captured local message has an id').not.toBe('');
      const detailResponse = await fetch(`${MAILPIT}/message/${encodeURIComponent(id)}`);
      expect(detailResponse.ok, 'captured local message can be read').toBeTruthy();
      const detail = await detailResponse.json();
      const contents = [detail.Text, detail.HTML, detail.Snippet, JSON.stringify(detail)]
        .filter(Boolean)
        .join('\n')
        .replaceAll('&amp;', '&')
        .replaceAll('&#x2F;', '/')
        .replaceAll('\\u0026', '&')
        .replaceAll('\\/', '/');
      const link = contents.match(/https?:\/\/[^\s"'<>]+/g)
        ?.map((candidate: string) => candidate.replace(/[),.;]+$/, ''))
        .find((candidate: string) => candidate.includes('/auth/v1/verify'));
      expect(link, `verification link is present in local email: ${contents.slice(0, 500)}`).toBeTruthy();
      return { id, link: link! };
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`No verification email for ${email} arrived in local Inbucket within 20 seconds`);
}

test('signup requires local email verification before sign-in and provisions the Free workspace', async ({ page }) => {
  test.setTimeout(60_000);
  expect((await fetch(`${SB}/auth/v1/health`)).ok).toBeTruthy();
  expect((await fetch(`${MAILPIT}/messages`)).ok).toBeTruthy();
  const email = `p5-email-verify-${Date.now()}-${crypto.randomUUID().slice(0, 8)}@example.com`;
  const password = 'Password123!';
  let authUserId = '';
  let verificationEmailId = '';
  const navigationOrigins = new Set<string>();
  page.on('request', (request) => {
    try {
      const url = new URL(request.url());
      if (request.isNavigationRequest() && (url.protocol === 'http:' || url.protocol === 'https:')) {
        navigationOrigins.add(url.origin);
      }
    } catch {
      // Ignore non-HTTP browser resources.
    }
  });

  try {
    await page.goto(`${APP}/signup`);
    await page.locator('input[type="email"]').fill(email);
    await page.locator('input[type="password"]').fill(password);
    await page.getByRole('button', { name: 'Daftar Gratis' }).click();
    await expect(page.getByRole('status')).toContainText(email);

    await expect.poll(async () => {
      const user = await findAuthUser(email);
      authUserId = String(user?.id ?? '');
      return Boolean(user);
    }, { timeout: 10_000 }).toBe(true);
    const unconfirmed = await findAuthUser(email);
    expect(unconfirmed).toBeTruthy();
    expect(unconfirmed?.confirmed_at ?? unconfirmed?.email_confirmed_at ?? null).toBeNull();

    await page.goto(`${APP}/signin`);
    await page.locator('input[type="email"]').fill(email);
    await page.locator('input[type="password"]').fill(password);
    await page.getByRole('button', { name: /masuk|sign in|login/i }).click();
    await expect(page).toHaveURL(/\/signin/);
    await expect(page.getByRole('alert')).toContainText(/confirm|verifikasi|email/i);
    const preVerificationSession = await page.evaluate(() => Object.values(localStorage).some((value) => {
      try { return Boolean(JSON.parse(value as string)?.access_token); } catch { return false; }
    }));
    expect(preVerificationSession).toBe(false);

    const captured = await findVerificationEmail(email);
    verificationEmailId = captured.id;
    const verificationUrl = new URL(captured.link);
    expect(verificationUrl.origin).toBe(SB);
    expect(verificationUrl.pathname).toBe('/auth/v1/verify');
    expect(verificationUrl.searchParams.get('type')).toBe('signup');
    const redirectTo = new URL(verificationUrl.searchParams.get('redirect_to') ?? '');
    expect(redirectTo.origin).toBe(APP);
    expect(redirectTo.pathname).toBe('/auth/callback');

    await page.goto(verificationUrl.toString());
    await expect.poll(() => new URL(page.url()).origin, { timeout: 15_000 }).toBe(APP);
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 15_000 }).not.toBe('/auth/callback');
    await expect(page.locator('body')).toContainText(email);
    expect(
      [...navigationOrigins].every((origin) => [APP, SB, 'http://127.0.0.1:8789'].includes(origin)),
      `browser navigations stayed on the isolated app stack: ${JSON.stringify([...navigationOrigins])}`,
    ).toBe(true);

    const confirmed = await findAuthUser(email);
    expect(confirmed?.id).toBe(authUserId);
    expect(confirmed?.confirmed_at ?? confirmed?.email_confirmed_at).toBeTruthy();

    await page.getByRole('button', { name: 'Keluar' }).click();
    await expect(page).toHaveURL(/\/signin/);
    await page.locator('input[type="email"]').fill(email);
    await page.locator('input[type="password"]').fill(password);
    await page.getByRole('button', { name: /masuk|sign in|login/i }).click();
    await expect(page).not.toHaveURL(/\/signin/);
    await expect(page.locator('body')).toContainText(email);
    const signedInSession = await page.evaluate(() => Object.values(localStorage)
      .map((value) => { try { return JSON.parse(value as string); } catch { return null; } })
      .find((value) => value?.access_token)?.user?.email ?? null);
    expect(signedInSession).toBe(email);

    const profile = (await rest(`/rest/v1/profiles?select=id,email,active_workspace_id&id=eq.${authUserId}`))[0];
    expect(profile).toMatchObject({ id: authUserId, email });
    const workspaces = await rest(`/rest/v1/workspaces?select=id,plan,is_personal,billing_account_id&owner_user_id=eq.${authUserId}`);
    expect(workspaces).toHaveLength(1);
    expect(workspaces[0]).toMatchObject({ plan: 'free', is_personal: true });
    expect(profile.active_workspace_id).toBe(workspaces[0].id);
    const billingAccount = (await rest(`/rest/v1/billing_accounts?select=id,plan,plan_status&id=eq.${workspaces[0].billing_account_id}`))[0];
    expect(billingAccount).toMatchObject({ id: workspaces[0].billing_account_id, plan: 'free', plan_status: 'active' });
  } finally {
    if (!authUserId) authUserId = String((await findAuthUser(email))?.id ?? '');
    if (authUserId) {
      const workspaces = await rest(`/rest/v1/workspaces?select=id&owner_user_id=eq.${authUserId}`);
      for (const workspace of workspaces) {
        await rest(`/rest/v1/workspaces?id=eq.${workspace.id}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
      }
      await rest(`/auth/v1/admin/users/${authUserId}`, { method: 'DELETE' });
    }
    if (verificationEmailId) {
      const response = await fetch(`${MAILPIT}/messages`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ IDs: [verificationEmailId] }),
      });
      expect(response.ok, 'only the synthetic verification message is removed from local mail capture').toBeTruthy();
    }
  }
});
