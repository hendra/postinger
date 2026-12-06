import { describe, expect, it } from 'bun:test';
import { app } from '../index';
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
import { TEST_ENV } from '../test/helpers';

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
