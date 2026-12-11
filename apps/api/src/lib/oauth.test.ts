import { afterEach, describe, expect, it, mock } from 'bun:test';
import { encodeOAuthState, decodeOAuthState, OAUTH_STATE_TTL_MS, type OAuthStatePayload } from './oauth-state';
import {
  OAuthProviderError,
  buildOAuthUrl,
  codeChallengeS256,
  diagnoseMetaAccountDiscovery,
  discoverAccounts,
  exchangeOAuthCode,
  generateCodeVerifier,
  refreshOAuthToken,
  type OAuthProviderEnv,
  type OAuthTokens,
} from './oauth';

const KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const OTHER_KEY = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
const NOW = 1_700_000_000_000;

const payload: OAuthStatePayload = {
  purpose: 'oauth_state',
  userId: 'user-1',
  platform: 'youtube',
  exp: NOW + OAUTH_STATE_TTL_MS,
  nonce: 'nonce-1',
};

const ENV: OAuthProviderEnv = {
  GOOGLE_CLIENT_ID: 'google-client-id',
  GOOGLE_CLIENT_SECRET: 'google-client-secret',
  META_APP_ID: 'meta-app-id',
  META_APP_SECRET: 'meta-app-secret',
  META_INSTAGRAM_LOGIN_CONFIG_ID: 'test-ig-config-id',
  TIKTOK_CLIENT_KEY: 'tiktok-client-key',
  TIKTOK_CLIENT_SECRET: 'tiktok-client-secret',
};

const tokens: OAuthTokens = { accessToken: 'user-token', refreshToken: null, expiresAt: null };

const pageWithIg = {
  id: 'page-1',
  name: 'Page One',
  access_token: 'page-token-1',
  picture: { data: { url: 'https://img.example/page1.png' } },
  instagram_business_account: {
    id: 'ig-1',
    username: 'ig-name',
    profile_picture_url: 'https://img.example/ig1.png',
  },
};

const pageWithoutIg = {
  id: 'page-2',
  name: 'Page Two',
  access_token: 'page-token-2',
  picture: { data: { url: 'https://img.example/page2.png' } },
};

const originalFetch = globalThis.fetch;

function mockFetch(body: unknown, init?: { status?: number }) {
  const fetchMock = mock(async () =>
    new Response(JSON.stringify(body), {
      status: init?.status ?? 200,
      headers: { 'content-type': 'application/json' },
    })
  );
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('OAuth state', () => {
  it('round-trips encrypted state', async () => {
    const state = await encodeOAuthState(payload, KEY);
    await expect(decodeOAuthState(state, KEY, NOW)).resolves.toEqual(payload);
  });

  it('round-trips a PKCE code verifier', async () => {
    const withVerifier: OAuthStatePayload = { ...payload, platform: 'tiktok', codeVerifier: 'verifier-1' };
    const state = await encodeOAuthState(withVerifier, KEY);
    await expect(decodeOAuthState(state, KEY, NOW)).resolves.toEqual(withVerifier);
  });

  it('produces base64url output', async () => {
    const state = await encodeOAuthState(payload, KEY);
    expect(state).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('rejects tampered state', async () => {
    const state = await encodeOAuthState(payload, KEY);
    await expect(decodeOAuthState(`${state}x`, KEY, NOW)).resolves.toBeNull();
  });

  it('rejects tampered ciphertext', async () => {
    const state = await encodeOAuthState(payload, KEY);
    const flipped = `${state.slice(0, -2)}${state.endsWith('A') ? 'B' : 'A'}`;
    await expect(decodeOAuthState(flipped, KEY, NOW)).resolves.toBeNull();
  });

  it('rejects expired state', async () => {
    const state = await encodeOAuthState(payload, KEY);
    await expect(decodeOAuthState(state, KEY, payload.exp + 1)).resolves.toBeNull();
  });

  it('rejects state whose exp equals now', async () => {
    const state = await encodeOAuthState(payload, KEY);
    await expect(decodeOAuthState(state, KEY, payload.exp)).resolves.toBeNull();
  });

  it('rejects state encrypted with a different key', async () => {
    const state = await encodeOAuthState(payload, KEY);
    await expect(decodeOAuthState(state, OTHER_KEY, NOW)).resolves.toBeNull();
  });

  it('rejects wrong purpose', async () => {
    const wrongPurpose = await encodeOAuthState({ ...payload, purpose: 'oauth_state_x' } as never, KEY);
    await expect(decodeOAuthState(wrongPurpose, KEY, NOW)).resolves.toBeNull();
  });

  it('never throws on invalid input', async () => {
    await expect(decodeOAuthState('', KEY, NOW)).resolves.toBeNull();
    await expect(decodeOAuthState('not-base64url!!!', KEY, NOW)).resolves.toBeNull();
    await expect(decodeOAuthState('AAAA', KEY, NOW)).resolves.toBeNull();
    await expect(decodeOAuthState(null as never, KEY, NOW)).resolves.toBeNull();
    await expect(decodeOAuthState(undefined as never, KEY, NOW)).resolves.toBeNull();
    await expect(decodeOAuthState(123 as never, KEY, NOW)).resolves.toBeNull();
  });
});

describe('PKCE', () => {
  it('generates a 43-character base64url verifier', () => {
    const verifier = generateCodeVerifier();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generateCodeVerifier()).not.toBe(verifier);
  });

  it('computes S256 challenge (RFC 7636 test vector)', async () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    await expect(codeChallengeS256(verifier)).resolves.toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('matches Web Crypto SHA-256 output', async () => {
    const verifier = generateCodeVerifier();
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const expected = btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    await expect(codeChallengeS256(verifier)).resolves.toBe(expected);
  });
});

describe('buildOAuthUrl', () => {
  it('builds the YouTube consent URL with offline access', () => {
    const url = new URL(buildOAuthUrl('youtube', 'state-1', ENV, 'https://api.test/cb'));
    expect(url.origin).toBe('https://accounts.google.com');
    expect(url.pathname).toBe('/o/oauth2/v2/auth');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('prompt')).toBe('consent');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('client_id')).toBe('google-client-id');
    expect(url.searchParams.get('redirect_uri')).toBe('https://api.test/cb');
    expect(url.searchParams.get('state')).toBe('state-1');
    expect(url.searchParams.get('scope')).toContain('youtube.upload');
    expect(url.searchParams.get('scope')).toContain('https://www.googleapis.com/auth/youtube.readonly');
  });

  it('builds the Facebook Page OAuth URL (legacy Page flow)', () => {
    const url = new URL(buildOAuthUrl('facebook', 'state-1', ENV, 'https://api.test/cb'));
    expect(url.origin).toBe('https://www.facebook.com');
    expect(url.pathname).toBe('/v27.0/dialog/oauth');
    expect(url.searchParams.get('client_id')).toBe('meta-app-id');
    expect(url.searchParams.get('config_id')).toBeNull();
    expect(url.searchParams.get('scope')).toBe('pages_show_list,pages_manage_posts,pages_read_engagement');
  });

  it('builds the Facebook Page OAuth URL with optional FB Login for Business config', () => {
    const url = new URL(buildOAuthUrl('facebook', 'state-1', { ...ENV, META_FACEBOOK_LOGIN_CONFIG_ID: 'fb-config-1' }, 'https://api.test/cb'));
    expect(url.origin).toBe('https://www.facebook.com');
    expect(url.pathname).toBe('/v27.0/dialog/oauth');
    expect(url.searchParams.get('client_id')).toBe('meta-app-id');
    expect(url.searchParams.get('config_id')).toBe('fb-config-1');
    expect(url.searchParams.get('scope')).toBeNull();
  });

  it('builds the Instagram Unified Login URL (FB Login for Business config)', () => {
    const url = new URL(buildOAuthUrl('instagram', 'state-1', ENV, 'https://api.test/cb'));
    expect(url.origin).toBe('https://www.facebook.com');
    expect(url.pathname).toBe('/v27.0/dialog/oauth');
    expect(url.searchParams.get('client_id')).toBe('meta-app-id');
    expect(url.searchParams.get('config_id')).toBe('test-ig-config-id');
    expect(url.searchParams.get('scope')).toBeNull();
    expect(url.searchParams.get('response_type')).toBe('code');
  });

  it('builds a TikTok PKCE URL', async () => {
    const verifier = generateCodeVerifier();
    const url = new URL(buildOAuthUrl('tiktok', 'state-1', ENV, 'https://api.test/cb', verifier));
    expect(url.origin + url.pathname).toBe('https://www.tiktok.com/v2/auth/authorize/');
    expect(url.searchParams.get('client_key')).toBe('tiktok-client-key');
    expect(url.searchParams.get('scope')).toBe('user.info.basic,video.publish,video.upload,video.list');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toBe(await codeChallengeS256(verifier));
  });
});

describe('exchangeOAuthCode', () => {
  it('maps a YouTube token response', async () => {
    mockFetch({ access_token: 'a', refresh_token: 'r', expires_in: 3600 });
    await expect(exchangeOAuthCode('youtube', 'code', ENV, 'https://api.test/cb')).resolves.toMatchObject({
      accessToken: 'a',
      refreshToken: 'r',
    });
  });

  it('computes expiresAt from expires_in', async () => {
    mockFetch({ access_token: 'a', refresh_token: 'r', expires_in: 3600 });
    const result = await exchangeOAuthCode('youtube', 'code', ENV, 'https://api.test/cb');
    expect(result.expiresAt).not.toBeNull();
    expect(Date.parse(result.expiresAt ?? '')).toBeGreaterThan(Date.now());
  });

  it('sends a Google authorization-code form', async () => {
    const fetchMock = mockFetch({ access_token: 'a', refresh_token: 'r', expires_in: 3600 });
    await exchangeOAuthCode('youtube', 'the-code', ENV, 'https://api.test/cb');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://oauth2.googleapis.com/token');
    const body = new URLSearchParams(String(init.body));
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(body.get('code')).toBe('the-code');
    expect(body.get('client_id')).toBe('google-client-id');
    expect(body.get('client_secret')).toBe('google-client-secret');
    expect(body.get('redirect_uri')).toBe('https://api.test/cb');
  });

  it('exchanges TikTok code with the PKCE verifier', async () => {
    const fetchMock = mockFetch({
      access_token: 'a',
      refresh_token: 'r',
      expires_in: 86400,
      open_id: 'open-1',
    });
    await expect(
      exchangeOAuthCode('tiktok', 'the-code', ENV, 'https://api.test/cb', 'verifier-1')
    ).resolves.toMatchObject({ accessToken: 'a', refreshToken: 'r' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://open.tiktokapis.com/v2/oauth/token/');
    const body = new URLSearchParams(String(init.body));
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(body.get('client_key')).toBe('tiktok-client-key');
    expect(body.get('client_secret')).toBe('tiktok-client-secret');
    expect(body.get('code_verifier')).toBe('verifier-1');
    expect(body.get('redirect_uri')).toBe('https://api.test/cb');
  });

  it('exchanges Meta code then upgrades to a long-lived token', async () => {
    const fetchMock = mock(async (url: string | URL | Request) => {
      const u = String(url);
      const body = u.includes('grant_type=fb_exchange_token')
        ? { access_token: 'long-lived', token_type: 'bearer', expires_in: 5184000 }
        : { access_token: 'short-lived', token_type: 'bearer', expires_in: 3600 };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await expect(exchangeOAuthCode('facebook', 'the-code', ENV, 'https://api.test/cb')).resolves.toMatchObject({
      accessToken: 'long-lived',
      refreshToken: null,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstUrl = String(fetchMock.mock.calls[0][0]);
    expect(firstUrl).toContain('https://graph.facebook.com/v27.0/oauth/access_token');
    expect(firstUrl).toContain('code=the-code');
    expect(firstUrl).toContain('client_id=meta-app-id');
    expect(firstUrl).toContain('client_secret=meta-app-secret');
    expect(firstUrl).toContain(`redirect_uri=${encodeURIComponent('https://api.test/cb')}`);
    const secondUrl = String(fetchMock.mock.calls[1][0]);
    expect(secondUrl).toContain('grant_type=fb_exchange_token');
    expect(secondUrl).toContain('fb_exchange_token=short-lived');
  });

  it('throws OAuthProviderError on provider failure without leaking provider payloads', async () => {
    mockFetch(
      { error: { message: 'SECRET_PROVIDER_DETAIL', code: 190 }, error_description: 'leaky' },
      { status: 400 }
    );
    const err = await exchangeOAuthCode('youtube', 'code', ENV, 'https://api.test/cb').catch((e) => e);
    expect(err).toBeInstanceOf(OAuthProviderError);
    expect(typeof err.code).toBe('string');
    expect(err.code.length).toBeGreaterThan(0);
    expect(JSON.stringify(err)).not.toContain('SECRET_PROVIDER_DETAIL');
    expect(String(err.message)).not.toContain('SECRET_PROVIDER_DETAIL');
    expect(err.body).toBeUndefined();
  });

  it('throws OAuthProviderError when the provider response is unusable', async () => {
    mockFetch({ something: 'else' });
    await expect(exchangeOAuthCode('youtube', 'code', ENV, 'https://api.test/cb')).rejects.toBeInstanceOf(
      OAuthProviderError
    );
  });
});

describe('refreshOAuthToken', () => {
  it('refreshes a Google token', async () => {
    const fetchMock = mockFetch({ access_token: 'a2', expires_in: 3600 });
    await expect(refreshOAuthToken('youtube', 'stored-refresh', ENV)).resolves.toMatchObject({
      accessToken: 'a2',
      refreshToken: 'stored-refresh',
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://oauth2.googleapis.com/token');
    const body = new URLSearchParams(String(init.body));
    expect(body.get('grant_type')).toBe('refresh_token');
    expect(body.get('refresh_token')).toBe('stored-refresh');
  });

  it('refreshes TikTok and updates both tokens', async () => {
    const fetchMock = mockFetch({ access_token: 'a2', refresh_token: 'r2', expires_in: 86400 });
    await expect(refreshOAuthToken('tiktok', 'stored-refresh', ENV)).resolves.toMatchObject({
      accessToken: 'a2',
      refreshToken: 'r2',
    });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = new URLSearchParams(String(init.body));
    expect(body.get('grant_type')).toBe('refresh_token');
    expect(body.get('refresh_token')).toBe('stored-refresh');
    expect(body.get('client_key')).toBe('tiktok-client-key');
  });

  it('throws OAuthProviderError on invalid_grant', async () => {
    mockFetch({ error: 'invalid_grant' }, { status: 400 });
    const err = await refreshOAuthToken('youtube', 'stored-refresh', ENV).catch((e) => e);
    expect(err).toBeInstanceOf(OAuthProviderError);
    expect(err.code).toBe('oauth_invalid_grant');
  });

  it('does not refresh Meta platforms', async () => {
    const fetchMock = mockFetch({});
    await expect(refreshOAuthToken('facebook', 'x', ENV)).rejects.toBeInstanceOf(OAuthProviderError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('discoverAccounts', () => {
  it('discovers Facebook Pages (legacy Page flow)', async () => {
    mockFetch({ data: [pageWithIg, pageWithoutIg] });
    await expect(discoverAccounts('facebook', tokens, ENV)).resolves.toEqual([
      expect.objectContaining({ platformAccountId: 'page-1', accountName: 'Page One', accessToken: 'page-token-1', refreshToken: null, expiresAt: null }),
      expect.objectContaining({ platformAccountId: 'page-2', accountName: 'Page Two', accessToken: 'page-token-2', refreshToken: null, expiresAt: null }),
    ]);
  });

  it('discovers Instagram professional accounts (Unified Login assigned accounts)', async () => {
    const fetchMock = mockFetch({
      data: [
        { id: 'ig-1', username: 'ig-name', profile_picture_url: 'https://img.example/ig1.png' },
        { id: 'ig-2', username: 'ig-two' },
      ],
    });
    const result = await discoverAccounts('instagram', tokens, ENV);
    expect(result).toEqual([
      expect.objectContaining({ platformAccountId: 'ig-1', accountName: 'ig-name', avatarUrl: 'https://img.example/ig1.png', accessToken: 'user-token', refreshToken: null, expiresAt: null }),
      expect.objectContaining({ platformAccountId: 'ig-2', accountName: 'ig-two', accessToken: 'user-token', refreshToken: null, expiresAt: null }),
    ]);
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toContain('/me/assigned_instagram_accounts');
    expect(url).toContain('fields=');
  });

  it('never returns broken Facebook Page candidates', async () => {
    mockFetch({
      data: [
        { id: 'no-token-page', name: 'No Token' }, // missing page access token
        { ...pageWithoutIg, id: 'empty-token-page', access_token: '' }, // empty page access token
        { name: 'No Id', access_token: 't' }, // missing page id
      ],
    });
    await expect(discoverAccounts('facebook', tokens, ENV)).resolves.toEqual([]);
  });

  it('never returns broken Instagram candidates', async () => {
    mockFetch({ data: [{ username: 'missing-id' }, { id: '', username: 'empty-id' }] });
    await expect(discoverAccounts('instagram', tokens, ENV)).resolves.toEqual([]);
  });

  it('returns empty array when there are no candidates', async () => {
    mockFetch({ data: [] });
    await expect(discoverAccounts('facebook', tokens, ENV)).resolves.toEqual([]);
    await expect(discoverAccounts('instagram', tokens, ENV)).resolves.toEqual([]);
  });

  it('discovers a YouTube channel', async () => {
    mockFetch({
      items: [
        {
          id: 'chan-1',
          snippet: { title: 'My Channel', thumbnails: { default: { url: 'https://img.example/chan.png' } } },
        },
      ],
    });
    await expect(discoverAccounts('youtube', tokens, ENV)).resolves.toEqual([
      expect.objectContaining({ platformAccountId: 'chan-1', accountName: 'My Channel', avatarUrl: 'https://img.example/chan.png' }),
    ]);
  });

  it('discovers TikTok user info', async () => {
    mockFetch({
      data: { open_id: 'open-1', union_id: 'union-1', avatar_url: 'https://img.example/tt.png', display_name: 'TikToker' },
      error: { code: 'ok', message: '', log_id: 'x' },
    });
    await expect(discoverAccounts('tiktok', tokens, ENV)).resolves.toEqual([
      expect.objectContaining({ platformAccountId: 'open-1', accountName: 'TikToker', avatarUrl: 'https://img.example/tt.png' }),
    ]);
  });
});

describe('diagnoseMetaAccountDiscovery', () => {
  it('returns sanitized permission/page diagnostics without exposing tokens', async () => {
    const calls: string[] = [];
    const fetchMock = mock(async (url: string | URL | Request) => {
      const u = String(url);
      calls.push(u);
      const body = u.includes('/debug_token')
        ? { data: { granular_scopes: [{ scope: 'pages_show_list', target_ids: ['p1', 'p2'] }, { scope: 'pages_manage_posts', target_ids: ['p1'] }] } }
        : u.includes('/permissions')
          ? { data: [{ permission: 'pages_show_list', status: 'granted' }, { permission: 'pages_manage_posts', status: 'declined' }] }
          : u.includes('/me/accounts')
            ? { data: [{ id: 'p1', name: 'P1', access_token: 'SECRET_PAGE_TOKEN' }, { id: 'p2', name: 'No Token' }] }
            : { id: 'user-1' };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const diag = await diagnoseMetaAccountDiscovery('facebook', { accessToken: 'SECRET_USER_TOKEN', refreshToken: null, expiresAt: null }, ENV);
    expect(diag.userIdPresent).toBe(true);
    expect(diag.permissions).toEqual([
      { permission: 'pages_show_list', status: 'granted' },
      { permission: 'pages_manage_posts', status: 'declined' },
    ]);
    expect(diag.granularScopes).toEqual([
      { scope: 'pages_show_list', targetIdsCount: 2 },
      { scope: 'pages_manage_posts', targetIdsCount: 1 },
    ]);
    expect(diag.candidatesReturned).toBe(2);
    expect(diag.candidatesUsable).toBe(1);
    expect(diag.candidatesMissingToken).toBe(1);
    expect(diag.candidatesMissingId).toBe(0);

    const serialized = JSON.stringify(diag);
    expect(serialized).not.toContain('SECRET_USER_TOKEN');
    expect(serialized).not.toContain('SECRET_PAGE_TOKEN');
    // also ensure we did not log/carry tokens in diagnostics structure
    expect(calls.some((u) => u.includes('/me/permissions'))).toBe(true);
    expect(calls.some((u) => u.includes('/me/accounts'))).toBe(true);
  });
});
