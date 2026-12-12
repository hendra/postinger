import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@jadwaloka/db';
import { app } from '../index';
import { hashAgentToken } from '../lib/agent-tokens';
import {
  decodeOAuthAuthReq,
  encodeOAuthAuthReq,
  generateOAuthAccessToken,
  generateOAuthClientId,
  generateOAuthCode,
  generateOAuthRefreshToken,
  isOAuthAccessTokenFormat,
  isValidRedirectUri,
  resolveApiPublicUrl,
  verifyPkceS256,
} from '../lib/mcp-oauth';
import { TEST_ENV, createBuilder } from '../test/helpers';

async function sha256Base64Url(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  let bin = '';
  for (const b of new Uint8Array(digest)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

describe('MCP OAuth 2.1 discovery endpoints & CORS', () => {
  it('GET /.well-known/oauth-protected-resource returns protected resource metadata', async () => {
    const res = await app.request(
      'https://api.jadwaloka.id/.well-known/oauth-protected-resource',
      { method: 'GET' },
      { ...TEST_ENV, API_PUBLIC_URL: 'https://api.jadwaloka.id/' }
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({
      resource: 'https://api.jadwaloka.id/v1/mcp',
      authorization_servers: ['https://api.jadwaloka.id'],
      scopes_supported: ['read', 'draft', 'schedule', 'publish'],
      bearer_methods_supported: ['header'],
    });
  });

  it('GET /.well-known/oauth-protected-resource/v1/mcp returns the same protected resource metadata', async () => {
    const res = await app.request(
      'https://api.jadwaloka.id/.well-known/oauth-protected-resource/v1/mcp',
      { method: 'GET' },
      { ...TEST_ENV, API_PUBLIC_URL: 'https://api.jadwaloka.id' }
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({
      resource: 'https://api.jadwaloka.id/v1/mcp',
      authorization_servers: ['https://api.jadwaloka.id'],
      scopes_supported: ['read', 'draft', 'schedule', 'publish'],
      bearer_methods_supported: ['header'],
    });
  });

  it('GET /.well-known/oauth-authorization-server returns authorization server metadata', async () => {
    const res = await app.request(
      'http://localhost:8789/.well-known/oauth-authorization-server',
      { method: 'GET' },
      TEST_ENV
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.issuer).toBe('http://localhost:8789');
    expect(body.authorization_endpoint).toBe('http://localhost:8789/oauth/authorize');
    expect(body.token_endpoint).toBe('http://localhost:8789/oauth/token');
    expect(body.registration_endpoint).toBe('http://localhost:8789/oauth/register');
    expect(body.revocation_endpoint).toBe('http://localhost:8789/oauth/revoke');
    expect(body.code_challenge_methods_supported).toEqual(['S256']);
    expect(body.scopes_supported).toEqual(['read', 'draft', 'schedule', 'publish']);
    expect(body.response_types_supported).toEqual(['code']);
    expect(body.grant_types_supported).toEqual(['authorization_code', 'refresh_token']);
    expect(body.token_endpoint_auth_methods_supported).toEqual(['none', 'client_secret_post']);
  });

  it('OPTIONS /.well-known/oauth-authorization-server returns permissive CORS headers while /v1/mcp* keeps strict Origin enforcement', async () => {
    const preflight = await app.request(
      'http://localhost/.well-known/oauth-authorization-server',
      {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://claude.ai',
          'Access-Control-Request-Method': 'GET',
        },
      },
      TEST_ENV
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe('*');

    const oauthPreflight = await app.request(
      'http://localhost/oauth/token',
      {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://claude.ai',
          'Access-Control-Request-Method': 'POST',
        },
      },
      TEST_ENV
    );
    expect(oauthPreflight.status).toBe(204);
    expect(oauthPreflight.headers.get('Access-Control-Allow-Origin')).toBe('*');

    const untrustedMcp = await app.request(
      'http://localhost/v1/mcp/tools',
      {
        method: 'POST',
        headers: { Origin: 'https://evil.example' },
      },
      TEST_ENV
    );
    expect(untrustedMcp.status).toBe(403);

    const trustedMcpSubpath = await app.request(
      'http://localhost/v1/mcp/tools',
      {
        method: 'POST',
        headers: { Origin: 'https://app.jadwaloka.id' },
      },
      TEST_ENV
    );
    expect(trustedMcpSubpath.status).toBe(404);
  });
});

describe('mcp-oauth helpers', () => {
  it('generates prefixed tokens and validates access token format', () => {
    const clientId = generateOAuthClientId();
    expect(clientId).toMatch(/^mcpc_[A-Za-z0-9_-]{22,}$/);

    const code = generateOAuthCode();
    expect(code).toMatch(/^pst_oc_[A-Za-z0-9_-]{43}$/);

    const accessToken = generateOAuthAccessToken();
    expect(accessToken).toMatch(/^pst_oa_[A-Za-z0-9_-]{43}$/);
    expect(isOAuthAccessTokenFormat(accessToken)).toBe(true);
    expect(isOAuthAccessTokenFormat('pst_short')).toBe(false);
    expect(isOAuthAccessTokenFormat('pst_or_abcdefghijklmnopqrstuvwxyzABCDEFGH123456')).toBe(false);

    const refreshToken = generateOAuthRefreshToken();
    expect(refreshToken).toMatch(/^pst_or_[A-Za-z0-9_-]{43}$/);
  });

  it('validates redirect URIs per RFC 8252', () => {
    expect(isValidRedirectUri('https://claude.ai/api/mcp/auth_callback')).toBe(true);
    expect(isValidRedirectUri('http://127.0.0.1:8080/callback')).toBe(true);
    expect(isValidRedirectUri('http://localhost:3000/cb')).toBe(true);
    expect(isValidRedirectUri('http://[::1]:9000/cb')).toBe(true);

    expect(isValidRedirectUri('https://claude.ai/cb#frag')).toBe(false);
    expect(isValidRedirectUri('https://claude.ai/cb#')).toBe(false);
    expect(isValidRedirectUri('http://claude.ai/cb')).toBe(false);
    expect(isValidRedirectUri('http://192.168.1.1/cb')).toBe(false);
    expect(isValidRedirectUri('https://10.0.0.1/cb')).toBe(false);
    expect(isValidRedirectUri('https://[2001:db8::1]/cb')).toBe(false);
    expect(isValidRedirectUri('http://[2001:db8::1]/cb')).toBe(false);
    expect(isValidRedirectUri('javascript:alert(1)')).toBe(false);
    expect(isValidRedirectUri('not-a-url')).toBe(false);
  });

  it('verifies PKCE S256 challenges', async () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    const challenge = await sha256Base64Url(verifier);
    expect(await verifyPkceS256(verifier, challenge)).toBe(true);
    expect(await verifyPkceS256(verifier + 'x', challenge)).toBe(false);
    expect(await verifyPkceS256('too-short', challenge)).toBe(false);
    expect(await verifyPkceS256(verifier, 'wrong-challenge')).toBe(false);
  });

  it('encodes and decodes encrypted OAuth auth requests and rejects tampered/expired payloads', async () => {
    const now = 1_700_000_000_000;
    const payload = {
      purpose: 'mcp_oauth_auth_req' as const,
      clientId: 'mcpc_testclient123456789012',
      redirectUri: 'https://claude.ai/api/mcp/auth_callback',
      scopes: ['read', 'draft'] as const,
      codeChallenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
      codeChallengeMethod: 'S256' as const,
      state: 'xyz',
      resource: 'https://api.jadwaloka.id/v1/mcp',
      exp: now + 60_000,
      nonce: 'nonce-123',
    };

    const token = await encodeOAuthAuthReq(payload, TEST_ENV.TOKEN_ENCRYPTION_KEY);
    const decoded = await decodeOAuthAuthReq(token, TEST_ENV.TOKEN_ENCRYPTION_KEY, now);
    expect(decoded).toEqual(payload);

    expect(await decodeOAuthAuthReq(token, TEST_ENV.TOKEN_ENCRYPTION_KEY, now + 60_000)).toBeNull();
    expect(await decodeOAuthAuthReq(token + 'tamper', TEST_ENV.TOKEN_ENCRYPTION_KEY, now)).toBeNull();
    expect(await decodeOAuthAuthReq(token, 'wrong-key', now)).toBeNull();
  });

  it('resolves API public URL from env or request URL', () => {
    expect(resolveApiPublicUrl({ ...TEST_ENV, API_PUBLIC_URL: 'https://api.jadwaloka.id///' }, 'http://localhost/foo')).toBe('https://api.jadwaloka.id');
    expect(resolveApiPublicUrl(TEST_ENV, 'http://localhost:8789/foo')).toBe('http://localhost:8789');
  });
});

describe('POST /oauth/register (RFC 7591 DCR)', () => {
  let mockFrom: ReturnType<typeof mock>;
  let insertedClients: Array<Record<string, unknown>>;

  beforeEach(() => {
    insertedClients = [];
    mockFrom = mock((table: string) => {
      if (table === 'mcp_oauth_clients') {
        const b = createBuilder({ data: null, error: null });
        b.insert = mock((row: Record<string, unknown>) => {
          insertedClients.push(row);
          return b;
        });
        return b;
      }
      return createBuilder({ data: null, error: null });
    });
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation((() => ({ from: mockFrom })) as any);
  });

  afterEach(() => {
    mock.restore();
  });

  async function registerRequest(body: unknown, headers: Record<string, string> = {}) {
    return app.request(
      'http://localhost/oauth/register',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.10',
          ...headers,
        },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      },
      TEST_ENV
    );
  }

  it('registers a public PKCE client with valid https and loopback redirect URIs', async () => {
    const before = Date.now();
    const res = await registerRequest({
      client_name: 'Claude Desktop',
      token_endpoint_auth_method: 'none',
      redirect_uris: ['https://claude.ai/api/mcp/auth_callback', 'http://localhost:3000/callback'],
    });
    const after = Date.now();

    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.client_id).toMatch(/^mcpc_[A-Za-z0-9_-]{22,}$/);
    expect(body.client_secret).toBeUndefined();
    expect(body.client_name).toBe('Claude Desktop');
    expect(body.token_endpoint_auth_method).toBe('none');
    expect(body.redirect_uris).toEqual([
      'https://claude.ai/api/mcp/auth_callback',
      'http://localhost:3000/callback',
    ]);
    expect(body.grant_types).toEqual(['authorization_code', 'refresh_token']);
    expect(body.response_types).toEqual(['code']);
    expect(typeof body.client_id_issued_at).toBe('number');

    expect(insertedClients).toHaveLength(1);
    const row = insertedClients[0]!;
    expect(row.client_id).toBe(body.client_id);
    expect(row.client_secret_hash).toBeNull();
    expect(row.token_endpoint_auth_method).toBe('none');
    expect(typeof row.unused_expires_at).toBe('string');

    const unusedExpMs = Date.parse(row.unused_expires_at as string);
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    expect(unusedExpMs).toBeGreaterThanOrEqual(before + sevenDaysMs - 1000);
    expect(unusedExpMs).toBeLessThanOrEqual(after + sevenDaysMs + 1000);
  });

  it('registers a client_secret_post client and stores only the SHA-256 secret hash', async () => {
    const res = await registerRequest(
      {
        token_endpoint_auth_method: 'client_secret_post',
        redirect_uris: ['https://app.example.com/oauth/cb'],
        scope: 'read draft',
      },
      { 'CF-Connecting-IP': '198.51.100.11' }
    );

    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.client_id).toMatch(/^mcpc_[A-Za-z0-9_-]{22,}$/);
    expect(typeof body.client_secret).toBe('string');
    expect((body.client_secret as string).length).toBeGreaterThanOrEqual(32);
    expect(body.client_secret_expires_at).toBe(0);
    expect(body.client_name).toBe('MCP Client');
    expect(body.token_endpoint_auth_method).toBe('client_secret_post');
    expect(body.scope).toBe('read draft');

    expect(insertedClients).toHaveLength(1);
    const row = insertedClients[0]!;
    expect(row.client_secret_hash).toBe(await hashAgentToken(body.client_secret as string));
    expect(row.scope).toBe('read draft');
  });

  it('rejects invalid client registration payloads with 400', async () => {
    const invalidPayloads: Array<{ name: string; payload: unknown }> = [
      { name: 'malformed JSON', payload: '{bad json' },
      { name: 'empty redirect_uris', payload: { redirect_uris: [] } },
      { name: 'non-loopback http redirect_uri', payload: { redirect_uris: ['http://example.com/cb'] } },
      { name: 'private ipv4 http redirect_uri', payload: { redirect_uris: ['http://192.168.1.10/cb'] } },
      { name: 'non-loopback ipv6 https redirect_uri', payload: { redirect_uris: ['https://[2001:db8::1]/cb'] } },
      { name: 'redirect_uri with fragment', payload: { redirect_uris: ['https://evil.com/cb#frag'] } },
      { name: 'javascript scheme redirect_uri', payload: { redirect_uris: ['javascript:alert(1)'] } },
      {
        name: 'disallowed grant_type client_credentials',
        payload: { redirect_uris: ['https://claude.ai/cb'], grant_types: ['client_credentials'] },
      },
      {
        name: 'disallowed response_type token',
        payload: { redirect_uris: ['https://claude.ai/cb'], response_types: ['token'] },
      },
      {
        name: 'invalid scope',
        payload: { redirect_uris: ['https://claude.ai/cb'], scope: 'read admin' },
      },
      {
        name: 'empty scope',
        payload: { redirect_uris: ['https://claude.ai/cb'], scope: '   ' },
      },
      {
        name: 'blank client_name',
        payload: { redirect_uris: ['https://claude.ai/cb'], client_name: '   ' },
      },
    ];

    for (let i = 0; i < invalidPayloads.length; i++) {
      const { payload } = invalidPayloads[i]!;
      const res = await registerRequest(payload, {
        'CF-Connecting-IP': `198.51.100.${50 + i}`,
      });
      expect(res.status).toBe(400);
    }
    expect(insertedClients).toHaveLength(0);
  });

  it('enforces 20/min IP rate limit keyed by CF-Connecting-IP with x-forwarded-for fallback', async () => {
    const validPayload = { redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] };
    const ip = '203.0.113.77';

    for (let i = 0; i < 20; i++) {
      const res = await app.request(
        'http://localhost/oauth/register',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-forwarded-for': `${ip}, 10.0.0.1`,
          },
          body: JSON.stringify(validPayload),
        },
        TEST_ENV
      );
      expect(res.status).toBe(201);
    }

    const limited = await app.request(
      'http://localhost/oauth/register',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': `${ip}, 10.0.0.2`,
        },
        body: JSON.stringify(validPayload),
      },
      TEST_ENV
    );
    expect(limited.status).toBe(429);

    const otherIpRes = await registerRequest(validPayload, { 'CF-Connecting-IP': '203.0.113.78' });
    expect(otherIpRes.status).toBe(201);
  });

  it('sets Cache-Control: no-store, tolerates extra RFC 7591 fields, and returns 500 on DB insert failure', async () => {
    const okRes = await registerRequest(
      {
        redirect_uris: ['http://[::1]:9000/cb'],
        software_id: 'claude-desktop',
        token_endpoint_auth_method: 'client_secret_post',
      },
      { 'CF-Connecting-IP': '203.0.113.79', 'x-forwarded-for': '203.0.113.77' }
    );
    expect(okRes.status).toBe(201);
    expect(okRes.headers.get('Cache-Control')).toBe('no-store');

    mockFrom.mockImplementationOnce(() => createBuilder({ data: null, error: { message: 'db down' } }));
    const failRes = await registerRequest(
      { redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] },
      { 'CF-Connecting-IP': '203.0.113.80' }
    );
    expect(failRes.status).toBe(500);
    const failBody = (await failRes.json()) as Record<string, unknown>;
    expect(failBody.error).toBe('server_error');
  });
});


describe('OAuth 2.1 Authorization, Consent, Token Exchange, Rotation & Revocation', () => {
  const CLIENT_ID = 'mcpc_testclient123456789012';
  const REDIRECT_URI = 'https://claude.ai/api/mcp/auth_callback';
  const WORKSPACE_OWNER_ID = '33333333-3333-4333-8333-333333333333';
  const WORKSPACE_MEMBER_ID = '44444444-4444-4444-8444-444444444444';
  const USER_ID = '11111111-1111-4111-8111-111111111111';
  const GRANT_ID = '55555555-5555-4555-8555-555555555555';
  const CODE_VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';

  let mockFrom: ReturnType<typeof mock>;
  let mockAuthGetUser: ReturnType<typeof mock>;

  beforeEach(() => {
    mockAuthGetUser = mock(async () => ({
      data: { user: { id: USER_ID, email: 'owner@jadwaloka.test' } },
      error: null,
    }));
    mockFrom = mock(() => createBuilder({ data: null, error: null }));
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation((() => ({
      auth: { getUser: mockAuthGetUser },
      from: mockFrom,
    })) as any);
    spyOn(dbModule, 'createSupabaseUser').mockImplementation((() => ({
      from: mockFrom,
    })) as any);
  });

  afterEach(() => {
    mock.restore();
  });

  const baseClient = {
    id: 'client-uuid-1',
    client_id: CLIENT_ID,
    client_secret_hash: null as string | null,
    client_name: 'Claude Desktop',
    redirect_uris: [REDIRECT_URI],
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    scope: 'read draft',
    unused_expires_at: new Date(Date.now() + 86_400_000).toISOString(),
  };

  describe('GET /oauth/authorize', () => {
    it('redirects 302 to FRONTEND_APP_URL/oauth/authorize?req=... for valid PKCE S256 request', async () => {
      const challenge = await sha256Base64Url(CODE_VERIFIER);
      mockFrom.mockImplementation((table: string) => {
        if (table === 'mcp_oauth_clients') return createBuilder({ data: baseClient, error: null });
        return createBuilder({ data: null, error: null });
      });

      const params = new URLSearchParams({
        response_type: 'code',
        client_id: CLIENT_ID,
        redirect_uri: REDIRECT_URI,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state: 'state-123',
        scope: 'read draft',
        resource: 'https://api.jadwaloka.id/v1/mcp',
      });

      const res = await app.request(
        `https://api.jadwaloka.id/oauth/authorize?${params.toString()}`,
        { method: 'GET' },
        { ...TEST_ENV, API_PUBLIC_URL: 'https://api.jadwaloka.id' }
      );

      expect(res.status).toBe(302);
      const location = res.headers.get('Location');
      expect(location).toBeTruthy();
      const target = new URL(location!);
      expect(target.origin).toBe(TEST_ENV.FRONTEND_APP_URL!);
      expect(target.pathname).toBe('/oauth/authorize');
      const reqToken = target.searchParams.get('req');
      expect(reqToken).toBeTruthy();

      const decoded = await decodeOAuthAuthReq(reqToken!, TEST_ENV.TOKEN_ENCRYPTION_KEY);
      expect(decoded).not.toBeNull();
      expect(decoded!.clientId).toBe(CLIENT_ID);
      expect(decoded!.redirectUri).toBe(REDIRECT_URI);
      expect(decoded!.scopes).toEqual(['read', 'draft']);
      expect(decoded!.codeChallenge).toBe(challenge);
      expect(decoded!.codeChallengeMethod).toBe('S256');
      expect(decoded!.state).toBe('state-123');
      expect(decoded!.resource).toBe('https://api.jadwaloka.id/v1/mcp');
    });

    it('returns 400 directly without redirecting on invalid authorize parameters', async () => {
      const challenge = await sha256Base64Url(CODE_VERIFIER);

      // 1. Unknown client_id
      mockFrom.mockImplementation(() => createBuilder({ data: null, error: null }));
      const unknownClientRes = await app.request(
        `https://api.jadwaloka.id/oauth/authorize?response_type=code&client_id=mcpc_missing&redirect_uri=${encodeURIComponent(REDIRECT_URI)}&code_challenge=${challenge}&code_challenge_method=S256&state=s1`,
        { method: 'GET' },
        { ...TEST_ENV, API_PUBLIC_URL: 'https://api.jadwaloka.id' }
      );
      expect(unknownClientRes.status).toBe(400);
      expect(unknownClientRes.headers.get('Location')).toBeNull();

      // Valid client for remaining checks
      mockFrom.mockImplementation((table: string) => {
        if (table === 'mcp_oauth_clients') return createBuilder({ data: baseClient, error: null });
        return createBuilder({ data: null, error: null });
      });

      const badCases = [
        // missing code_challenge
        `response_type=code&client_id=${CLIENT_ID}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}&code_challenge_method=S256&state=s1`,
        // code_challenge_method=plain
        `response_type=code&client_id=${CLIENT_ID}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}&code_challenge=${challenge}&code_challenge_method=plain&state=s1`,
        // mismatched redirect_uri
        `response_type=code&client_id=${CLIENT_ID}&redirect_uri=${encodeURIComponent('https://evil.example/cb')}&code_challenge=${challenge}&code_challenge_method=S256&state=s1`,
        // mismatched resource
        `response_type=code&client_id=${CLIENT_ID}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}&code_challenge=${challenge}&code_challenge_method=S256&state=s1&resource=${encodeURIComponent('https://api.jadwaloka.id/v1/other')}`,
      ];

      for (const qs of badCases) {
        const res = await app.request(
          `https://api.jadwaloka.id/oauth/authorize?${qs}`,
          { method: 'GET' },
          { ...TEST_ENV, API_PUBLIC_URL: 'https://api.jadwaloka.id' }
        );
        expect(res.status).toBe(400);
        expect(res.headers.get('Location')).toBeNull();
      }
    });
  });

  describe('GET /v1/oauth/authorize-context', () => {
    it('returns client_name, requestedScopes, and only active owner/admin workspaces (excludes member)', async () => {
      const challenge = await sha256Base64Url(CODE_VERIFIER);
      const reqToken = await encodeOAuthAuthReq(
        {
          purpose: 'mcp_oauth_auth_req',
          clientId: CLIENT_ID,
          redirectUri: REDIRECT_URI,
          scopes: ['read', 'draft'],
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
          state: 'state-xyz',
          exp: Date.now() + 60_000,
          nonce: 'n1',
        },
        TEST_ENV.TOKEN_ENCRYPTION_KEY
      );

      mockFrom.mockImplementation((table: string) => {
        if (table === 'profiles') return createBuilder({ data: { role: 'user' }, error: null });
        if (table === 'mcp_oauth_clients') return createBuilder({ data: baseClient, error: null });
        if (table === 'workspace_members') {
          return createBuilder({
            data: [
              {
                role: 'owner',
                workspace_id: WORKSPACE_OWNER_ID,
                workspaces: { id: WORKSPACE_OWNER_ID, name: 'Main Workspace', is_personal: true },
              },
              {
                role: 'member',
                workspace_id: WORKSPACE_MEMBER_ID,
                workspaces: { id: WORKSPACE_MEMBER_ID, name: 'Member Only', is_personal: false },
              },
            ],
            error: null,
          });
        }
        return createBuilder({ data: null, error: null });
      });

      const res = await app.request(
        `http://localhost/v1/oauth/authorize-context?req=${encodeURIComponent(reqToken)}`,
        {
          method: 'GET',
          headers: { Authorization: 'Bearer test-jwt' },
        },
        TEST_ENV
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        client_name: string;
        requestedScopes: string[];
        workspaces: Array<{ id: string; name: string; role: string }>;
      };
      expect(body.client_name).toBe('Claude Desktop');
      expect(body.requestedScopes).toEqual(['read', 'draft']);
      expect(body.workspaces).toHaveLength(1);
      expect(body.workspaces[0]!.id).toBe(WORKSPACE_OWNER_ID);
      expect(body.workspaces[0]!.role).toBe('owner');
    });
  });

  describe('POST /v1/oauth/consent', () => {
    it('rejects member or non-member with 403 on approve', async () => {
      const challenge = await sha256Base64Url(CODE_VERIFIER);
      const reqToken = await encodeOAuthAuthReq(
        {
          purpose: 'mcp_oauth_auth_req',
          clientId: CLIENT_ID,
          redirectUri: REDIRECT_URI,
          scopes: ['read'],
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
          state: 's1',
          exp: Date.now() + 60_000,
          nonce: 'n2',
        },
        TEST_ENV.TOKEN_ENCRYPTION_KEY
      );

      // Member role -> 403
      mockFrom.mockImplementation((table: string) => {
        if (table === 'profiles') return createBuilder({ data: { role: 'user' }, error: null });
        if (table === 'mcp_oauth_clients') return createBuilder({ data: baseClient, error: null });
        if (table === 'workspace_members') return createBuilder({ data: { role: 'member' }, error: null });
        return createBuilder({ data: null, error: null });
      });

      const memberRes = await app.request(
        'http://localhost/v1/oauth/consent',
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer test-jwt',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            req: reqToken,
            decision: 'approve',
            workspaceId: WORKSPACE_MEMBER_ID,
            scopes: ['read'],
          }),
        },
        TEST_ENV
      );
      expect(memberRes.status).toBe(403);

      // Non-member (null) -> 403
      mockFrom.mockImplementation((table: string) => {
        if (table === 'profiles') return createBuilder({ data: { role: 'user' }, error: null });
        if (table === 'mcp_oauth_clients') return createBuilder({ data: baseClient, error: null });
        if (table === 'workspace_members') return createBuilder({ data: null, error: null });
        return createBuilder({ data: null, error: null });
      });

      const nonMemberRes = await app.request(
        'http://localhost/v1/oauth/consent',
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer test-jwt',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            req: reqToken,
            decision: 'approve',
            workspaceId: WORKSPACE_MEMBER_ID,
            scopes: ['read'],
          }),
        },
        TEST_ENV
      );
      expect(nonMemberRes.status).toBe(403);
    });

    it('approves for owner/admin: stores code hash, clears unused_expires_at, records oauth.authorize audit log, returns redirectTo with code & state', async () => {
      const challenge = await sha256Base64Url(CODE_VERIFIER);
      const reqToken = await encodeOAuthAuthReq(
        {
          purpose: 'mcp_oauth_auth_req',
          clientId: CLIENT_ID,
          redirectUri: REDIRECT_URI,
          scopes: ['read', 'draft'],
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
          state: 'state-approve',
          resource: 'https://api.jadwaloka.id/v1/mcp',
          exp: Date.now() + 60_000,
          nonce: 'n3',
        },
        TEST_ENV.TOKEN_ENCRYPTION_KEY
      );

      const insertedCodes: Array<Record<string, unknown>> = [];
      const updatedClients: Array<Record<string, unknown>> = [];
      const insertedAudits: Array<Record<string, unknown>> = [];

      mockFrom.mockImplementation((table: string) => {
        if (table === 'profiles') return createBuilder({ data: { role: 'user' }, error: null });
        if (table === 'mcp_oauth_clients') {
          const b = createBuilder({ data: baseClient, error: null });
          b.update = mock((patch: Record<string, unknown>) => {
            updatedClients.push(patch);
            return b;
          });
          return b;
        }
        if (table === 'workspace_members') return createBuilder({ data: { role: 'admin' }, error: null });
        if (table === 'mcp_oauth_codes') {
          const b = createBuilder({ data: { id: 'code-1' }, error: null });
          b.insert = mock((row: Record<string, unknown>) => {
            insertedCodes.push(row);
            return b;
          });
          return b;
        }
        if (table === 'workspace_audit_logs') {
          const b = createBuilder({ data: null, error: null });
          b.insert = mock((row: Record<string, unknown>) => {
            insertedAudits.push(row);
            return b;
          });
          return b;
        }
        return createBuilder({ data: null, error: null });
      });

      const res = await app.request(
        'http://localhost/v1/oauth/consent',
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer test-jwt',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            req: reqToken,
            decision: 'approve',
            workspaceId: WORKSPACE_OWNER_ID,
            scopes: ['read'],
          }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as { redirectTo: string };
      const redirectUrl = new URL(body.redirectTo);
      expect(redirectUrl.origin + redirectUrl.pathname).toBe(REDIRECT_URI);
      const rawCode = redirectUrl.searchParams.get('code');
      expect(rawCode).toMatch(/^pst_oc_/);
      expect(redirectUrl.searchParams.get('state')).toBe('state-approve');

      expect(insertedCodes).toHaveLength(1);
      expect(insertedCodes[0]!.code_hash).toBe(await hashAgentToken(rawCode!));
      expect(insertedCodes[0]!.workspace_id).toBe(WORKSPACE_OWNER_ID);
      expect(insertedCodes[0]!.scopes).toEqual(['read']);

      expect(updatedClients).toContainEqual({ unused_expires_at: null });

      expect(insertedAudits).toHaveLength(1);
      expect(insertedAudits[0]!.action).toBe('oauth.authorize');
      expect(insertedAudits[0]!.workspace_id).toBe(WORKSPACE_OWNER_ID);
      expect(insertedAudits[0]!.status).toBe('success');
    });

    it('returns redirectTo with error=access_denied & state on deny', async () => {
      const challenge = await sha256Base64Url(CODE_VERIFIER);
      const reqToken = await encodeOAuthAuthReq(
        {
          purpose: 'mcp_oauth_auth_req',
          clientId: CLIENT_ID,
          redirectUri: REDIRECT_URI,
          scopes: ['read'],
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
          state: 'state-deny',
          exp: Date.now() + 60_000,
          nonce: 'n4',
        },
        TEST_ENV.TOKEN_ENCRYPTION_KEY
      );

      mockFrom.mockImplementation((table: string) => {
        if (table === 'profiles') return createBuilder({ data: { role: 'user' }, error: null });
        if (table === 'mcp_oauth_clients') return createBuilder({ data: baseClient, error: null });
        return createBuilder({ data: null, error: null });
      });

      const res = await app.request(
        'http://localhost/v1/oauth/consent',
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer test-jwt',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            req: reqToken,
            decision: 'deny',
          }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as { redirectTo: string };
      const redirectUrl = new URL(body.redirectTo);
      expect(redirectUrl.origin + redirectUrl.pathname).toBe(REDIRECT_URI);
      expect(redirectUrl.searchParams.get('error')).toBe('access_denied');
      expect(redirectUrl.searchParams.get('state')).toBe('state-deny');
    });
  });

  describe('POST /oauth/token', () => {
    it('exchanges authorization_code via form-urlencoded with PKCE S256 and sets Cache-Control: no-store', async () => {
      const challenge = await sha256Base64Url(CODE_VERIFIER);
      const rawCode = generateOAuthCode();
      const codeHash = await hashAgentToken(rawCode);
      let codeConsumed = false;
      const insertedTokens: Array<Record<string, unknown>> = [];

      mockFrom.mockImplementation((table: string) => {
        if (table === 'mcp_oauth_clients') return createBuilder({ data: baseClient, error: null });
        if (table === 'mcp_oauth_codes') {
          const b = createBuilder({ data: null, error: null });
          b.update = mock(() => {
            if (codeConsumed) {
              return createBuilder({ data: null, error: null });
            }
            codeConsumed = true;
            return createBuilder({
              data: {
                id: 'code-uuid-1',
                code_hash: codeHash,
                client_id: CLIENT_ID,
                user_id: USER_ID,
                workspace_id: WORKSPACE_OWNER_ID,
                scopes: ['read', 'draft'],
                redirect_uri: REDIRECT_URI,
                code_challenge: challenge,
                resource: 'https://api.jadwaloka.id/v1/mcp',
                expires_at: new Date(Date.now() + 600_000).toISOString(),
                used_at: new Date().toISOString(),
              },
              error: null,
            });
          });
          return b;
        }
        if (table === 'workspace_members') return createBuilder({ data: { role: 'owner' }, error: null });
        if (table === 'mcp_oauth_grants') {
          return createBuilder({
            data: {
              id: GRANT_ID,
              client_id: CLIENT_ID,
              user_id: USER_ID,
              workspace_id: WORKSPACE_OWNER_ID,
              scopes: ['read', 'draft'],
            },
            error: null,
          });
        }
        if (table === 'mcp_oauth_tokens') {
          const b = createBuilder({ data: { id: 'tok-1' }, error: null });
          b.insert = mock((row: Record<string, unknown>) => {
            insertedTokens.push(row);
            return b;
          });
          return b;
        }
        return createBuilder({ data: null, error: null });
      });

      const form = new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: CLIENT_ID,
        code: rawCode,
        redirect_uri: REDIRECT_URI,
        code_verifier: CODE_VERIFIER,
        resource: 'https://api.jadwaloka.id/v1/mcp',
      });

      const res = await app.request(
        'http://localhost/oauth/token',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'CF-Connecting-IP': '198.51.100.200',
          },
          body: form.toString(),
        },
        TEST_ENV
      );

      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      expect(res.headers.get('Pragma')).toBe('no-cache');

      const body = (await res.json()) as Record<string, unknown>;
      expect(body.access_token).toMatch(/^pst_oa_/);
      expect(body.refresh_token).toMatch(/^pst_or_/);
      expect(body.token_type).toBe('Bearer');
      expect(body.expires_in).toBe(3600);
      expect(body.scope).toBe('read draft');

      expect(insertedTokens).toHaveLength(1);
      expect(insertedTokens[0]!.access_token_hash).toBe(await hashAgentToken(body.access_token as string));
      expect(insertedTokens[0]!.refresh_token_hash).toBe(await hashAgentToken(body.refresh_token as string));

      // Replay of same code -> 400 invalid_grant
      const replayRes = await app.request(
        'http://localhost/oauth/token',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'CF-Connecting-IP': '198.51.100.201',
          },
          body: form.toString(),
        },
        TEST_ENV
      );
      expect(replayRes.status).toBe(400);
      const replayBody = (await replayRes.json()) as Record<string, unknown>;
      expect(replayBody.error).toBe('invalid_grant');
    });

    it('rejects PKCE mismatch with 400 invalid_grant', async () => {
      const challenge = await sha256Base64Url(CODE_VERIFIER);
      const rawCode = generateOAuthCode();

      mockFrom.mockImplementation((table: string) => {
        if (table === 'mcp_oauth_clients') return createBuilder({ data: baseClient, error: null });
        if (table === 'mcp_oauth_codes') {
          return createBuilder({
            data: {
              id: 'code-uuid-2',
              code_hash: 'h',
              client_id: CLIENT_ID,
              user_id: USER_ID,
              workspace_id: WORKSPACE_OWNER_ID,
              scopes: ['read'],
              redirect_uri: REDIRECT_URI,
              code_challenge: challenge,
              resource: null,
              expires_at: new Date(Date.now() + 600_000).toISOString(),
              used_at: new Date().toISOString(),
            },
            error: null,
          });
        }
        return createBuilder({ data: null, error: null });
      });

      const form = new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: CLIENT_ID,
        code: rawCode,
        redirect_uri: REDIRECT_URI,
        code_verifier: 'wrong-verifier-000000000000000000000000000000000000',
      });

      const res = await app.request(
        'http://localhost/oauth/token',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'CF-Connecting-IP': '198.51.100.202',
          },
          body: form.toString(),
        },
        TEST_ENV
      );

      expect(res.status).toBe(400);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.error).toBe('invalid_grant');
    });

    it('rotates refresh_token and revokes entire grant family on reuse detection', async () => {
      const initialRefresh = generateOAuthRefreshToken();
      const initialRefreshHash = await hashAgentToken(initialRefresh);
      let rotated = false;
      const grantUpdates: Array<Record<string, unknown>> = [];
      const tokenUpdates: Array<Record<string, unknown>> = [];
      const tokenInserts: Array<Record<string, unknown>> = [];

      mockFrom.mockImplementation((table: string) => {
        if (table === 'mcp_oauth_clients') return createBuilder({ data: baseClient, error: null });
        if (table === 'workspace_members') return createBuilder({ data: { role: 'owner' }, error: null });
        if (table === 'mcp_oauth_grants') {
          const b = createBuilder({ data: { id: GRANT_ID }, error: null });
          b.update = mock((patch: Record<string, unknown>) => {
            grantUpdates.push(patch);
            return b;
          });
          return b;
        }
        if (table === 'mcp_oauth_tokens') {
          const b = createBuilder({
            data: {
              id: 'tok-row-1',
              grant_id: GRANT_ID,
              refresh_token_hash: initialRefreshHash,
              refresh_expires_at: new Date(Date.now() + 86_400_000).toISOString(),
              rotated_at: rotated ? new Date().toISOString() : null,
              revoked_at: null,
              mcp_oauth_grants: {
                id: GRANT_ID,
                client_id: CLIENT_ID,
                user_id: USER_ID,
                workspace_id: WORKSPACE_OWNER_ID,
                scopes: ['read', 'draft'],
                revoked_at: null,
              },
            },
            error: null,
          });
          b.update = mock((patch: Record<string, unknown>) => {
            tokenUpdates.push(patch);
            if ('rotated_at' in patch) rotated = true;
            return createBuilder({ data: { id: 'tok-row-1' }, error: null });
          });
          b.insert = mock((row: Record<string, unknown>) => {
            tokenInserts.push(row);
            return createBuilder({ data: { id: 'tok-row-2' }, error: null });
          });
          return b;
        }
        return createBuilder({ data: null, error: null });
      });

      // First refresh succeeds and rotates
      const form = new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: CLIENT_ID,
        refresh_token: initialRefresh,
      });

      const okRes = await app.request(
        'http://localhost/oauth/token',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'CF-Connecting-IP': '198.51.100.203',
          },
          body: form.toString(),
        },
        TEST_ENV
      );
      expect(okRes.status).toBe(200);
      const okBody = (await okRes.json()) as Record<string, unknown>;
      expect(okBody.access_token).toMatch(/^pst_oa_/);
      expect(okBody.refresh_token).toMatch(/^pst_or_/);
      expect(okBody.refresh_token).not.toBe(initialRefresh);
      expect(tokenInserts).toHaveLength(1);

      // Re-using already-rotated refresh_token triggers reuse detection & revokes grant family
      const reuseRes = await app.request(
        'http://localhost/oauth/token',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'CF-Connecting-IP': '198.51.100.204',
          },
          body: form.toString(),
        },
        TEST_ENV
      );
      expect(reuseRes.status).toBe(400);
      const reuseBody = (await reuseRes.json()) as Record<string, unknown>;
      expect(reuseBody.error).toBe('invalid_grant');
      expect(grantUpdates.some((u) => typeof u.revoked_at === 'string')).toBe(true);
      expect(tokenUpdates.some((u) => typeof u.revoked_at === 'string')).toBe(true);
    });

    it('enforces client_secret_post authentication and IP rate limit on POST /oauth/token', async () => {
      const challenge = await sha256Base64Url(CODE_VERIFIER);
      const rawCode = generateOAuthCode();
      const secret = 'mcps_testsecret12345678901234567890123456';
      const secretHash = await hashAgentToken(secret);

      mockFrom.mockImplementation((table: string) => {
        if (table === 'mcp_oauth_clients') {
          return createBuilder({
            data: {
              ...baseClient,
              token_endpoint_auth_method: 'client_secret_post',
              client_secret_hash: secretHash,
            },
            error: null,
          });
        }
        if (table === 'mcp_oauth_codes') {
          return createBuilder({
            data: {
              id: 'code-uuid-secret',
              code_hash: 'h',
              client_id: CLIENT_ID,
              user_id: USER_ID,
              workspace_id: WORKSPACE_OWNER_ID,
              scopes: ['read'],
              redirect_uri: REDIRECT_URI,
              code_challenge: challenge,
              resource: null,
              expires_at: new Date(Date.now() + 600_000).toISOString(),
              used_at: new Date().toISOString(),
            },
            error: null,
          });
        }
        if (table === 'workspace_members') return createBuilder({ data: { role: 'owner' }, error: null });
        if (table === 'mcp_oauth_grants') {
          return createBuilder({
            data: { id: GRANT_ID, client_id: CLIENT_ID, user_id: USER_ID, workspace_id: WORKSPACE_OWNER_ID, scopes: ['read'] },
            error: null,
          });
        }
        if (table === 'mcp_oauth_tokens') return createBuilder({ data: { id: 'tok-sec' }, error: null });
        return createBuilder({ data: null, error: null });
      });

      const badSecretRes = await app.request(
        'http://localhost/oauth/token',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'CF-Connecting-IP': '198.51.100.210',
          },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            client_id: CLIENT_ID,
            client_secret: 'wrong-secret',
            code: rawCode,
            redirect_uri: REDIRECT_URI,
            code_verifier: CODE_VERIFIER,
          }).toString(),
        },
        TEST_ENV
      );
      expect(badSecretRes.status).toBe(401);
      const badBody = (await badSecretRes.json()) as Record<string, unknown>;
      expect(badBody.error).toBe('invalid_client');

      const okRes = await app.request(
        'http://localhost/oauth/token',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'CF-Connecting-IP': '198.51.100.211',
          },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            client_id: CLIENT_ID,
            client_secret: secret,
            code: rawCode,
            redirect_uri: REDIRECT_URI,
            code_verifier: CODE_VERIFIER,
          }).toString(),
        },
        TEST_ENV
      );
      expect(okRes.status).toBe(200);

      // Rate limit check (60/min per CF-Connecting-IP)
      const rlIp = '198.51.100.212';
      for (let i = 0; i < 60; i++) {
        const r = await app.request(
          'http://localhost/oauth/token',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
              'CF-Connecting-IP': rlIp,
            },
            body: new URLSearchParams({
              grant_type: 'authorization_code',
              client_id: CLIENT_ID,
              client_secret: secret,
              code: rawCode,
              redirect_uri: REDIRECT_URI,
              code_verifier: CODE_VERIFIER,
            }).toString(),
          },
          TEST_ENV
        );
        expect(r.status).toBe(200);
      }
      const limitedRes = await app.request(
        'http://localhost/oauth/token',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'CF-Connecting-IP': rlIp,
          },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            client_id: CLIENT_ID,
            client_secret: secret,
            code: rawCode,
            redirect_uri: REDIRECT_URI,
            code_verifier: CODE_VERIFIER,
          }).toString(),
        },
        TEST_ENV
      );
      expect(limitedRes.status).toBe(429);
    });

    it('validates resource indicator against expectedResource when consumedCode.resource is null', async () => {
      const challenge = await sha256Base64Url(CODE_VERIFIER);
      const rawCode = generateOAuthCode();

      mockFrom.mockImplementation((table: string) => {
        if (table === 'mcp_oauth_clients') return createBuilder({ data: baseClient, error: null });
        if (table === 'mcp_oauth_codes') {
          return createBuilder({
            data: {
              id: 'code-uuid-res',
              code_hash: 'h',
              client_id: CLIENT_ID,
              user_id: USER_ID,
              workspace_id: WORKSPACE_OWNER_ID,
              scopes: ['read'],
              redirect_uri: REDIRECT_URI,
              code_challenge: challenge,
              resource: null,
              expires_at: new Date(Date.now() + 600_000).toISOString(),
              used_at: new Date().toISOString(),
            },
            error: null,
          });
        }
        return createBuilder({ data: null, error: null });
      });

      const res = await app.request(
        'http://localhost/oauth/token',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'CF-Connecting-IP': '198.51.100.220',
          },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            client_id: CLIENT_ID,
            code: rawCode,
            redirect_uri: REDIRECT_URI,
            code_verifier: CODE_VERIFIER,
            resource: 'https://evil.example/v1/mcp',
          }).toString(),
        },
        TEST_ENV
      );

      expect(res.status).toBe(400);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.error).toBe('invalid_target');
    });

    it('rejects grant_type=refresh_token with 400 invalid_grant when user is demoted to member or inactive', async () => {
      const refreshToken = generateOAuthRefreshToken();
      const refreshHash = await hashAgentToken(refreshToken);

      for (const memberData of [{ role: 'member' }, null]) {
        mockFrom.mockImplementation((table: string) => {
          if (table === 'mcp_oauth_clients') return createBuilder({ data: baseClient, error: null });
          if (table === 'workspace_members') return createBuilder({ data: memberData, error: null });
          if (table === 'mcp_oauth_tokens') {
            return createBuilder({
              data: {
                id: 'tok-row-demoted',
                grant_id: GRANT_ID,
                refresh_token_hash: refreshHash,
                refresh_expires_at: new Date(Date.now() + 86_400_000).toISOString(),
                rotated_at: null,
                revoked_at: null,
                mcp_oauth_grants: {
                  id: GRANT_ID,
                  client_id: CLIENT_ID,
                  user_id: USER_ID,
                  workspace_id: WORKSPACE_OWNER_ID,
                  scopes: ['read'],
                  revoked_at: null,
                },
              },
              error: null,
            });
          }
          return createBuilder({ data: null, error: null });
        });

        const res = await app.request(
          'http://localhost/oauth/token',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
              'CF-Connecting-IP': '198.51.100.221',
            },
            body: new URLSearchParams({
              grant_type: 'refresh_token',
              client_id: CLIENT_ID,
              refresh_token: refreshToken,
            }).toString(),
          },
          TEST_ENV
        );

        expect(res.status).toBe(400);
        const body = (await res.json()) as Record<string, unknown>;
        expect(body.error).toBe('invalid_grant');
      }
    });

    it('includes MCP-Protocol-Version in OAuth CORS Allow-Headers', async () => {
      const res = await app.request(
        'http://localhost/oauth/token',
        {
          method: 'OPTIONS',
          headers: {
            Origin: 'https://app.jadwaloka.id',
            'Access-Control-Request-Method': 'POST',
            'Access-Control-Request-Headers': 'Content-Type, MCP-Protocol-Version',
          },
        },
        TEST_ENV
      );
      expect([200, 204]).toContain(res.status);
      expect(res.headers.get('Access-Control-Allow-Headers')).toContain('MCP-Protocol-Version');
    });
  });

  describe('POST /oauth/revoke', () => {
    it('revokes grant and tokens on valid token and returns 200 even for unknown tokens', async () => {
      const rawAccess = generateOAuthAccessToken();
      const grantUpdates: Array<Record<string, unknown>> = [];
      const tokenUpdates: Array<Record<string, unknown>> = [];

      mockFrom.mockImplementation((table: string) => {
        if (table === 'mcp_oauth_clients') return createBuilder({ data: baseClient, error: null });
        if (table === 'mcp_oauth_grants') {
          const b = createBuilder({ data: { id: GRANT_ID }, error: null });
          b.update = mock((patch: Record<string, unknown>) => {
            grantUpdates.push(patch);
            return b;
          });
          return b;
        }
        if (table === 'mcp_oauth_tokens') {
          const b = createBuilder({
            data: {
              id: 'tok-row-1',
              grant_id: GRANT_ID,
              mcp_oauth_grants: { id: GRANT_ID, client_id: CLIENT_ID },
            },
            error: null,
          });
          b.update = mock((patch: Record<string, unknown>) => {
            tokenUpdates.push(patch);
            return b;
          });
          return b;
        }
        return createBuilder({ data: null, error: null });
      });

      const res = await app.request(
        'http://localhost/oauth/revoke',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: rawAccess }).toString(),
        },
        TEST_ENV
      );
      expect(res.status).toBe(200);
      expect(grantUpdates.some((u) => typeof u.revoked_at === 'string')).toBe(true);
      expect(tokenUpdates.some((u) => typeof u.revoked_at === 'string')).toBe(true);

      // Unknown token -> still 200 per RFC 7009
      mockFrom.mockImplementation(() => createBuilder({ data: null, error: null }));
      const unknownRes = await app.request(
        'http://localhost/oauth/revoke',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: 'pst_oa_unknown00000000000000000000000000000000' }).toString(),
        },
        TEST_ENV
      );
      expect(unknownRes.status).toBe(200);
    });
  });

  describe('Workspace OAuth Grant Management', () => {
    const WORKSPACE_ID = '22222222-2222-4222-8222-222222222222';

    it('GET /v1/workspaces/:id/oauth-grants enforces owner/admin and returns grants with client_name', async () => {
      // Member -> 403
      mockFrom.mockImplementation((table: string) => {
        if (table === 'profiles') return createBuilder({ data: { role: 'user' }, error: null });
        if (table === 'workspace_members') return createBuilder({ data: { role: 'member' }, error: null });
        return createBuilder({ data: null, error: null });
      });

      const forbiddenRes = await app.request(
        `http://localhost/v1/workspaces/${WORKSPACE_ID}/oauth-grants`,
        {
          method: 'GET',
          headers: { Authorization: 'Bearer user-jwt' },
        },
        TEST_ENV
      );
      expect(forbiddenRes.status).toBe(403);

      // Admin -> 200
      const grantRows = [
        {
          id: GRANT_ID,
          client_id: CLIENT_ID,
          user_id: USER_ID,
          scopes: ['read', 'draft'],
          last_used_at: '2026-12-06T12:00:00Z',
          revoked_at: null,
          created_at: '2026-12-06T10:00:00Z',
          mcp_oauth_clients: { client_name: 'Claude Desktop' },
        },
      ];
      mockFrom.mockImplementation((table: string) => {
        if (table === 'profiles') return createBuilder({ data: { role: 'user' }, error: null });
        if (table === 'workspace_members') return createBuilder({ data: { role: 'admin' }, error: null });
        if (table === 'mcp_oauth_grants') return createBuilder({ data: grantRows, error: null });
        return createBuilder({ data: null, error: null });
      });

      const okRes = await app.request(
        `http://localhost/v1/workspaces/${WORKSPACE_ID}/oauth-grants`,
        {
          method: 'GET',
          headers: { Authorization: 'Bearer user-jwt' },
        },
        TEST_ENV
      );
      expect(okRes.status).toBe(200);
      const body = (await okRes.json()) as { grants: Array<Record<string, unknown>> };
      expect(body.grants).toEqual([
        {
          id: GRANT_ID,
          client_id: CLIENT_ID,
          client_name: 'Claude Desktop',
          scopes: ['read', 'draft'],
          created_by: USER_ID,
          last_used_at: '2026-12-06T12:00:00Z',
          revoked_at: null,
          created_at: '2026-12-06T10:00:00Z',
        },
      ]);
    });

    it('POST /v1/workspaces/:id/oauth-grants/:grantId/revoke enforces owner/admin, revokes grant & tokens, and audits oauth.revoke', async () => {
      // Member -> 403
      mockFrom.mockImplementation((table: string) => {
        if (table === 'profiles') return createBuilder({ data: { role: 'user' }, error: null });
        if (table === 'workspace_members') return createBuilder({ data: { role: 'member' }, error: null });
        return createBuilder({ data: null, error: null });
      });

      const forbiddenRes = await app.request(
        `http://localhost/v1/workspaces/${WORKSPACE_ID}/oauth-grants/${GRANT_ID}/revoke`,
        {
          method: 'POST',
          headers: { Authorization: 'Bearer user-jwt' },
        },
        TEST_ENV
      );
      expect(forbiddenRes.status).toBe(403);

      // Owner -> 200 and revokes grant + tokens + logs audit
      const grantUpdates: Array<Record<string, unknown>> = [];
      const tokenUpdates: Array<Record<string, unknown>> = [];
      const auditInserts: Array<Record<string, unknown>> = [];

      mockFrom.mockImplementation((table: string) => {
        if (table === 'profiles') return createBuilder({ data: { role: 'user' }, error: null });
        if (table === 'workspace_members') return createBuilder({ data: { role: 'owner' }, error: null });
        if (table === 'mcp_oauth_grants') {
          const b = createBuilder({ data: { id: GRANT_ID, client_id: CLIENT_ID }, error: null });
          b.update = mock((patch: Record<string, unknown>) => {
            grantUpdates.push(patch);
            return b;
          });
          return b;
        }
        if (table === 'mcp_oauth_tokens') {
          const b = createBuilder({ data: null, error: null });
          b.update = mock((patch: Record<string, unknown>) => {
            tokenUpdates.push(patch);
            return b;
          });
          return b;
        }
        if (table === 'workspace_audit_logs') {
          const b = createBuilder({ data: null, error: null });
          b.insert = mock((row: Record<string, unknown>) => {
            auditInserts.push(row);
            return b;
          });
          return b;
        }
        return createBuilder({ data: null, error: null });
      });

      const okRes = await app.request(
        `http://localhost/v1/workspaces/${WORKSPACE_ID}/oauth-grants/${GRANT_ID}/revoke`,
        {
          method: 'POST',
          headers: { Authorization: 'Bearer user-jwt' },
        },
        TEST_ENV
      );
      expect(okRes.status).toBe(200);
      expect(await okRes.json()).toEqual({ ok: true });
      expect(grantUpdates.some((u) => typeof u.revoked_at === 'string')).toBe(true);
      expect(tokenUpdates.some((u) => typeof u.revoked_at === 'string')).toBe(true);
      expect(auditInserts.length).toBe(1);
      expect(auditInserts[0]?.workspace_id).toBe(WORKSPACE_ID);
      expect(auditInserts[0]?.action).toBe('oauth.revoke');
      expect(auditInserts[0]?.target_type).toBe('mcp_oauth_grant');
      expect(auditInserts[0]?.target_id).toBe(GRANT_ID);
      expect(auditInserts[0]?.status).toBe('success');
    });
  });
});
