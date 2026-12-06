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

  it('GET /connect/youtube allows connect when below per-platform account limit', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: [{ id: 'acc-1' }, { id: 'acc-2' }], error: null });
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request('http://localhost/v1/social-accounts/connect/youtube', { headers: authHeaders() }, TEST_ENV);
    expect(res.status).toBe(200);
  });

  it('GET /connect/youtube returns 409 when platform account limit reached', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: [{ id: 'acc-1' }, { id: 'acc-2' }, { id: 'acc-3' }], error: null });
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request('http://localhost/v1/social-accounts/connect/youtube', { headers: authHeaders() }, TEST_ENV);
    expect(res.status).toBe(409);
    const body = await res.json() as any;
    expect(body.error).toBe(MESSAGES_ID.QUOTA_ACCOUNTS_EXCEEDED);
  });

  it('callback with bad state redirects to oauth_state_invalid', async () => {
    mockDecode.mockResolvedValueOnce(null as any);
    mockFrom.mockImplementation(() => createBuilder({ data: null, error: null }));
    const res = await app.request('http://localhost/v1/social-accounts/callback/youtube?state=bad&code=x', {}, TEST_ENV);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('error=oauth_state_invalid');
  });

  it('POST /:id/activate returns 409 when platform account limit reached', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'social_accounts') {
        const b: any = createBuilder({ data: { id: 'acc-1', user_id: USER_ID, platform: 'youtube', pending_group_id: 'g1', status: 'pending' }, error: null });
        b.maybeSingle = mock()
          .mockResolvedValueOnce({ data: { id: 'acc-1', user_id: USER_ID, platform: 'youtube', pending_group_id: 'g1', status: 'pending' }, error: null });
        // active count query returns 3 accounts (no .limit() in new code)
        b.then = undefined;
        b.in = mock().mockReturnValue({ ...b, then: (resolve: any) => resolve({ data: [{ id: 'a1' }, { id: 'a2' }, { id: 'a3' }], error: null }) });
        return b;
      }
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request('http://localhost/v1/social-accounts/acc-1/activate', { method: 'POST', headers: authHeaders() }, TEST_ENV);
    expect(res.status).toBe(409);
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
      if (table === 'social_accounts') return createBuilder({ data: [], error: null });
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request('http://localhost/v1/social-accounts/callback/youtube?state=ok&code=x', {}, TEST_ENV);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('connected=youtube');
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
