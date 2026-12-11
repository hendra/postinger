import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@postinger/db';
import * as oauthModule from '../lib/oauth';
import * as oauthStateModule from '../lib/oauth-state';
import { MESSAGES_ID } from '@postinger/shared';
import { app } from '../index';
import { TEST_ENV, USER_ID, createBuilder } from '../test/helpers';

const mockGetUser = mock();
const mockFrom = mock();
const mockDiscover = mock(async () => [{ platformAccountId: 'yt-1', accountName: 'Channel', avatarUrl: null, accessToken: 'at', refreshToken: 'rt', expiresAt: '2027-01-01T00:00:00Z' }]);
const mockDiagnoseMeta = mock(async (..._args: any[]) => ({
  userIdPresent: true,
  permissions: [{ permission: 'pages_show_list', status: 'granted' }],
  granularScopes: [{ scope: 'pages_show_list', targetIdsCount: 0 }],
  candidatesReturned: 0,
  candidatesUsable: 0,
  candidatesMissingId: 0,
  candidatesMissingToken: 0,
}));
let buildOAuthArgs: any[] = [];
const mockDecode = mock(async (..._args: any[]) => ({ purpose: 'oauth_state' as const, userId: USER_ID, workspaceId: 'ws-test', platform: 'youtube' as 'youtube'|'instagram'|'facebook'|'tiktok', exp: Date.now() + 60000, nonce: 'n' } as any));

function authHeaders() {
  return { Authorization: 'Bearer jwt-test' };
}

describe('social account routes', () => {
  beforeEach(() => {
    mockGetUser.mockReset();
    mockFrom.mockReset();
    mockDiscover.mockClear();
    mockDiagnoseMeta.mockClear();
    mockDecode.mockClear();
    buildOAuthArgs = [];
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation((() => ({ auth: { getUser: mockGetUser }, from: mockFrom })) as any);
    spyOn(dbModule, 'createSupabaseUser').mockImplementation((() => ({ from: mockFrom })) as any);
    spyOn(oauthModule, 'buildOAuthUrl').mockImplementation((async (...args: any[]) => {
      buildOAuthArgs = args;
      return 'https://accounts.google.com/o/oauth2/v2/auth?state=abc';
    }) as any);
    spyOn(oauthModule, 'exchangeOAuthCode').mockImplementation((async () => ({ accessToken: 'at', refreshToken: 'rt', expiresAt: '2027-01-01T00:00:00Z' })) as any);
    spyOn(oauthModule, 'discoverAccounts').mockImplementation(((...args: any[]) => (mockDiscover as any)(...args)) as any);
    spyOn(oauthModule, 'diagnoseMetaAccountDiscovery').mockImplementation(((...args: any[]) => (mockDiagnoseMeta as any)(...args)) as any);
    spyOn(oauthModule, 'generateCodeVerifier').mockImplementation((() => 'verifier') as any);
    spyOn(oauthStateModule, 'decodeOAuthState').mockImplementation(((...args: any[]) => mockDecode(...args)) as any);
    spyOn(oauthStateModule, 'encodeOAuthState').mockImplementation((async () => 'enc-state') as any);
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID, email: 'u@test.id' } }, error: null });
  });

  afterEach(() => {
    mock.restore();
  });

  it('GET /connect/youtube returns url', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: [], error: null });
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request('http://localhost/v1/social-accounts/connect/youtube', { headers: authHeaders() }, TEST_ENV);
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.url).toContain('accounts.google.com');
  });

  it('GET /connect/youtube uses API_PUBLIC_URL for the redirect URI', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: [], error: null });
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request('http://localhost/v1/social-accounts/connect/youtube', { headers: authHeaders() }, { ...TEST_ENV, API_PUBLIC_URL: 'https://api.postinger.test/' });
    expect(res.status).toBe(200);
    expect(buildOAuthArgs[3]).toBe('https://api.postinger.test/v1/social-accounts/callback/youtube');
  });

  it('GET /connect/youtube falls back to the request origin', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: [], error: null });
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request('http://localhost:8789/v1/social-accounts/connect/youtube', { headers: authHeaders() }, TEST_ENV);
    expect(res.status).toBe(200);
    expect(buildOAuthArgs[3]).toBe('http://localhost:8789/v1/social-accounts/callback/youtube');
  });

  it('GET /connect/youtube allows connect when below Free workspace total account limit', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, plan: 'free', plan_status: 'active', created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true, plan: 'free', plan_status: 'active' }, error: null });
      if (table === 'social_accounts') {
        return createBuilder({
          data: [
            { id: 'acc-1', platform: 'youtube', status: 'connected' },
            { id: 'acc-2', platform: 'instagram', status: 'connected' },
            { id: 'acc-3', platform: 'facebook', status: 'expired' },
            { id: 'acc-4', platform: 'tiktok', status: 'error' },
            { id: 'acc-revoked', platform: 'threads', status: 'revoked' },
          ],
          error: null,
        });
      }
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request('http://localhost/v1/social-accounts/connect/youtube', { headers: authHeaders() }, TEST_ENV);
    expect(res.status).toBe(200);
  });

  it('GET /connect/youtube returns 409 when Free workspace total account limit (5) is reached across platforms', async () => {
    let filteredByPlatform = false;
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, plan: 'free', plan_status: 'active', created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true, plan: 'free', plan_status: 'active' }, error: null });
      if (table === 'social_accounts') {
        const b: any = createBuilder({
          data: [
            { id: 'acc-1', platform: 'youtube', status: 'connected' },
            { id: 'acc-2', platform: 'instagram', status: 'connected' },
            { id: 'acc-3', platform: 'facebook', status: 'connected' },
            { id: 'acc-4', platform: 'tiktok', status: 'expired' },
            { id: 'acc-5', platform: 'threads', status: 'error' },
          ],
          error: null,
        });
        const origEq = b.eq;
        b.eq = mock((col: string, val: unknown) => {
          if (col === 'platform') filteredByPlatform = true;
          return origEq(col, val);
        });
        return b;
      }
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request('http://localhost/v1/social-accounts/connect/youtube', { headers: authHeaders() }, TEST_ENV);
    expect(res.status).toBe(409);
    expect(filteredByPlatform).toBe(false);
    const body = await res.json() as any;
    expect(body.error).toBe(MESSAGES_ID.QUOTA_ACCOUNTS_EXCEEDED);
  });

  it('GET /connect/youtube allows 10th account and rejects 11th on Standard workspace', async () => {
    const makeAccounts = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        id: `acc-${i + 1}`,
        platform: ['youtube', 'instagram', 'facebook', 'tiktok', 'threads', 'pinterest'][i % 6],
        status: 'connected',
      }));

    // 9 accounts -> 200
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Standard', is_personal: true, plan: 'standard', plan_status: 'active', created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: makeAccounts(9), error: null });
      return createBuilder({ data: null, error: null });
    });
    const resOk = await app.request('http://localhost/v1/social-accounts/connect/youtube', { headers: authHeaders() }, TEST_ENV);
    expect(resOk.status).toBe(200);

    // 10 accounts -> 409
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Standard', is_personal: true, plan: 'standard', plan_status: 'active', created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: makeAccounts(10), error: null });
      return createBuilder({ data: null, error: null });
    });
    const resFull = await app.request('http://localhost/v1/social-accounts/connect/youtube', { headers: authHeaders() }, TEST_ENV);
    expect(resFull.status).toBe(409);
    expect(((await resFull.json()) as any).error).toBe(MESSAGES_ID.QUOTA_ACCOUNTS_EXCEEDED);
  });

  it('GET /connect/youtube allows 25th account and rejects 26th on Pro workspace', async () => {
    const makeAccounts = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        id: `acc-${i + 1}`,
        platform: ['youtube', 'instagram', 'facebook', 'tiktok', 'threads', 'pinterest'][i % 6],
        status: 'connected',
      }));

    // 24 accounts -> 200
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Pro', is_personal: true, plan: 'pro', plan_status: 'active', created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: makeAccounts(24), error: null });
      return createBuilder({ data: null, error: null });
    });
    const resOk = await app.request('http://localhost/v1/social-accounts/connect/youtube', { headers: authHeaders() }, TEST_ENV);
    expect(resOk.status).toBe(200);

    // 25 accounts -> 409
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Pro', is_personal: true, plan: 'pro', plan_status: 'active', created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: makeAccounts(25), error: null });
      return createBuilder({ data: null, error: null });
    });
    const resFull = await app.request('http://localhost/v1/social-accounts/connect/youtube', { headers: authHeaders() }, TEST_ENV);
    expect(resFull.status).toBe(409);
    expect(((await resFull.json()) as any).error).toBe(MESSAGES_ID.QUOTA_ACCOUNTS_EXCEEDED);
  });

  it('GET /connect/youtube at 5/5 on Free allows OAuth when an expired or error account exists on youtube', async () => {
    const uid = '11111111-1111-4111-8111-111111111122';
    mockGetUser.mockResolvedValue({ data: { user: { id: uid, email: 'u2@test.id' } }, error: null });
    for (const badStatus of ['expired', 'error'] as const) {
      mockFrom.mockImplementation((table: string) => {
        if (table === 'profiles') return createBuilder({ data: { id: uid, role: 'user' }, error: null });
        if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, plan: 'free', plan_status: 'active', created_at: '2026-01-01T00:00:00Z' } }, error: null });
        if (table === 'social_accounts') {
          return createBuilder({
            data: [
              { id: 'acc-1', user_id: uid, platform: 'youtube', status: badStatus },
              { id: 'acc-2', user_id: uid, platform: 'instagram', status: 'connected' },
              { id: 'acc-3', user_id: uid, platform: 'facebook', status: 'connected' },
              { id: 'acc-4', user_id: uid, platform: 'tiktok', status: 'connected' },
              { id: 'acc-5', user_id: uid, platform: 'threads', status: 'connected' },
            ],
            error: null,
          });
        }
        return createBuilder({ data: null, error: null });
      });
      const res = await app.request('http://localhost/v1/social-accounts/connect/youtube', { headers: authHeaders() }, TEST_ENV);
      expect(res.status).toBe(200);
      expect(((await res.json()) as any).url).toContain('accounts.google.com');
    }
  });

  it('GET /connect/youtube at 5/5 on Free handles reconnectAccountId and rejects when no reconnectable youtube account exists', async () => {
    const uid = '11111111-1111-4111-8111-111111111133';
    mockGetUser.mockResolvedValue({ data: { user: { id: uid, email: 'u3@test.id' } }, error: null });
    const accountsAllConnected = [
      { id: 'acc-1', user_id: uid, platform: 'youtube', status: 'connected' },
      { id: 'acc-2', user_id: uid, platform: 'instagram', status: 'connected' },
      { id: 'acc-3', user_id: uid, platform: 'facebook', status: 'connected' },
      { id: 'acc-4', user_id: uid, platform: 'tiktok', status: 'connected' },
      { id: 'acc-5', user_id: uid, platform: 'threads', status: 'connected' },
    ];
    const setupAtCapacity = (accounts: any[]) => {
      mockFrom.mockImplementation((table: string) => {
        if (table === 'profiles') return createBuilder({ data: { id: uid, role: 'user' }, error: null });
        if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, plan: 'free', plan_status: 'active', created_at: '2026-01-01T00:00:00Z' } }, error: null });
        if (table === 'social_accounts') return createBuilder({ data: accounts, error: null });
        return createBuilder({ data: null, error: null });
      });
    };

    // Valid reconnectAccountId for connected youtube account -> 200
    setupAtCapacity(accountsAllConnected);
    const resReconnectOk = await app.request(
      'http://localhost/v1/social-accounts/connect/youtube?reconnectAccountId=acc-1',
      { headers: authHeaders() },
      TEST_ENV
    );
    expect(resReconnectOk.status).toBe(200);

    // reconnectAccountId pointing to another platform -> 409
    setupAtCapacity(accountsAllConnected);
    const resWrongPlatform = await app.request(
      'http://localhost/v1/social-accounts/connect/youtube?reconnectAccountId=acc-2',
      { headers: authHeaders() },
      TEST_ENV
    );
    expect(resWrongPlatform.status).toBe(409);

    // No youtube account at all (all 5 on other platforms, even with expired on another platform) -> 409
    setupAtCapacity([
      { id: 'acc-1', user_id: uid, platform: 'instagram', status: 'expired' },
      { id: 'acc-2', user_id: uid, platform: 'facebook', status: 'connected' },
      { id: 'acc-3', user_id: uid, platform: 'tiktok', status: 'connected' },
      { id: 'acc-4', user_id: uid, platform: 'threads', status: 'connected' },
      { id: 'acc-5', user_id: uid, platform: 'pinterest', status: 'connected' },
    ]);
    const resNoYoutube = await app.request(
      'http://localhost/v1/social-accounts/connect/youtube',
      { headers: authHeaders() },
      TEST_ENV
    );
    expect(resNoYoutube.status).toBe(409);
  });

  it('callback with bad state redirects to oauth_state_invalid', async () => {
    mockDecode.mockResolvedValueOnce(null as any);
    mockFrom.mockImplementation(() => createBuilder({ data: null, error: null }));
    const res = await app.request('http://localhost/v1/social-accounts/callback/youtube?state=bad&code=x', {}, TEST_ENV);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('error=oauth_state_invalid');
  });

  it('POST /:id/activate returns 409 when workspace total account limit reached', async () => {
    let filteredByPlatform = false;
    let socialAccountQuery = 0;
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, plan: 'free', plan_status: 'active', created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'social_accounts') {
        socialAccountQuery += 1;
        const b: any = createBuilder(socialAccountQuery === 1
          ? { data: { id: 'acc-1', user_id: USER_ID, platform: 'youtube', pending_group_id: 'g1', status: 'pending' }, error: null }
          : {
              data: [
                { id: 'a1', status: 'connected' },
                { id: 'a2', status: 'connected' },
                { id: 'a3', status: 'connected' },
                { id: 'a4', status: 'expired' },
                { id: 'a5', status: 'error' },
              ],
              error: null,
              count: 5,
            });
        const origEq = b.eq;
        b.eq = mock((col: string, val: unknown) => {
          if (col === 'platform') filteredByPlatform = true;
          return origEq(col, val);
        });
        return b;
      }
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request('http://localhost/v1/social-accounts/acc-1/activate', { method: 'POST', headers: authHeaders() }, TEST_ENV);
    expect(res.status).toBe(409);
    expect(filteredByPlatform).toBe(false);
  });

  it('POST /:id/activate allows activating 6th account on Standard workspace', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Standard', is_personal: true, plan: 'standard', plan_status: 'active', created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'social_accounts') {
        const b: any = createBuilder({ data: null, error: null });
        b.maybeSingle = mock().mockResolvedValueOnce({
          data: { id: 'acc-1', user_id: USER_ID, platform: 'youtube', pending_group_id: null, status: 'pending' },
          error: null,
        });
        b.in = mock().mockReturnValue({
          ...b,
          then: (resolve: any) =>
            resolve({
              data: Array.from({ length: 5 }, (_, i) => ({ id: `a${i + 1}`, status: 'connected' })),
              error: null,
            }),
        });
        b.single = mock().mockResolvedValueOnce({
          data: { id: 'acc-1', platform: 'youtube', platform_account_id: 'yt-6', account_name: 'Ch 6', avatar_url: null, status: 'connected', token_expires_at: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' },
          error: null,
        });
        return b;
      }
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request('http://localhost/v1/social-accounts/acc-1/activate', { method: 'POST', headers: authHeaders() }, TEST_ENV);
    expect(res.status).toBe(200);
  });

  it('POST /:id/activate returns 409 when the atomic account check rejects the update', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'social_accounts') {
        const b: any = createBuilder({ data: null, error: null });
        b.maybeSingle = mock().mockResolvedValueOnce({
          data: { id: 'acc-1', user_id: USER_ID, platform: 'youtube', pending_group_id: 'g1', status: 'pending' },
          error: null,
        });
        b.limit = mock().mockResolvedValueOnce({ data: [], error: null });
        b.single = mock().mockResolvedValueOnce({
          data: null,
          error: { code: 'PT409', message: 'active social account already exists for platform' },
        });
        return b;
      }
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request('http://localhost/v1/social-accounts/acc-1/activate', { method: 'POST', headers: authHeaders() }, TEST_ENV);
    expect(res.status).toBe(409);
    expect((await res.json() as any).error).toBe(MESSAGES_ID.QUOTA_ACCOUNTS_EXCEEDED);
  });

  it('DELETE /:id returns 409 when targets are active', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: { id: 'acc-1', user_id: USER_ID }, error: null });
      if (table === 'post_targets') return createBuilder({ data: [{ id: 't1' }], error: null });
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request('http://localhost/v1/social-accounts/acc-1', { method: 'DELETE', headers: authHeaders() }, TEST_ENV);
    expect(res.status).toBe(409);
  });

  it('DELETE /:id revokes account and clears tokens', async () => {
    const updates: any[] = [];
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'post_targets') return createBuilder({ data: [], error: null });
      if (table === 'social_accounts') {
        const b: any = createBuilder({ data: null, error: null });
        b.maybeSingle = mock().mockResolvedValue({ data: { id: 'acc-1', user_id: USER_ID }, error: null });
        b.update = mock((payload: any) => { updates.push(payload); return b; });
        b.eq = mock(() => b);
        b.then = (resolve: any) => Promise.resolve({ data: null, error: null }).then(resolve);
        return b;
      }
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request('http://localhost/v1/social-accounts/acc-1', { method: 'DELETE', headers: authHeaders() }, TEST_ENV);
    expect(res.status).toBe(200);
    expect(updates[0].status).toBe('revoked');
    expect(updates[0].encrypted_access_token).toBeNull();
  });

  it('callback single candidate connects and redirects', async () => {
    mockDiscover.mockResolvedValueOnce([{ platformAccountId: 'yt-1', accountName: 'Channel', avatarUrl: null, accessToken: 'at', refreshToken: 'rt', expiresAt: null as any }]);
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', plan: 'free', plan_status: 'active' }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: [], error: null });
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request('http://localhost/v1/social-accounts/callback/youtube?state=ok&code=x', {}, TEST_ENV);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('connected=youtube');
  });

  it('callback enforces Free (5), Plus (10), and Pro (25) total account limits across platforms', async () => {
    const makeActive = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        id: `acc-${i + 1}`,
        user_id: USER_ID,
        platform: ['instagram', 'facebook', 'tiktok', 'threads', 'pinterest'][i % 5],
        platform_account_id: `ext-${i + 1}`,
        status: 'connected',
      }));

    // Free: 5th allowed, 6th rejected
    mockDiscover.mockResolvedValueOnce([{ platformAccountId: 'yt-new', accountName: 'New', avatarUrl: null, accessToken: 'at', refreshToken: 'rt', expiresAt: null as any }]);
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', plan: 'free', plan_status: 'active' }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: makeActive(4), error: null });
      return createBuilder({ data: null, error: null });
    });
    const freeOk = await app.request('http://localhost/v1/social-accounts/callback/youtube?state=ok&code=x', {}, TEST_ENV);
    expect(freeOk.status).toBe(302);
    expect(freeOk.headers.get('location')).toContain('connected=youtube');

    mockDiscover.mockResolvedValueOnce([{ platformAccountId: 'yt-new', accountName: 'New', avatarUrl: null, accessToken: 'at', refreshToken: 'rt', expiresAt: null as any }]);
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', plan: 'free', plan_status: 'active' }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: makeActive(5), error: null });
      return createBuilder({ data: null, error: null });
    });
    const freeFull = await app.request('http://localhost/v1/social-accounts/callback/youtube?state=ok&code=x', {}, TEST_ENV);
    expect(freeFull.status).toBe(302);
    expect(freeFull.headers.get('location')).toContain('error=quota_exceeded');

    // Standard: 10th allowed, 11th rejected
    mockDiscover.mockResolvedValueOnce([{ platformAccountId: 'yt-new', accountName: 'New', avatarUrl: null, accessToken: 'at', refreshToken: 'rt', expiresAt: null as any }]);
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', plan: 'standard', plan_status: 'active' }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: makeActive(9), error: null });
      return createBuilder({ data: null, error: null });
    });
    const stdOk = await app.request('http://localhost/v1/social-accounts/callback/youtube?state=ok&code=x', {}, TEST_ENV);
    expect(stdOk.status).toBe(302);
    expect(stdOk.headers.get('location')).toContain('connected=youtube');

    mockDiscover.mockResolvedValueOnce([{ platformAccountId: 'yt-new', accountName: 'New', avatarUrl: null, accessToken: 'at', refreshToken: 'rt', expiresAt: null as any }]);
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', plan: 'standard', plan_status: 'active' }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: makeActive(10), error: null });
      return createBuilder({ data: null, error: null });
    });
    const stdFull = await app.request('http://localhost/v1/social-accounts/callback/youtube?state=ok&code=x', {}, TEST_ENV);
    expect(stdFull.status).toBe(302);
    expect(stdFull.headers.get('location')).toContain('error=quota_exceeded');

    // Pro: 25th allowed, 26th rejected
    mockDiscover.mockResolvedValueOnce([{ platformAccountId: 'yt-new', accountName: 'New', avatarUrl: null, accessToken: 'at', refreshToken: 'rt', expiresAt: null as any }]);
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', plan: 'pro', plan_status: 'active' }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: makeActive(24), error: null });
      return createBuilder({ data: null, error: null });
    });
    const proOk = await app.request('http://localhost/v1/social-accounts/callback/youtube?state=ok&code=x', {}, TEST_ENV);
    expect(proOk.status).toBe(302);
    expect(proOk.headers.get('location')).toContain('connected=youtube');

    mockDiscover.mockResolvedValueOnce([{ platformAccountId: 'yt-new', accountName: 'New', avatarUrl: null, accessToken: 'at', refreshToken: 'rt', expiresAt: null as any }]);
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', plan: 'pro', plan_status: 'active' }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: makeActive(25), error: null });
      return createBuilder({ data: null, error: null });
    });
    const proFull = await app.request('http://localhost/v1/social-accounts/callback/youtube?state=ok&code=x', {}, TEST_ENV);
    expect(proFull.status).toBe(302);
    expect(proFull.headers.get('location')).toContain('error=quota_exceeded');
  });

  it('callback allows reconnecting an existing expired account at 5/5 capacity on Free', async () => {
    mockDiscover.mockResolvedValueOnce([
      { platformAccountId: 'yt-1', accountName: 'Channel 1', avatarUrl: null, accessToken: 'at-new', refreshToken: 'rt-new', expiresAt: null as any },
    ]);
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', plan: 'free', plan_status: 'active' }, error: null });
      if (table === 'social_accounts') {
        return createBuilder({
          data: [
            { id: 'acc-1', user_id: USER_ID, platform: 'youtube', platform_account_id: 'yt-1', status: 'expired' },
            { id: 'acc-2', user_id: USER_ID, platform: 'instagram', platform_account_id: 'ig-1', status: 'connected' },
            { id: 'acc-3', user_id: USER_ID, platform: 'facebook', platform_account_id: 'fb-1', status: 'connected' },
            { id: 'acc-4', user_id: USER_ID, platform: 'tiktok', platform_account_id: 'tt-1', status: 'connected' },
            { id: 'acc-5', user_id: USER_ID, platform: 'threads', platform_account_id: 'th-1', status: 'error' },
          ],
          error: null,
        });
      }
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request('http://localhost/v1/social-accounts/callback/youtube?state=ok&code=x', {}, TEST_ENV);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('connected=youtube');
  });

  it('callback rejects re-adding a revoked account or another user inserting at 5/5 capacity on Free', async () => {
    mockDiscover.mockResolvedValueOnce([
      { platformAccountId: 'yt-revoked', accountName: 'Revoked', avatarUrl: null, accessToken: 'at', refreshToken: 'rt', expiresAt: null as any },
    ]);
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', plan: 'free', plan_status: 'active' }, error: null });
      if (table === 'social_accounts') {
        return createBuilder({
          data: [
            { id: 'acc-rev', user_id: USER_ID, platform: 'youtube', platform_account_id: 'yt-revoked', status: 'revoked' },
            { id: 'acc-1', user_id: USER_ID, platform: 'instagram', platform_account_id: 'ig-1', status: 'connected' },
            { id: 'acc-2', user_id: USER_ID, platform: 'facebook', platform_account_id: 'fb-1', status: 'connected' },
            { id: 'acc-3', user_id: USER_ID, platform: 'tiktok', platform_account_id: 'tt-1', status: 'connected' },
            { id: 'acc-4', user_id: USER_ID, platform: 'threads', platform_account_id: 'th-1', status: 'connected' },
            { id: 'acc-5', user_id: USER_ID, platform: 'pinterest', platform_account_id: 'pi-1', status: 'connected' },
          ],
          error: null,
        });
      }
      return createBuilder({ data: null, error: null });
    });
    const revokedRes = await app.request('http://localhost/v1/social-accounts/callback/youtube?state=ok&code=x', {}, TEST_ENV);
    expect(revokedRes.status).toBe(302);
    expect(revokedRes.headers.get('location')).toContain('error=quota_exceeded');

    mockDiscover.mockResolvedValueOnce([
      { platformAccountId: 'yt-other-user', accountName: 'Other User', avatarUrl: null, accessToken: 'at', refreshToken: 'rt', expiresAt: null as any },
    ]);
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', plan: 'free', plan_status: 'active' }, error: null });
      if (table === 'social_accounts') {
        return createBuilder({
          data: [
            { id: 'acc-1', user_id: 'other-user-id', platform: 'youtube', platform_account_id: 'yt-other-user', status: 'expired' },
            { id: 'acc-2', user_id: USER_ID, platform: 'facebook', platform_account_id: 'fb-1', status: 'connected' },
            { id: 'acc-3', user_id: USER_ID, platform: 'tiktok', platform_account_id: 'tt-1', status: 'connected' },
            { id: 'acc-4', user_id: USER_ID, platform: 'threads', platform_account_id: 'th-1', status: 'connected' },
            { id: 'acc-5', user_id: USER_ID, platform: 'pinterest', platform_account_id: 'pi-1', status: 'connected' },
          ],
          error: null,
        });
      }
      return createBuilder({ data: null, error: null });
    });
    const otherUserRes = await app.request('http://localhost/v1/social-accounts/callback/youtube?state=ok&code=x', {}, TEST_ENV);
    expect(otherUserRes.status).toBe(302);
    expect(otherUserRes.headers.get('location')).toContain('error=quota_exceeded');
  });

  it('callback rejects new account when expired Pro trial falls back to Free limit (5)', async () => {
    const expiredAt = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    mockDiscover.mockResolvedValueOnce([
      { platformAccountId: 'yt-6', accountName: 'Channel 6', avatarUrl: null, accessToken: 'at', refreshToken: 'rt', expiresAt: null as any },
    ]);
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspaces') {
        return createBuilder({
          data: { id: 'ws-test', plan: 'pro', plan_status: 'trialing', trial_ends_at: expiredAt },
          error: null,
        });
      }
      if (table === 'social_accounts') {
        return createBuilder({
          data: [
            { id: 'acc-1', user_id: USER_ID, platform: 'instagram', platform_account_id: 'ig-1', status: 'connected' },
            { id: 'acc-2', user_id: USER_ID, platform: 'facebook', platform_account_id: 'fb-1', status: 'connected' },
            { id: 'acc-3', user_id: USER_ID, platform: 'tiktok', platform_account_id: 'tt-1', status: 'connected' },
            { id: 'acc-4', user_id: USER_ID, platform: 'threads', platform_account_id: 'th-1', status: 'connected' },
            { id: 'acc-5', user_id: USER_ID, platform: 'pinterest', platform_account_id: 'pi-1', status: 'connected' },
          ],
          error: null,
        });
      }
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request('http://localhost/v1/social-accounts/callback/youtube?state=ok&code=x', {}, TEST_ENV);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('error=quota_exceeded');
  });

  it('callback multiple candidates redirect to connect_group', async () => {
    mockDecode.mockResolvedValueOnce({ purpose: 'oauth_state' as const, userId: USER_ID, workspaceId: 'ws-test', platform: 'facebook' as const, exp: Date.now() + 60000, nonce: 'n' } as any);
    mockDiscover.mockResolvedValueOnce([
      { platformAccountId: 'p1', accountName: 'P1', avatarUrl: null, accessToken: 'a1', refreshToken: null as any, expiresAt: null as any },
      { platformAccountId: 'p2', accountName: 'P2', avatarUrl: null, accessToken: 'a2', refreshToken: null as any, expiresAt: null as any },
    ]);
    mockFrom.mockImplementation((table: string) => {
      if (table === 'social_accounts') return createBuilder({ data: [], error: null });
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request('http://localhost/v1/social-accounts/callback/facebook?state=ok&code=x', {}, TEST_ENV);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('connect_group=');
  });

  it('callback zero candidates redirects no_accounts', async () => {
    mockDiscover.mockResolvedValueOnce([]);
    mockFrom.mockImplementation(() => createBuilder({ data: null, error: null }));
    const res = await app.request('http://localhost/v1/social-accounts/callback/youtube?state=ok&code=x', {}, TEST_ENV);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('error=no_accounts');
  });

  it('callback zero candidates for facebook logs sanitized diagnostics and redirects no_accounts', async () => {
    mockDecode.mockResolvedValueOnce({ purpose: 'oauth_state' as const, userId: USER_ID, workspaceId: 'ws-test', platform: 'facebook' as const, exp: Date.now() + 60000, nonce: 'n' } as any);
    spyOn(oauthModule, 'exchangeOAuthCode').mockImplementationOnce((async () => ({ accessToken: 'SECRET_META_TOKEN', refreshToken: null, expiresAt: null })) as any);
    mockDiscover.mockResolvedValueOnce([]);
    mockFrom.mockImplementation(() => createBuilder({ data: null, error: null }));
    const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});

    const res = await app.request('http://localhost/v1/social-accounts/callback/facebook?state=ok&code=x', {}, TEST_ENV);

    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('error=no_accounts');
    expect(mockDiagnoseMeta).toHaveBeenCalledTimes(1);
    expect(mockDiagnoseMeta.mock.calls[0]?.[0]).toBe('facebook');
    expect((mockDiagnoseMeta.mock.calls[0]?.[1] as any)?.accessToken).toBe('SECRET_META_TOKEN');

    const warnPayload = JSON.stringify(warnSpy.mock.calls);
    expect(warnPayload).toContain('[oauth][meta] no_accounts');
    expect(warnPayload).not.toContain('SECRET_META_TOKEN');
    expect(warnPayload).not.toContain('access_token');
    expect(warnPayload).not.toContain('refresh_token');
    warnSpy.mockRestore();
  });

  describe('tiktok creator info', () => {

    it('returns parsed creator info for connected TikTok account', async () => {
      mockFrom.mockImplementation((table: string) => {
        if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
        if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
        if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
        if (table === 'social_accounts') return createBuilder({ data: { id: 'acc-1', user_id: USER_ID, platform: 'tiktok', status: 'connected', encrypted_access_token: 'enc' }, error: null });
        return createBuilder({ data: null, error: null });
      });
      const { decryptToken } = await import('../lib/crypto');
      // decryptToken is not mocked in this file; mock via global fetch only and spy on module
      const cryptoMod = await import('../lib/crypto');
      const decSpy = spyOn(cryptoMod, 'decryptToken').mockResolvedValue('tok');
      const origFetch = globalThis.fetch;
      globalThis.fetch = (async (url: string, init: any) => {
        expect(String(url)).toContain('creator_info/query');
        return new Response(JSON.stringify({
          error: { code: 'ok' },
          data: {
            creator_nickname: 'Creator',
            privacy_level_options: ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'],
            comment_disabled: false,
            duet_disabled: true,
            stitch_disabled: false,
            max_video_post_duration_sec: 60,
          }
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }) as any;
      try {
        const res = await app.request('http://localhost/v1/social-accounts/acc-1/tiktok-creator-info', { headers: authHeaders() }, TEST_ENV);
        expect(res.status).toBe(200);
        const body = await res.json() as any;
        expect(body.creatorNickname).toBe('Creator');
        expect(body.privacyLevelOptions).toEqual(['PUBLIC_TO_EVERYONE', 'SELF_ONLY']);
        expect(body.duetDisabled).toBe(true);
        expect(body.maxVideoPostDurationSec).toBe(60);
      } finally {
        globalThis.fetch = origFetch;
        decSpy.mockRestore();
      }
    });

    it('returns 400 when account is not TikTok and 502 when TikTok fails', async () => {
      mockFrom.mockImplementation((table: string) => {
        if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
        if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
        if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
        if (table === 'social_accounts') return createBuilder({ data: { id: 'acc-1', user_id: USER_ID, platform: 'youtube', status: 'connected', encrypted_access_token: 'enc' }, error: null });
        return createBuilder({ data: null, error: null });
      });
      const res = await app.request('http://localhost/v1/social-accounts/acc-1/tiktok-creator-info', { headers: authHeaders() }, TEST_ENV);
      expect(res.status).toBe(400);

      // now TikTok account but API fails
      mockFrom.mockImplementation((table: string) => {
        if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
        if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
        if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
        if (table === 'social_accounts') return createBuilder({ data: { id: 'acc-1', user_id: USER_ID, platform: 'tiktok', status: 'connected', encrypted_access_token: 'enc' }, error: null });
        return createBuilder({ data: null, error: null });
      });
      const cryptoMod = await import('../lib/crypto');
      const decSpy = spyOn(cryptoMod, 'decryptToken').mockResolvedValue('tok');
      const origFetch = globalThis.fetch;
      globalThis.fetch = (async () => new Response(JSON.stringify({ error: { code: 'fail' } }), { status: 500 })) as any;
      try {
        const res2 = await app.request('http://localhost/v1/social-accounts/acc-1/tiktok-creator-info', { headers: authHeaders() }, TEST_ENV);
        expect(res2.status).toBe(502);
      } finally {
        globalThis.fetch = origFetch;
        decSpy.mockRestore();
      }
    });
  });

});
