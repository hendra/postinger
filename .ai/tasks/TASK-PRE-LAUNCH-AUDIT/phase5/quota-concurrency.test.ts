import { test, expect } from 'bun:test';

const SB = 'http://127.0.0.1:54321';
const service = (await Bun.file('/tmp/opencode/supa_service.txt').text()).trim();
const headers = {
  apikey: service,
  Authorization: `Bearer ${service}`,
  'Content-Type': 'application/json',
  Prefer: 'return=representation',
};

async function request(path: string, init: RequestInit = {}) {
  const response = await fetch(`${SB}${path}`, {
    ...init,
    headers: { ...headers, ...(init.headers as Record<string, string> | undefined) },
  });
  const body = await response.json().catch(() => null);
  return { status: response.status, body };
}

async function must(path: string, init: RequestInit = {}) {
  const result = await request(path, init);
  if (result.status < 200 || result.status >= 300) {
    throw new Error(`${init.method ?? 'GET'} ${path} ${result.status}: ${JSON.stringify(result.body)}`);
  }
  return result.body;
}

async function makeFreeAccount(label: string) {
  const email = `p5-${label}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}@example.com`;
  const user = await must('/auth/v1/admin/users', {
    method: 'POST', body: JSON.stringify({ email, password: 'Password123!', email_confirm: true }),
  });
  const workspace = (await must(`/rest/v1/workspaces?select=id,billing_account_id&owner_user_id=eq.${user.id}&is_personal=is.true`))[0];
  return { userId: user.id as string, workspaceId: workspace.id as string, billingAccountId: workspace.billing_account_id as string };
}

async function cleanupAccount(account: Awaited<ReturnType<typeof makeFreeAccount>>) {
  await must(`/rest/v1/billing_quota_reservations?billing_account_id=eq.${account.billingAccountId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
  const rateKeyPrefix = encodeURIComponent(`billing:${account.billingAccountId}:phase5:%`);
  await must(`/rest/v1/api_rate_limits?rate_key=like.${rateKeyPrefix}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
  const workspaces = await must(`/rest/v1/workspaces?select=id&billing_account_id=eq.${account.billingAccountId}`);
  for (const workspace of workspaces) await must(`/rest/v1/workspaces?id=eq.${workspace.id}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
  await must(`/auth/v1/admin/users/${account.userId}`, { method: 'DELETE' });
}

test('concurrent social account inserts honor both Free per-platform and total limits', async () => {
  expect((await fetch(`${SB}/auth/v1/health`)).ok).toBe(true);
  const account = await makeFreeAccount('social-race');
  try {
    const candidates = [
      ...Array.from({ length: 4 }, (_, index) => ({ platform: 'facebook', index })),
      ...Array.from({ length: 3 }, (_, index) => ({ platform: 'instagram', index })),
    ];
    const results = await Promise.all(candidates.map(({ platform, index }) => request('/rest/v1/social_accounts', {
      method: 'POST',
      body: JSON.stringify({
        user_id: account.userId,
        workspace_id: account.workspaceId,
        platform,
        platform_account_id: `race-${platform}-${index}-${crypto.randomUUID()}`,
        account_name: `Synthetic ${platform} ${index}`,
        status: 'connected',
        encrypted_access_token: 'synthetic-only',
      }),
    })));
    expect(results.filter((result) => result.status === 201)).toHaveLength(5);
    expect(results.filter((result) => result.status === 409)).toHaveLength(2);
    const persisted = await must(`/rest/v1/social_accounts?select=platform,status&workspace_id=eq.${account.workspaceId}&status=eq.connected`);
    expect(persisted).toHaveLength(5);
    expect(persisted.filter((row: any) => row.platform === 'facebook')).toHaveLength(3);
    expect(persisted.filter((row: any) => row.platform === 'instagram')).toHaveLength(2);
  } finally {
    await cleanupAccount(account);
  }
});

test('concurrent Plus invitations stop at three occupied seats', async () => {
  expect((await fetch(`${SB}/auth/v1/health`)).ok).toBe(true);
  const account = await makeFreeAccount('seat-race');
  try {
    await must(`/rest/v1/billing_accounts?id=eq.${account.billingAccountId}`, {
      method: 'PATCH', body: JSON.stringify({ plan: 'plus', plan_status: 'active' }),
    });
    const results = await Promise.all(Array.from({ length: 4 }, (_, index) => request('/rest/v1/workspace_invitations', {
      method: 'POST',
      body: JSON.stringify({
        workspace_id: account.workspaceId,
        email: `p5-seat-${index}-${crypto.randomUUID()}@example.com`,
        role: 'member',
        token_hash: crypto.randomUUID(),
        invited_by: account.userId,
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
      }),
    })));
    expect(results.filter((result) => result.status === 201)).toHaveLength(2);
    expect(results.filter((result) => result.status === 409)).toHaveLength(2);
    const invitations = await must(`/rest/v1/workspace_invitations?select=id,status&workspace_id=eq.${account.workspaceId}&status=eq.pending`);
    const members = await must(`/rest/v1/workspace_members?select=user_id,status&workspace_id=eq.${account.workspaceId}&status=eq.active`);
    expect(members).toHaveLength(1);
    expect(invitations).toHaveLength(2);
  } finally {
    await cleanupAccount(account);
  }
});

test('concurrent workspace inserts honor the Plus three-workspace limit', async () => {
  expect((await fetch(`${SB}/auth/v1/health`)).ok).toBe(true);
  const account = await makeFreeAccount('workspace-race');
  try {
    await must(`/rest/v1/billing_accounts?id=eq.${account.billingAccountId}`, {
      method: 'PATCH', body: JSON.stringify({ plan: 'plus', plan_status: 'active' }),
    });
    const results = await Promise.all(Array.from({ length: 5 }, (_, index) => request('/rest/v1/workspaces', {
      method: 'POST',
      body: JSON.stringify({
        name: `Synthetic concurrent workspace ${index}`,
        slug: `p5-ws-${account.userId.slice(0, 8)}-${index}`,
        owner_user_id: account.userId,
        billing_account_id: account.billingAccountId,
        is_personal: false,
      }),
    })));
    expect(results.filter((result) => result.status === 201)).toHaveLength(2);
    expect(results.filter((result) => result.status === 409)).toHaveLength(3);
    const workspaces = await must(`/rest/v1/workspaces?select=id&billing_account_id=eq.${account.billingAccountId}`);
    expect(workspaces).toHaveLength(3);
  } finally {
    await cleanupAccount(account);
  }
});

test('concurrent media reservation inserts cannot exceed the Free storage cap', async () => {
  expect((await fetch(`${SB}/auth/v1/health`)).ok).toBe(true);
  const account = await makeFreeAccount('storage-race');
  try {
    const assetSize = 50 * 1024 * 1024;
    const results = await Promise.all(Array.from({ length: 11 }, (_, index) => request('/rest/v1/media_assets', {
      method: 'POST',
      body: JSON.stringify({
        user_id: account.userId,
        workspace_id: account.workspaceId,
        object_key: `phase5/storage-race/${account.userId}/${index}`,
        content_type: 'video/mp4',
        size_bytes: assetSize,
        status: 'pending',
      }),
    })));
    expect(results.filter((result) => result.status === 201)).toHaveLength(10);
    expect(results.filter((result) => result.status === 429)).toHaveLength(1);
    const rows = await must(`/rest/v1/media_assets?select=id,size_bytes,status&workspace_id=eq.${account.workspaceId}`);
    expect(rows).toHaveLength(10);
    expect(rows.reduce((sum: number, row: any) => sum + row.size_bytes, 0)).toBe(500 * 1024 * 1024);
  } finally {
    await cleanupAccount(account);
  }
});

test('shared quota ledgers enforce concurrent publication and API request boundaries', async () => {
  expect((await fetch(`${SB}/auth/v1/health`)).ok).toBe(true);
  const account = await makeFreeAccount('quota-race');
  const suffix = crypto.randomUUID();
  const rateKey = `billing:${account.billingAccountId}:phase5:${suffix}`;
  try {
    const monthly = await Promise.all(Array.from({ length: 101 }, (_, index) => request('/rest/v1/rpc/reserve_billing_quota_slots', {
      method: 'POST',
      body: JSON.stringify({
        p_billing_account_id: account.billingAccountId,
        p_quota_kind: 'monthly_publications',
        p_period_key: `phase5-${suffix}`,
        p_limit: 100,
        p_amount: 1,
        p_reservation_key: `phase5-monthly-${suffix}-${index}`,
        p_count_mode: 'consumed_or_reserved',
      }),
    })));
    expect(monthly.every((result) => result.status === 200)).toBe(true);
    const monthlyRows = monthly.flatMap((result) => result.body ?? []);
    expect(monthlyRows.filter((row: any) => row.allowed)).toHaveLength(100);
    expect(monthlyRows.filter((row: any) => !row.allowed)).toHaveLength(1);

    const sameKey = `phase5-idempotent-${suffix}`;
    const idempotent = await Promise.all(Array.from({ length: 8 }, () => request('/rest/v1/rpc/reserve_billing_quota_slots', {
      method: 'POST',
      body: JSON.stringify({
        p_billing_account_id: account.billingAccountId,
        p_quota_kind: 'active_scheduled_publications',
        p_period_key: 'active',
        p_limit: 30,
        p_amount: 1,
        p_reservation_key: sameKey,
        p_count_mode: 'reserved',
      }),
    })));
    expect(idempotent.flatMap((result) => result.body ?? []).every((row: any) => row.allowed)).toBe(true);
    const sameKeyRows = await must(`/rest/v1/billing_quota_reservations?select=id&reservation_key=eq.${encodeURIComponent(sameKey)}`);
    expect(sameKeyRows).toHaveLength(1);

    const active = await Promise.all(Array.from({ length: 30 }, (_, index) => request('/rest/v1/rpc/reserve_billing_quota_slots', {
      method: 'POST',
      body: JSON.stringify({
        p_billing_account_id: account.billingAccountId,
        p_quota_kind: 'active_scheduled_publications',
        p_period_key: 'active',
        p_limit: 30,
        p_amount: 1,
        p_reservation_key: `phase5-active-${suffix}-${index}`,
        p_count_mode: 'reserved',
      }),
    })));
    const activeRows = active.flatMap((result) => result.body ?? []);
    expect(activeRows.filter((row: any) => row.allowed)).toHaveLength(29);
    expect(activeRows.filter((row: any) => !row.allowed)).toHaveLength(1);

    const daily = await Promise.all(Array.from({ length: 11 }, () => request('/rest/v1/rpc/reserve_billing_daily_publications', {
      method: 'POST',
      body: JSON.stringify({
        p_billing_account_id: account.billingAccountId,
        p_usage_date: '2099-12-31',
        p_limit: 10,
        p_amount: 1,
      }),
    })));
    const dailyRows = daily.flatMap((result) => result.body ?? []);
    expect(dailyRows.filter((row: any) => row.allowed)).toHaveLength(10);
    expect(dailyRows.filter((row: any) => !row.allowed)).toHaveLength(1);
    const dailyPersisted = await must(`/rest/v1/billing_daily_publication_usage?select=publication_count&billing_account_id=eq.${account.billingAccountId}&usage_date=eq.2099-12-31`);
    expect(dailyPersisted).toMatchObject([{ publication_count: 10 }]);

    const apiWindowStart = new Date('2099-12-01T00:00:00.000Z');
    const apiWindowEnd = new Date('2100-01-01T00:00:00.000Z');
    const apiResults = await Promise.all(Array.from({ length: 18 }, () => request('/rest/v1/rpc/increment_monthly_api_quota', {
      method: 'POST',
      body: JSON.stringify({
        p_rate_key: rateKey,
        p_limit: 17,
        p_month_start: apiWindowStart.toISOString(),
        p_month_end: apiWindowEnd.toISOString(),
      }),
    })));
    const apiRows = apiResults.flatMap((result) => result.body ?? []);
    expect(apiRows.filter((row: any) => row.allowed)).toHaveLength(17);
    expect(apiRows.filter((row: any) => !row.allowed)).toHaveLength(1);
    const persisted = await must(`/rest/v1/api_rate_limits?select=request_count&rate_key=eq.${encodeURIComponent(rateKey)}&window_start=eq.${encodeURIComponent(apiWindowStart.toISOString())}`);
    expect(persisted).toMatchObject([{ request_count: 17 }]);

  } finally {
    await cleanupAccount(account);
  }
});
