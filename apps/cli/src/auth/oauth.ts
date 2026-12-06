import { CliError, type FetchFn } from '../client';
import { EXIT_CODES } from '../types';

const DEFAULT_OAUTH_SCOPES = 'read draft schedule publish';
const DEFAULT_CLIENT_NAME = 'Postinger CLI';
const DEFAULT_TIMEOUT_MS = 120_000;

export interface OAuthTokenResult {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: string;
  expiresIn?: number;
  tokenType?: string;
  clientId: string;
  scopes: string[];
}

export interface LoginWithBrowserOAuthOptions {
  apiUrl: string;
  openBrowser?: (url: string) => Promise<void>;
  timeoutMs?: number;
  scopes?: string;
  clientName?: string;
  fetchFn?: FetchFn;
}

export interface RevokeOAuthTokenOptions {
  clientId?: string;
  fetchFn?: FetchFn;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const byte of bytes) {
    bin += String.fromCharCode(byte);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomBase64Url(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

function normalizeApiUrl(apiUrl: string): string {
  return apiUrl.trim().replace(/\/+$/, '');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function htmlResponse(status: number, title: string, message: string): Response {
  const body = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>
<body style="font-family: system-ui, sans-serif; max-width: 480px; margin: 4rem auto; padding: 0 1rem;">
  <h1>${escapeHtml(title)}</h1>
  <p>${escapeHtml(message)}</p>
</body>
</html>`;

  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

async function parseOAuthError(res: Response, fallbackCode: string): Promise<CliError> {
  const rawText = await res.text().catch(() => '');
  let parsed: unknown = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }
  }

  const record = isRecord(parsed) ? parsed : null;
  const code =
    (record && typeof record.error === 'string' && record.error) || fallbackCode;
  const message =
    (record && typeof record.error_description === 'string' && record.error_description) ||
    (record && typeof record.message === 'string' && record.message) ||
    rawText.trim() ||
    `OAuth request failed with HTTP ${res.status}`;

  return new CliError(message, {
    status: res.status,
    code,
    exitCode: EXIT_CODES.AUTH,
  });
}

export function getBrowserSpawnArgs(
  url: string,
  platform: NodeJS.Platform = process.platform
): string[] {
  if (platform === 'darwin') {
    return ['open', url];
  }
  if (platform === 'win32') {
    return ['powershell', '-NoProfile', '-Command', `Start-Process '${url.replace(/'/g, "''")}'`];
  }
  return ['xdg-open', url];
}

function printAuthorizeUrlFallback(url: string): void {
  console.error(`Open this URL in your browser to authenticate:\n  ${url}`);
}

export async function openBrowserUrl(
  url: string,
  opts?: {
    platform?: NodeJS.Platform;
    spawnFn?: (cmd: string[]) => { exited: Promise<number> };
  }
): Promise<void> {
  const cmd = getBrowserSpawnArgs(url, opts?.platform);
  const spawnFn =
    opts?.spawnFn ??
    ((spawnCmd: string[]) =>
      Bun.spawn(spawnCmd, {
        stdin: 'ignore',
        stdout: 'ignore',
        stderr: 'ignore',
      }));

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const proc = spawnFn(cmd);
    const exitCode = await Promise.race([
      proc.exited,
      new Promise<number>((resolve) => {
        timer = setTimeout(() => resolve(0), 1500);
      }),
    ]);
    if (exitCode !== 0) {
      printAuthorizeUrlFallback(url);
    }
  } catch {
    printAuthorizeUrlFallback(url);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

async function registerOAuthClient(
  apiUrl: string,
  redirectUri: string,
  clientName: string,
  scopes: string,
  fetchFn: FetchFn
): Promise<string> {
  let res: Response;
  try {
    res = await fetchFn(`${apiUrl}/oauth/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        client_name: clientName,
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        scope: scopes,
      }),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error during OAuth registration';
    throw new CliError(msg, {
      code: 'OAUTH_REGISTRATION_FAILED',
      exitCode: EXIT_CODES.AUTH,
    });
  }

  if (!res.ok) {
    throw await parseOAuthError(res, 'OAUTH_REGISTRATION_FAILED');
  }

  const body = (await res.json().catch(() => null)) as unknown;
  if (!isRecord(body) || typeof body.client_id !== 'string' || !body.client_id) {
    throw new CliError('Invalid response from /oauth/register', {
      status: res.status,
      code: 'OAUTH_REGISTRATION_FAILED',
      exitCode: EXIT_CODES.AUTH,
    });
  }

  return body.client_id;
}

async function exchangeAuthorizationCode(
  apiUrl: string,
  params: {
    code: string;
    redirectUri: string;
    clientId: string;
    codeVerifier: string;
  },
  fetchFn: FetchFn
): Promise<OAuthTokenResult> {
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code: params.code,
    redirect_uri: params.redirectUri,
    client_id: params.clientId,
    code_verifier: params.codeVerifier,
  });

  let res: Response;
  try {
    res = await fetchFn(`${apiUrl}/oauth/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: form.toString(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error during token exchange';
    throw new CliError(msg, {
      code: 'OAUTH_TOKEN_EXCHANGE_FAILED',
      exitCode: EXIT_CODES.AUTH,
    });
  }

  if (!res.ok) {
    throw await parseOAuthError(res, 'OAUTH_TOKEN_EXCHANGE_FAILED');
  }

  const body = (await res.json().catch(() => null)) as unknown;
  if (!isRecord(body) || typeof body.access_token !== 'string' || !body.access_token) {
    throw new CliError('Invalid token response from /oauth/token', {
      status: res.status,
      code: 'OAUTH_TOKEN_EXCHANGE_FAILED',
      exitCode: EXIT_CODES.AUTH,
    });
  }

  const expiresIn =
    typeof body.expires_in === 'number' && Number.isFinite(body.expires_in)
      ? body.expires_in
      : undefined;
  const expiresAt =
    expiresIn !== undefined ? new Date(Date.now() + expiresIn * 1000).toISOString() : undefined;
  const refreshToken =
    typeof body.refresh_token === 'string' && body.refresh_token.length > 0
      ? body.refresh_token
      : undefined;
  const tokenType =
    typeof body.token_type === 'string' && body.token_type.length > 0
      ? body.token_type
      : undefined;
  const scopes =
    typeof body.scope === 'string'
      ? body.scope.trim().split(/\s+/).filter(Boolean)
      : [];

  return {
    accessToken: body.access_token,
    ...(refreshToken !== undefined ? { refreshToken } : {}),
    ...(expiresAt !== undefined ? { expiresAt } : {}),
    ...(expiresIn !== undefined ? { expiresIn } : {}),
    ...(tokenType !== undefined ? { tokenType } : {}),
    clientId: params.clientId,
    scopes,
  };
}

export async function generatePkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = randomBase64Url(32);
  const data = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const challenge = bytesToBase64Url(new Uint8Array(digest));
  return { verifier, challenge };
}

export async function loginWithBrowserOAuth(
  opts: LoginWithBrowserOAuthOptions
): Promise<OAuthTokenResult> {
  const apiUrl = normalizeApiUrl(opts.apiUrl);
  const fetchFn = opts.fetchFn ?? globalThis.fetch.bind(globalThis);
  const opener = opts.openBrowser ?? ((url: string) => openBrowserUrl(url));
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const scopes = opts.scopes ?? DEFAULT_OAUTH_SCOPES;
  const clientName = opts.clientName ?? DEFAULT_CLIENT_NAME;

  const pkce = await generatePkcePair();
  const state = randomBase64Url(24);

  let settled = false;
  let resolveCallback!: (code: string) => void;
  let rejectCallback!: (err: Error) => void;

  const callbackPromise = new Promise<string>((resolve, reject) => {
    resolveCallback = resolve;
    rejectCallback = reject;
  });
  // Prevent unhandled rejection warnings if callback settles while opener is running.
  callbackPromise.catch(() => {});

  const finishResolve = (code: string) => {
    if (settled) return;
    settled = true;
    resolveCallback(code);
  };

  const finishReject = (err: Error) => {
    if (settled) return;
    settled = true;
    rejectCallback(err);
  };

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      if (url.pathname !== '/callback') {
        return new Response('Not Found', { status: 404 });
      }

      if (settled) {
        return htmlResponse(400, 'Session Closed', 'This authorization session is already complete.');
      }

      const returnedState = url.searchParams.get('state');
      if (returnedState !== state) {
        finishReject(
          new CliError('OAuth state mismatch in callback', {
            code: 'OAUTH_STATE_MISMATCH',
            exitCode: EXIT_CODES.AUTH,
          })
        );
        return htmlResponse(
          400,
          'Authorization Failed',
          'State mismatch detected. You may close this window.'
        );
      }

      const oauthError = url.searchParams.get('error');
      if (oauthError) {
        const description =
          url.searchParams.get('error_description') || `OAuth authorization failed: ${oauthError}`;
        finishReject(
          new CliError(description, {
            code: oauthError,
            exitCode: EXIT_CODES.AUTH,
          })
        );
        return htmlResponse(
          400,
          'Authorization Denied',
          `${description} You may close this window.`
        );
      }

      const code = url.searchParams.get('code');
      if (!code) {
        finishReject(
          new CliError('Missing authorization code in OAuth callback', {
            code: 'OAUTH_MISSING_CODE',
            exitCode: EXIT_CODES.AUTH,
          })
        );
        return htmlResponse(
          400,
          'Authorization Failed',
          'Missing authorization code. You may close this window.'
        );
      }

      finishResolve(code);
      return htmlResponse(
        200,
        'Authentication Complete',
        'You can close this window and return to your terminal.'
      );
    },
  });

  const timer = setTimeout(() => {
    finishReject(
      new CliError('OAuth login timed out waiting for browser callback', {
        code: 'OAUTH_TIMEOUT',
        exitCode: EXIT_CODES.AUTH,
      })
    );
  }, timeoutMs);

  try {
    if (!server.port) {
      throw new CliError('Failed to bind local OAuth callback server', {
        code: 'OAUTH_SERVER_FAILED',
        exitCode: EXIT_CODES.ERROR,
      });
    }

    const redirectUri = `http://127.0.0.1:${server.port}/callback`;
    const clientId = await registerOAuthClient(apiUrl, redirectUri, clientName, scopes, fetchFn);

    const authorizeUrl = new URL(`${apiUrl}/oauth/authorize`);
    authorizeUrl.searchParams.set('response_type', 'code');
    authorizeUrl.searchParams.set('client_id', clientId);
    authorizeUrl.searchParams.set('redirect_uri', redirectUri);
    authorizeUrl.searchParams.set('code_challenge', pkce.challenge);
    authorizeUrl.searchParams.set('code_challenge_method', 'S256');
    authorizeUrl.searchParams.set('state', state);
    authorizeUrl.searchParams.set('scope', scopes);

    const [, code] = await Promise.all([
      opener(authorizeUrl.toString()),
      callbackPromise,
    ]);

    return await exchangeAuthorizationCode(
      apiUrl,
      {
        code,
        redirectUri,
        clientId,
        codeVerifier: pkce.verifier,
      },
      fetchFn
    );
  } finally {
    clearTimeout(timer);
    server.stop(true);
  }
}

export async function revokeOAuthToken(
  apiUrl: string,
  token: string,
  opts?: RevokeOAuthTokenOptions
): Promise<void> {
  const normalizedUrl = normalizeApiUrl(apiUrl);
  const fetchFn = opts?.fetchFn ?? globalThis.fetch.bind(globalThis);
  const params = new URLSearchParams({ token });
  if (opts?.clientId) {
    params.set('client_id', opts.clientId);
  }

  let res: Response;
  try {
    res = await fetchFn(`${normalizedUrl}/oauth/revoke`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: params.toString(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error during OAuth token revocation';
    throw new CliError(msg, {
      code: 'OAUTH_REVOKE_FAILED',
      exitCode: EXIT_CODES.ERROR,
    });
  }

  if (!res.ok) {
    throw await parseOAuthError(res, 'OAUTH_REVOKE_FAILED');
  }
}
