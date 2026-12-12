import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CliError, JadwalokaClient, type FetchFn, type RefreshedTokens } from './client';
import { loadCredentials, saveCredentials } from './config';
import { EXIT_CODES, type ResolvedAuth } from './types';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'jadwaloka-cli-client-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

interface RecordedCall {
  url: string;
  method: string;
  headers: Headers;
  body: string | null;
}

function createMockFetch(
  handler: (call: RecordedCall, index: number) => Response | Promise<Response>
): { fetchFn: FetchFn; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchFn: FetchFn = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === 'string' ? init.body : null;
    const call: RecordedCall = { url, method, headers, body };
    calls.push(call);
    return handler(call, calls.length - 1);
  };
  return { fetchFn, calls };
}

function jsonResponse(body: unknown, status = 200, contentType = 'application/json', extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': contentType,
      ...extraHeaders,
    },
  });
}

function problemJsonResponse(
  body: {
    status: number;
    code: string;
    title: string;
    detail: string;
    errors?: Array<{ field?: string; message: string; code?: string }>;
  },
  extraHeaders?: Record<string, string>
): Response {
  return jsonResponse(
    {
      type: `https://api.jadwaloka.id/problems/${body.code.toLowerCase()}`,
      ...body,
    },
    body.status,
    'application/problem+json',
    extraHeaders
  );
}

const staticAuth: ResolvedAuth = {
  profileName: 'default',
  source: 'profile',
  apiUrl: 'https://api.jadwaloka.id',
  authType: 'static',
  token: 'pst_live_testtoken1234',
};

function makeOAuthAuth(overrides: Partial<ResolvedAuth> = {}): ResolvedAuth {
  return {
    profileName: 'work',
    source: 'profile',
    apiUrl: 'https://api.jadwaloka.id',
    authType: 'oauth',
    token: 'pst_oa_access_old_1234',
    refreshToken: 'pst_or_refresh_old_1234',
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    clientId: 'pst_oc_client_1234',
    ...overrides,
  };
}

describe('JadwalokaClient headers and idempotency', () => {
  it('injects Authorization Bearer and omits Idempotency-Key on GET requests', async () => {
    const { fetchFn, calls } = createMockFetch(() =>
      jsonResponse({
        workspace: { id: 'ws-1', name: 'Acme', role: 'owner' },
        user: { id: 'u-1', email: 'alice@example.com' },
        auth: { type: 'static', tokenId: 'tok-1', label: 'CI', scopes: ['read'] },
      })
    );

    const client = new JadwalokaClient({ auth: staticAuth, fetchFn });
    const res = await client.whoami();

    expect(res.workspace.name).toBe('Acme');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://api.jadwaloka.id/v1/api/whoami');
    expect(calls[0]?.method).toBe('GET');
    expect(calls[0]?.headers.get('Authorization')).toBe('Bearer pst_live_testtoken1234');
    expect(calls[0]?.headers.get('Idempotency-Key')).toBeNull();
  });

  it('injects Authorization Bearer and auto-generates Idempotency-Key on POST requests', async () => {
    const { fetchFn, calls } = createMockFetch(() =>
      jsonResponse({ post: { id: 'post-1' }, targets: [], dispatch: 'scheduled' }, 201)
    );

    const client = new JadwalokaClient({ auth: staticAuth, fetchFn });
    await client.createPost({
      caption: 'Hello world',
      targetAccountIds: ['11111111-1111-4111-8111-111111111111'],
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.headers.get('Authorization')).toBe('Bearer pst_live_testtoken1234');
    const idempotencyKey = calls[0]?.headers.get('Idempotency-Key');
    expect(idempotencyKey).toBeTruthy();
    expect(idempotencyKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  });

  it('uses explicit idempotencyKey when provided on POST requests', async () => {
    const { fetchFn, calls } = createMockFetch(() =>
      jsonResponse({ synced: 2, permissionRequired: 0, unavailable: 0, failed: 0 })
    );

    const client = new JadwalokaClient({ auth: staticAuth, fetchFn });
    await client.syncAnalytics({ idempotencyKey: 'custom-key-42' });

    expect(calls[0]?.headers.get('Idempotency-Key')).toBe('custom-key-42');
  });
});

describe('RFC 9457 application/problem+json parsing', () => {
  it('maps 400 problem+json to CliError with exitCode 1 and preserves detail and errors', async () => {
    const { fetchFn } = createMockFetch(() =>
      problemJsonResponse({
        status: 400,
        code: 'VALIDATION_ERROR',
        title: 'Validation Error',
        detail: 'Caption is required',
        errors: [
          { field: 'caption', message: 'Caption is required', code: 'too_small' },
          { field: 'targetAccountIds', message: 'Select at least one account' },
        ],
      })
    );

    const client = new JadwalokaClient({ auth: staticAuth, fetchFn });

    let caught: unknown;
    try {
      await client.request('POST', '/posts', { body: {} });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(CliError);
    const cliErr = caught as CliError;
    expect(cliErr.status).toBe(400);
    expect(cliErr.code).toBe('VALIDATION_ERROR');
    expect(cliErr.exitCode).toBe(EXIT_CODES.ERROR);
    expect(cliErr.message).toBe('Caption is required');
    expect(cliErr.errors).toEqual([
      { field: 'caption', message: 'Caption is required' },
      { field: 'targetAccountIds', message: 'Select at least one account' },
    ]);
  });

  it('maps 401 and 403 problem+json to CliError with exitCode 3', async () => {
    const { fetchFn: fetch401 } = createMockFetch(() =>
      problemJsonResponse({
        status: 401,
        code: 'UNAUTHORIZED',
        title: 'Unauthorized',
        detail: 'Invalid token',
      })
    );
    const client401 = new JadwalokaClient({ auth: staticAuth, fetchFn: fetch401 });

    let err401: unknown;
    try {
      await client401.whoami();
    } catch (err) {
      err401 = err;
    }
    expect(err401).toBeInstanceOf(CliError);
    expect((err401 as CliError).status).toBe(401);
    expect((err401 as CliError).code).toBe('UNAUTHORIZED');
    expect((err401 as CliError).exitCode).toBe(EXIT_CODES.AUTH);
    expect((err401 as CliError).message).toBe('Invalid token');

    const { fetchFn: fetch403 } = createMockFetch(() =>
      problemJsonResponse({
        status: 403,
        code: 'FORBIDDEN',
        title: 'Forbidden',
        detail: 'Missing required scope: publish',
      })
    );
    const client403 = new JadwalokaClient({ auth: staticAuth, fetchFn: fetch403 });

    let err403: unknown;
    try {
      await client403.publishPost('11111111-1111-4111-8111-111111111111');
    } catch (err) {
      err403 = err;
    }
    expect(err403).toBeInstanceOf(CliError);
    expect((err403 as CliError).status).toBe(403);
    expect((err403 as CliError).code).toBe('FORBIDDEN');
    expect((err403 as CliError).exitCode).toBe(EXIT_CODES.AUTH);
    expect((err403 as CliError).message).toBe('Missing required scope: publish');
  });

  it('handles 429 rate-limit response with Retry-After and exitCode 1', async () => {
    const { fetchFn } = createMockFetch(() =>
      problemJsonResponse(
        {
          status: 429,
          code: 'RATE_LIMIT_EXCEEDED',
          title: 'Rate Limit Exceeded',
          detail: 'Rate limit exceeded. Try again later.',
        },
        { 'Retry-After': '42' }
      )
    );

    const client = new JadwalokaClient({ auth: staticAuth, fetchFn });
    let caught: unknown;
    try {
      await client.listPosts();
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(CliError);
    const cliErr = caught as CliError;
    expect(cliErr.status).toBe(429);
    expect(cliErr.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(cliErr.exitCode).toBe(EXIT_CODES.ERROR);
    expect(cliErr.retryAfter).toBe(42);
  });

  it('handles non-JSON 502 error response and 204 empty success response', async () => {
    const { fetchFn: fetch502 } = createMockFetch(
      () => new Response('Bad Gateway', { status: 502, statusText: 'Bad Gateway' })
    );
    const client502 = new JadwalokaClient({ auth: staticAuth, fetchFn: fetch502 });
    await expect(client502.whoami()).rejects.toMatchObject({
      status: 502,
      code: 'INTERNAL_ERROR',
      exitCode: EXIT_CODES.ERROR,
      message: 'Bad Gateway',
    });

    const { fetchFn: fetch204 } = createMockFetch(() => new Response(null, { status: 204 }));
    const client204 = new JadwalokaClient({ auth: staticAuth, fetchFn: fetch204 });
    const result = await client204.request<undefined>('DELETE', '/posts/post-1');
    expect(result).toBeUndefined();
  });
});

describe('OAuth token refresh and retry behavior', () => {
  it('refreshes expired OAuth token via POST /oauth/token before sending request and persists rotated tokens', async () => {
    const refreshedRecords: Array<{ tokens: RefreshedTokens; auth: ResolvedAuth }> = [];
    const expiredAuth = makeOAuthAuth({
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
    });

    const { fetchFn, calls } = createMockFetch((call) => {
      if (call.url.endsWith('/oauth/token')) {
        return jsonResponse({
          access_token: 'pst_oa_access_new_5678',
          token_type: 'Bearer',
          expires_in: 3600,
          refresh_token: 'pst_or_refresh_new_5678',
          scope: 'read draft schedule publish',
        });
      }
      return jsonResponse({ data: [], pagination: { limit: 20, nextCursor: null, hasMore: false } });
    });

    const nowMs = 1_800_000_000_000;
    const client = new JadwalokaClient({
      auth: expiredAuth,
      fetchFn,
      now: () => nowMs,
      onTokenRefresh: (tokens, auth) => {
        refreshedRecords.push({ tokens, auth });
      },
    });

    await client.listAccounts();

    expect(calls).toHaveLength(2);
    expect(calls[0]?.url).toBe('https://api.jadwaloka.id/oauth/token');
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.headers.get('Content-Type')).toBe('application/x-www-form-urlencoded');
    const tokenParams = new URLSearchParams(calls[0]?.body ?? '');
    expect(tokenParams.get('grant_type')).toBe('refresh_token');
    expect(tokenParams.get('refresh_token')).toBe('pst_or_refresh_old_1234');
    expect(tokenParams.get('client_id')).toBe('pst_oc_client_1234');

    expect(calls[1]?.url).toBe('https://api.jadwaloka.id/v1/api/accounts');
    expect(calls[1]?.headers.get('Authorization')).toBe('Bearer pst_oa_access_new_5678');

    expect(refreshedRecords).toHaveLength(1);
    expect(refreshedRecords[0]?.tokens).toEqual({
      accessToken: 'pst_oa_access_new_5678',
      refreshToken: 'pst_or_refresh_new_5678',
      expiresAt: new Date(nowMs + 3_600_000).toISOString(),
    });
    expect(refreshedRecords[0]?.auth.token).toBe('pst_oa_access_new_5678');
  });

  it('refreshes on 401 for OAuth profile, persists rotated tokens, and retries original request once', async () => {
    const refreshed: RefreshedTokens[] = [];
    const oauthAuth = makeOAuthAuth();

    const { fetchFn, calls } = createMockFetch((call) => {
      if (call.url.endsWith('/oauth/token')) {
        return jsonResponse({
          access_token: 'pst_oa_rotated_9999',
          token_type: 'Bearer',
          expires_in: 3600,
          refresh_token: 'pst_or_rotated_9999',
        });
      }
      if (call.headers.get('Authorization') === 'Bearer pst_oa_access_old_1234') {
        return problemJsonResponse({
          status: 401,
          code: 'UNAUTHORIZED',
          title: 'Unauthorized',
          detail: 'Token expired',
        });
      }
      return jsonResponse({
        post: { id: 'post-1', caption: 'Retried' },
        targets: [],
        dispatch: 'scheduled',
      }, 201);
    });

    const client = new JadwalokaClient({
      auth: oauthAuth,
      fetchFn,
      onTokenRefresh: (tokens) => {
        refreshed.push(tokens);
      },
    });

    const result = await client.createPost(
      {
        caption: 'Retried',
        targetAccountIds: ['11111111-1111-4111-8111-111111111111'],
      },
      { idempotencyKey: 'idem-retry-1' }
    );

    expect(result.post.id).toBe('post-1');
    expect(calls).toHaveLength(3);
    expect(calls[0]?.url).toBe('https://api.jadwaloka.id/v1/api/posts');
    expect(calls[0]?.headers.get('Idempotency-Key')).toBe('idem-retry-1');
    expect(calls[1]?.url).toBe('https://api.jadwaloka.id/oauth/token');
    expect(calls[2]?.url).toBe('https://api.jadwaloka.id/v1/api/posts');
    expect(calls[2]?.headers.get('Authorization')).toBe('Bearer pst_oa_rotated_9999');
    expect(calls[2]?.headers.get('Idempotency-Key')).toBe('idem-retry-1');
    expect(refreshed).toHaveLength(1);
  });

  it('retries only once when retried request still returns 401', async () => {
    const oauthAuth = makeOAuthAuth();
    let refreshCount = 0;

    const { fetchFn, calls } = createMockFetch((call) => {
      if (call.url.endsWith('/oauth/token')) {
        refreshCount++;
        return jsonResponse({
          access_token: 'pst_oa_rotated_once',
          token_type: 'Bearer',
          expires_in: 3600,
          refresh_token: 'pst_or_rotated_once',
        });
      }
      return problemJsonResponse({
        status: 401,
        code: 'UNAUTHORIZED',
        title: 'Unauthorized',
        detail: 'Revoked grant',
      });
    });

    const client = new JadwalokaClient({
      auth: oauthAuth,
      fetchFn,
      onTokenRefresh: () => {},
    });

    await expect(client.whoami()).rejects.toMatchObject({
      status: 401,
      exitCode: EXIT_CODES.AUTH,
    });
    expect(refreshCount).toBe(1);
    expect(calls).toHaveLength(3);
  });

  it('throws CliError with exitCode 3 when refresh returns 400 or 401', async () => {
    for (const refreshStatus of [400, 401] as const) {
      const oauthAuth = makeOAuthAuth({
        expiresAt: new Date(Date.now() - 10_000).toISOString(),
      });

      const { fetchFn, calls } = createMockFetch(() =>
        jsonResponse(
          {
            error: 'invalid_grant',
            error_description: 'Refresh token is expired or revoked.',
          },
          refreshStatus
        )
      );

      const client = new JadwalokaClient({
        auth: oauthAuth,
        fetchFn,
        onTokenRefresh: () => {},
      });

      let caught: unknown;
      try {
        await client.whoami();
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(CliError);
      const cliErr = caught as CliError;
      expect(cliErr.status).toBe(refreshStatus);
      expect(cliErr.exitCode).toBe(EXIT_CODES.AUTH);
      expect(cliErr.message).toBe('Refresh token is expired or revoked.');
      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toBe('https://api.jadwaloka.id/oauth/token');
    }
  });

  it('persists rotated tokens to credentials.json (0600) by default when onTokenRefresh is not provided', async () => {
    const dir = await makeTempDir();
    const credsPath = path.join(dir, 'jadwaloka', 'credentials.json');

    await saveCredentials(
      {
        default_profile: 'work',
        profiles: {
          work: {
            apiUrl: 'https://api.jadwaloka.id',
            authType: 'oauth',
            accessToken: 'pst_oa_access_old_1234',
            refreshToken: 'pst_or_refresh_old_1234',
            expiresAt: new Date(Date.now() - 5_000).toISOString(),
            clientId: 'pst_oc_client_1234',
          },
        },
      },
      credsPath
    );

    const { fetchFn } = createMockFetch((call) => {
      if (call.url.endsWith('/oauth/token')) {
        return jsonResponse({
          access_token: 'pst_oa_persisted_new',
          token_type: 'Bearer',
          expires_in: 3600,
          refresh_token: 'pst_or_persisted_new',
        });
      }
      return jsonResponse({
        workspace: { id: 'ws-1', name: 'Acme', role: 'owner' },
        user: { id: 'u-1', email: 'alice@example.com' },
        auth: { type: 'oauth', tokenId: 'grant-1', label: 'Jadwaloka CLI', scopes: ['read'] },
      });
    });

    const nowMs = 1_800_000_000_000;
    const client = new JadwalokaClient({
      auth: makeOAuthAuth({
        expiresAt: new Date(Date.now() - 5_000).toISOString(),
      }),
      fetchFn,
      configPath: credsPath,
      now: () => nowMs,
    });

    await client.whoami();

    const updated = await loadCredentials(credsPath);
    expect(updated.profiles.work?.accessToken).toBe('pst_oa_persisted_new');
    expect(updated.profiles.work?.refreshToken).toBe('pst_or_persisted_new');
    expect(updated.profiles.work?.expiresAt).toBe(new Date(nowMs + 3_600_000).toISOString());

    if (process.platform !== 'win32') {
      const fileStat = await stat(credsPath);
      expect(fileStat.mode & 0o777).toBe(0o600);
    }
  });

  it('does NOT attempt refresh for authType === static on 401', async () => {
    const { fetchFn, calls } = createMockFetch(() =>
      problemJsonResponse({
        status: 401,
        code: 'UNAUTHORIZED',
        title: 'Unauthorized',
        detail: 'Invalid API key',
      })
    );

    const client = new JadwalokaClient({
      auth: {
        ...staticAuth,
        refreshToken: 'should-never-be-used',
        expiresAt: new Date(Date.now() - 60_000).toISOString(),
      },
      fetchFn,
    });

    let caught: unknown;
    try {
      await client.whoami();
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(CliError);
    expect((caught as CliError).exitCode).toBe(EXIT_CODES.AUTH);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://api.jadwaloka.id/v1/api/whoami');
  });

  it('deduplicates concurrent OAuth refreshes to a single POST /oauth/token call', async () => {
    let tokenCalls = 0;
    const expiredAuth = makeOAuthAuth({
      expiresAt: new Date(Date.now() - 5_000).toISOString(),
    });

    const { fetchFn } = createMockFetch(async (call) => {
      if (call.url.endsWith('/oauth/token')) {
        tokenCalls++;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return jsonResponse({
          access_token: 'pst_oa_shared_new',
          token_type: 'Bearer',
          expires_in: 3600,
          refresh_token: 'pst_or_shared_new',
        });
      }
      return jsonResponse({ ok: true });
    });

    const client = new JadwalokaClient({
      auth: expiredAuth,
      fetchFn,
      onTokenRefresh: () => {},
    });

    await Promise.all([client.whoami(), client.listAccounts()]);
    expect(tokenCalls).toBe(1);
  });

  it('throws CliError with exitCode 3 when expired OAuth profile has no refreshToken', async () => {
    const { fetchFn, calls } = createMockFetch(() => jsonResponse({ ok: true }));
    const client = new JadwalokaClient({
      auth: makeOAuthAuth({
        refreshToken: undefined,
        expiresAt: new Date(Date.now() - 5_000).toISOString(),
      }),
      fetchFn,
    });

    await expect(client.whoami()).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
      exitCode: EXIT_CODES.AUTH,
    });
    expect(calls).toHaveLength(0);
  });
});

describe('JadwalokaClient convenience methods', () => {
  it('dispatches expected endpoints, HTTP methods, query params, and bodies', async () => {
    const { fetchFn, calls } = createMockFetch(() => jsonResponse({ ok: true }));
    const client = new JadwalokaClient({ auth: staticAuth, fetchFn });

    await client.whoami();
    await client.listAccounts({ platform: 'instagram', status: 'connected', limit: 10, cursor: 'cur-1' });
    await client.listMedia({ status: 'pending', limit: 5, cursor: 'cur-2' });
    await client.getMedia('med-1');
    await client.presignUpload({ filename: 'clip.mp4', contentType: 'video/mp4', sizeBytes: 1024 });
    await client.deleteMedia('med-1');
    await client.listPosts({ status: 'scheduled', from: '2026-12-01T00:00:00Z', to: '2026-12-31T00:00:00Z', limit: 20, cursor: 'cur-3' });
    await client.getPost('post-1');
    await client.createPost({
      caption: 'Hello',
      targetAccountIds: ['11111111-1111-4111-8111-111111111111'],
    });
    const draftRes = await client.createPost({
      caption: 'Draft without targets',
      status: 'draft',
    });
    expect(draftRes).toBeDefined();
    await client.updatePost('post-1', { caption: 'Updated' });
    await client.submitPost('post-1');
    await client.submitPost('post-1', { scheduledAt: '2026-12-20T12:00:00Z' });
    await client.withdrawPost('post-1');
    await client.approvePost('post-1');
    await client.approvePost('post-1', { scheduledAt: '2026-12-21T12:00:00Z' });
    await client.approvePost('post-1', { publishNow: true });
    await client.rejectPost('post-1');
    await client.rejectPost('post-1', { reason: 'Needs tighter hook' });
    await client.publishPost('post-1');
    await client.deletePost('post-1');
    await client.getAnalyticsOverview({ range: '30d', platform: 'tiktok', accountId: 'acc-1' });
    await client.listAnalyticsPosts({ range: '7d', platform: 'youtube', accountId: 'acc-2', limit: 15, cursor: 'cur-4' });
    await client.syncAnalytics();

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET https://api.jadwaloka.id/v1/api/whoami',
      'GET https://api.jadwaloka.id/v1/api/accounts?platform=instagram&status=connected&limit=10&cursor=cur-1',
      'GET https://api.jadwaloka.id/v1/api/media?status=pending&limit=5&cursor=cur-2',
      'GET https://api.jadwaloka.id/v1/api/media/med-1',
      'POST https://api.jadwaloka.id/v1/api/media/uploads',
      'DELETE https://api.jadwaloka.id/v1/api/media/med-1',
      'GET https://api.jadwaloka.id/v1/api/posts?status=scheduled&from=2026-12-01T00%3A00%3A00Z&to=2026-12-31T00%3A00%3A00Z&limit=20&cursor=cur-3',
      'GET https://api.jadwaloka.id/v1/api/posts/post-1',
      'POST https://api.jadwaloka.id/v1/api/posts',
      'POST https://api.jadwaloka.id/v1/api/posts',
      'PATCH https://api.jadwaloka.id/v1/api/posts/post-1',
      'POST https://api.jadwaloka.id/v1/api/posts/post-1/submit',
      'POST https://api.jadwaloka.id/v1/api/posts/post-1/submit',
      'POST https://api.jadwaloka.id/v1/api/posts/post-1/withdraw',
      'POST https://api.jadwaloka.id/v1/api/posts/post-1/approve',
      'POST https://api.jadwaloka.id/v1/api/posts/post-1/approve',
      'POST https://api.jadwaloka.id/v1/api/posts/post-1/approve',
      'POST https://api.jadwaloka.id/v1/api/posts/post-1/reject',
      'POST https://api.jadwaloka.id/v1/api/posts/post-1/reject',
      'POST https://api.jadwaloka.id/v1/api/posts/post-1/publish',
      'DELETE https://api.jadwaloka.id/v1/api/posts/post-1',
      'GET https://api.jadwaloka.id/v1/api/analytics/overview?range=30d&platform=tiktok&accountId=acc-1',
      'GET https://api.jadwaloka.id/v1/api/analytics/posts?range=7d&platform=youtube&accountId=acc-2&limit=15&cursor=cur-4',
      'POST https://api.jadwaloka.id/v1/api/analytics/sync',
    ]);

    expect(JSON.parse(calls[4]?.body ?? '{}')).toEqual({
      filename: 'clip.mp4',
      contentType: 'video/mp4',
      sizeBytes: 1024,
    });
    expect(JSON.parse(calls[9]?.body ?? '{}')).toEqual({
      caption: 'Draft without targets',
      status: 'draft',
    });
    expect(JSON.parse(calls[10]?.body ?? '{}')).toEqual({ caption: 'Updated' });
    expect(calls[11]?.body).toBeNull();
    expect(JSON.parse(calls[12]?.body ?? '{}')).toEqual({ scheduledAt: '2026-12-20T12:00:00Z' });
    expect(calls[13]?.body).toBeNull();
    expect(calls[14]?.body).toBeNull();
    expect(JSON.parse(calls[15]?.body ?? '{}')).toEqual({ scheduledAt: '2026-12-21T12:00:00Z' });
    expect(JSON.parse(calls[16]?.body ?? '{}')).toEqual({ publishNow: true });
    expect(calls[17]?.body).toBeNull();
    expect(JSON.parse(calls[18]?.body ?? '{}')).toEqual({ reason: 'Needs tighter hook' });
  });
});
