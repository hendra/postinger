import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@postinger/db';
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
      'https://api.postinger.id/.well-known/oauth-protected-resource',
      { method: 'GET' },
      { ...TEST_ENV, API_PUBLIC_URL: 'https://api.postinger.id/' }
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({
      resource: 'https://api.postinger.id/v1/mcp',
      authorization_servers: ['https://api.postinger.id'],
      scopes_supported: ['read', 'draft', 'schedule'],
      bearer_methods_supported: ['header'],
    });
  });

  it('GET /.well-known/oauth-protected-resource/v1/mcp returns the same protected resource metadata', async () => {
    const res = await app.request(
      'https://api.postinger.id/.well-known/oauth-protected-resource/v1/mcp',
      { method: 'GET' },
      { ...TEST_ENV, API_PUBLIC_URL: 'https://api.postinger.id' }
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({
      resource: 'https://api.postinger.id/v1/mcp',
      authorization_servers: ['https://api.postinger.id'],
      scopes_supported: ['read', 'draft', 'schedule'],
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
    expect(body.scopes_supported).toEqual(['read', 'draft', 'schedule']);
    expect(body.response_types_supported).toEqual(['code']);
    expect(body.grant_types_supported).toEqual(['authorization_code', 'refresh_token']);
    expect(body.token_endpoint_auth_methods_supported).toEqual(['none']);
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
        headers: { Origin: 'https://app.postinger.id' },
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
      resource: 'https://api.postinger.id/v1/mcp',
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
    expect(resolveApiPublicUrl({ ...TEST_ENV, API_PUBLIC_URL: 'https://api.postinger.id///' }, 'http://localhost/foo')).toBe('https://api.postinger.id');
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
