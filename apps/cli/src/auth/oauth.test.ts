import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import {
  generatePkcePair,
  getBrowserSpawnArgs,
  loginWithBrowserOAuth,
  openBrowserUrl,
  revokeOAuthToken,
} from './oauth';
import { CliError, type FetchFn } from '../client';
import { EXIT_CODES } from '../types';

async function sha256Base64Url(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  let bin = '';
  for (const byte of new Uint8Array(digest)) {
    bin += String.fromCharCode(byte);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

describe('generatePkcePair', () => {
  it('produces base64url S256 challenge matching SHA-256 of verifier', async () => {
    const pair1 = await generatePkcePair();
    const pair2 = await generatePkcePair();

    expect(pair1.verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    expect(pair1.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(pair1.challenge).toBe(await sha256Base64Url(pair1.verifier));
    expect(pair1.verifier).not.toBe(pair2.verifier);
  });
});

describe('loginWithBrowserOAuth', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
  });

  it('registers client, handles loopback callback, exchanges token, and shuts down server', async () => {
    let registeredRedirectUri = '';
    let authorizeUrlSeen = '';
    let tokenBodySeen = '';
    let callbackStatus = 0;

    const mockFetch: FetchFn = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

      if (url === 'https://api.postinger.test/oauth/register') {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          client_name?: string;
          redirect_uris?: string[];
          token_endpoint_auth_method?: string;
          grant_types?: string[];
          response_types?: string[];
          scope?: string;
        };
        expect(init?.method).toBe('POST');
        expect(body.token_endpoint_auth_method).toBe('none');
        expect(body.grant_types).toEqual(['authorization_code', 'refresh_token']);
        expect(body.response_types).toEqual(['code']);
        expect(body.redirect_uris).toHaveLength(1);
        registeredRedirectUri = body.redirect_uris?.[0] ?? '';
        expect(registeredRedirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);

        return new Response(
          JSON.stringify({
            client_id: 'mcpc_cli_test_123',
            client_name: body.client_name,
            redirect_uris: body.redirect_uris,
            token_endpoint_auth_method: 'none',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url === 'https://api.postinger.test/oauth/token') {
        expect(init?.method).toBe('POST');
        tokenBodySeen = String(init?.body ?? '');
        const form = new URLSearchParams(tokenBodySeen);
        expect(form.get('grant_type')).toBe('authorization_code');
        expect(form.get('code')).toBe('pst_oc_authcode_xyz');
        expect(form.get('redirect_uri')).toBe(registeredRedirectUri);
        expect(form.get('client_id')).toBe('mcpc_cli_test_123');

        const verifier = form.get('code_verifier') ?? '';
        const authUrl = new URL(authorizeUrlSeen);
        expect(await sha256Base64Url(verifier)).toBe(authUrl.searchParams.get('code_challenge') ?? '');

        return new Response(
          JSON.stringify({
            access_token: 'pst_oa_access_token_12345',
            token_type: 'Bearer',
            expires_in: 3600,
            refresh_token: 'pst_or_refresh_token_12345',
            scope: 'read draft schedule publish',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      throw new Error(`Unexpected fetch to ${url}`);
    };

    const result = await loginWithBrowserOAuth({
      apiUrl: 'https://api.postinger.test/',
      fetchFn: mockFetch,
      timeoutMs: 5000,
      openBrowser: async (url) => {
        authorizeUrlSeen = url;
        const parsed = new URL(url);
        expect(parsed.origin).toBe('https://api.postinger.test');
        expect(parsed.pathname).toBe('/oauth/authorize');
        expect(parsed.searchParams.get('response_type')).toBe('code');
        expect(parsed.searchParams.get('client_id')).toBe('mcpc_cli_test_123');
        expect(parsed.searchParams.get('code_challenge_method')).toBe('S256');
        const state = parsed.searchParams.get('state');
        const redirectUri = parsed.searchParams.get('redirect_uri');
        expect(state).toBeTruthy();
        expect(redirectUri).toBe(registeredRedirectUri);

        const callbackRes = await fetch(
          `${redirectUri}?code=pst_oc_authcode_xyz&state=${encodeURIComponent(state!)}`
        );
        callbackStatus = callbackRes.status;
      },
    });

    expect(callbackStatus).toBe(200);
    expect(result.accessToken).toBe('pst_oa_access_token_12345');
    expect(result.refreshToken).toBe('pst_or_refresh_token_12345');
    expect(result.clientId).toBe('mcpc_cli_test_123');
    expect(result.scopes).toEqual(['read', 'draft', 'schedule', 'publish']);
    expect(result.expiresAt).toBeTruthy();
    expect(tokenBodySeen).toContain('grant_type=authorization_code');

    // Verify local callback server was shut down
    let serverStillListening = true;
    try {
      await fetch(registeredRedirectUri);
    } catch {
      serverStillListening = false;
    }
    expect(serverStillListening).toBe(false);
  });

  it('rejects and shuts down server when callback state mismatches', async () => {
    let registeredRedirectUri = '';
    let tokenEndpointCalled = false;

    const mockFetch: FetchFn = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/oauth/register')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { redirect_uris?: string[] };
        registeredRedirectUri = body.redirect_uris?.[0] ?? '';
        return new Response(JSON.stringify({ client_id: 'mcpc_state_mismatch' }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/oauth/token')) {
        tokenEndpointCalled = true;
      }
      throw new Error(`Unexpected fetch to ${url}`);
    };

    let caught: unknown;
    try {
      await loginWithBrowserOAuth({
        apiUrl: 'https://api.postinger.test',
        fetchFn: mockFetch,
        timeoutMs: 5000,
        openBrowser: async (url) => {
          const redirectUri = new URL(url).searchParams.get('redirect_uri')!;
          const res = await fetch(`${redirectUri}?code=pst_oc_abc&state=wrong_state`);
          expect(res.status).toBe(400);
        },
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(CliError);
    expect((caught as CliError).exitCode).toBe(EXIT_CODES.AUTH);
    expect((caught as CliError).message.toLowerCase()).toContain('state');
    expect(tokenEndpointCalled).toBe(false);

    let serverStillListening = true;
    try {
      await fetch(registeredRedirectUri);
    } catch {
      serverStillListening = false;
    }
    expect(serverStillListening).toBe(false);
  });

  it('rejects and shuts down server when callback returns error=access_denied', async () => {
    let registeredRedirectUri = '';
    let tokenEndpointCalled = false;

    const mockFetch: FetchFn = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/oauth/register')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { redirect_uris?: string[] };
        registeredRedirectUri = body.redirect_uris?.[0] ?? '';
        return new Response(JSON.stringify({ client_id: 'mcpc_denied' }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/oauth/token')) {
        tokenEndpointCalled = true;
      }
      throw new Error(`Unexpected fetch to ${url}`);
    };

    let caught: unknown;
    try {
      await loginWithBrowserOAuth({
        apiUrl: 'https://api.postinger.test',
        fetchFn: mockFetch,
        timeoutMs: 5000,
        openBrowser: async (url) => {
          const parsed = new URL(url);
          const redirectUri = parsed.searchParams.get('redirect_uri')!;
          const state = parsed.searchParams.get('state')!;
          const res = await fetch(
            `${redirectUri}?error=access_denied&error_description=User+denied+access&state=${encodeURIComponent(state)}`
          );
          expect(res.status).toBe(400);
        },
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(CliError);
    expect((caught as CliError).exitCode).toBe(EXIT_CODES.AUTH);
    expect((caught as CliError).message).toContain('User denied access');
    expect(tokenEndpointCalled).toBe(false);

    let serverStillListening = true;
    try {
      await fetch(registeredRedirectUri);
    } catch {
      serverStillListening = false;
    }
    expect(serverStillListening).toBe(false);
  });

  it('times out and shuts down server when callback never arrives', async () => {
    let registeredRedirectUri = '';

    const mockFetch: FetchFn = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/oauth/register')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { redirect_uris?: string[] };
        registeredRedirectUri = body.redirect_uris?.[0] ?? '';
        return new Response(JSON.stringify({ client_id: 'mcpc_timeout' }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch to ${url}`);
    };

    let caught: unknown;
    try {
      await loginWithBrowserOAuth({
        apiUrl: 'https://api.postinger.test',
        fetchFn: mockFetch,
        timeoutMs: 40,
        openBrowser: async () => {},
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(CliError);
    expect((caught as CliError).exitCode).toBe(EXIT_CODES.AUTH);

    let serverStillListening = true;
    try {
      await fetch(registeredRedirectUri);
    } catch {
      serverStillListening = false;
    }
    expect(serverStillListening).toBe(false);
  });
});

describe('revokeOAuthToken', () => {
  it('posts form-urlencoded token to /oauth/revoke', async () => {
    let calledUrl = '';
    let calledBody = '';

    const mockFetch: FetchFn = async (input, init) => {
      calledUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calledBody = String(init?.body ?? '');
      expect(init?.method).toBe('POST');
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    await revokeOAuthToken('https://api.postinger.test/', 'pst_oa_token_abc', {
      clientId: 'mcpc_123',
      fetchFn: mockFetch,
    });

    expect(calledUrl).toBe('https://api.postinger.test/oauth/revoke');
    const params = new URLSearchParams(calledBody);
    expect(params.get('token')).toBe('pst_oa_token_abc');
    expect(params.get('client_id')).toBe('mcpc_123');
  });
});

describe('browser opener', () => {
  it('selects platform-specific browser command', () => {
    const url = "https://api.postinger.test/oauth/authorize?state=1&client_id=abc'def";
    expect(getBrowserSpawnArgs(url, 'darwin')).toEqual(['open', url]);
    expect(getBrowserSpawnArgs(url, 'linux')).toEqual(['xdg-open', url]);
    expect(getBrowserSpawnArgs(url, 'win32')).toEqual([
      'powershell',
      '-NoProfile',
      '-Command',
      "Start-Process 'https://api.postinger.test/oauth/authorize?state=1&client_id=abc''def'",
    ]);
  });

  it('prints authorize URL to stderr when spawning browser fails', async () => {
    const url = 'https://api.postinger.test/oauth/authorize?state=fallback';
    const errors: string[] = [];
    const errSpy = spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(' '));
    });

    try {
      await openBrowserUrl(url, {
        platform: 'linux',
        spawnFn: () => {
          throw new Error('xdg-open not found');
        },
      });
      expect(errors.join('\n')).toContain(url);
    } finally {
      errSpy.mockRestore();
    }
  });
});
