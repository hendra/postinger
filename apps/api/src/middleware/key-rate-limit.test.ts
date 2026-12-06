import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { Hono } from 'hono';
import * as dbModule from '@postinger/db';
import type { AppEnv } from '../types';
import { TEST_ENV, USER_ID, createBuilder } from '../test/helpers';
import { agentTokenAuthMiddleware, requireAgentScope } from './agent-token-auth';
import { keyRateLimitMiddleware } from './key-rate-limit';

const RAW_TOKEN = 'pst_abcdefghijklmnopqrstuvwxyzABCDEFGH123456';
const TOKEN_ID = 'tok-rate-1';
const WS_ID = 'ws-rate-1';

const mockFrom = mock();
const mockRpc = mock();

function setupAuthMocks(scopes: string[] = ['read']) {
  mockFrom.mockImplementation((table: string) => {
    if (table === 'workspace_agent_tokens') {
      const b: any = createBuilder({ data: null, error: null });
      b.maybeSingle = mock().mockResolvedValue({
        data: {
          id: TOKEN_ID,
          workspace_id: WS_ID,
          created_by: USER_ID,
          scopes,
          expires_at: null,
          revoked_at: null,
        },
        error: null,
      });
      b.update = mock(() => b);
      b.eq = mock(() => b);
      b.then = (resolve: any) => Promise.resolve({ data: null, error: null }).then(resolve);
      return b;
    }
    if (table === 'workspace_members') return createBuilder({ data: { role: 'owner' }, error: null });
    if (table === 'profiles') return createBuilder({ data: { email: 'u@test.id', role: 'user' }, error: null });
    if (table === 'workspaces') return createBuilder({ data: { id: WS_ID, name: 'Personal' }, error: null });
    return createBuilder({ data: null, error: null });
  });
}

function buildTestApp() {
  const testApp = new Hono<AppEnv>();

  testApp.use('/v1/api/*', agentTokenAuthMiddleware, keyRateLimitMiddleware());
  testApp.get('/v1/api/test', requireAgentScope('read'), (c) => c.json({ ok: true }));
  testApp.get('/v1/api/publish-only', requireAgentScope('publish'), (c) => c.json({ ok: true }));

  testApp.use('/v1/mcp', agentTokenAuthMiddleware, keyRateLimitMiddleware());
  testApp.post('/v1/mcp', requireAgentScope('read'), (c) => c.json({ ok: true }));
  testApp.post('/v1/mcp/publish-only', agentTokenAuthMiddleware, requireAgentScope('publish'), (c) =>
    c.json({ ok: true })
  );

  return testApp;
}

describe('keyRateLimitMiddleware & agentTokenAuthMiddleware error adaptation', () => {
  beforeEach(() => {
    mockFrom.mockReset();
    mockRpc.mockReset();
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation(
      (() => ({ from: mockFrom, rpc: mockRpc })) as any
    );
    spyOn(dbModule, 'createSupabaseUser').mockImplementation((() => ({ from: mockFrom })) as any);
  });

  afterEach(() => {
    mock.restore();
  });

  it('allows request when rate limit is not exceeded and sets X-RateLimit-* headers', async () => {
    setupAuthMocks(['read']);
    const resetIso = new Date(Date.now() + 45_000).toISOString();
    mockRpc.mockResolvedValue({
      data: [{ allowed: true, current_count: 1, remaining: 119, reset_at: resetIso }],
      error: null,
    });

    const app = buildTestApp();
    const res = await app.request(
      'http://localhost/v1/api/test',
      { headers: { Authorization: `Bearer ${RAW_TOKEN}` } },
      TEST_ENV
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('X-RateLimit-Limit')).toBe('120');
    expect(res.headers.get('X-RateLimit-Remaining')).toBe('119');
    expect(res.headers.get('X-RateLimit-Reset')).toBe(
      String(Math.ceil(new Date(resetIso).getTime() / 1000))
    );
    expect(mockRpc).toHaveBeenCalledWith('increment_api_rate_limit', {
      p_rate_key: `token:${TOKEN_ID}`,
      p_limit: 120,
      p_window_seconds: 60,
    });
  });

  it('returns 429 application/problem+json with Retry-After >= 1 and X-RateLimit-* headers on /v1/api/*', async () => {
    setupAuthMocks(['read']);
    const resetIso = new Date(Date.now() + 30_000).toISOString();
    mockRpc.mockResolvedValue({
      data: [{ allowed: false, current_count: 121, remaining: 0, reset_at: resetIso }],
      error: null,
    });

    const app = buildTestApp();
    const res = await app.request(
      'http://localhost/v1/api/test',
      { headers: { Authorization: `Bearer ${RAW_TOKEN}` } },
      TEST_ENV
    );

    expect(res.status).toBe(429);
    expect(res.headers.get('Content-Type')).toContain('application/problem+json');
    expect(res.headers.get('X-RateLimit-Limit')).toBe('120');
    expect(res.headers.get('X-RateLimit-Remaining')).toBe('0');
    expect(res.headers.get('X-RateLimit-Reset')).toBe(
      String(Math.ceil(new Date(resetIso).getTime() / 1000))
    );
    const retryAfter = Number(res.headers.get('Retry-After'));
    expect(retryAfter).toBeGreaterThanOrEqual(1);

    const body = (await res.json()) as any;
    expect(body.status).toBe(429);
    expect(body.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(body.instance).toBe('/v1/api/test');
  });

  it('returns 429 { error } JSON on /v1/mcp and uses identical p_rate_key', async () => {
    setupAuthMocks(['read']);
    const resetIso = new Date(Date.now() + 20_000).toISOString();
    mockRpc.mockResolvedValue({
      data: [{ allowed: false, current_count: 121, remaining: 0, reset_at: resetIso }],
      error: null,
    });

    const app = buildTestApp();
    const res = await app.request(
      'http://localhost/v1/mcp',
      { method: 'POST', headers: { Authorization: `Bearer ${RAW_TOKEN}` } },
      TEST_ENV
    );

    expect(res.status).toBe(429);
    expect(res.headers.get('Content-Type')).toContain('application/json');
    expect(res.headers.get('Content-Type')).not.toContain('application/problem+json');
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
    expect(res.headers.get('X-RateLimit-Limit')).toBe('120');
    expect(res.headers.get('X-RateLimit-Remaining')).toBe('0');

    const body = (await res.json()) as any;
    expect(typeof body.error).toBe('string');

    expect(mockRpc).toHaveBeenCalledWith('increment_api_rate_limit', {
      p_rate_key: `token:${TOKEN_ID}`,
      p_limit: 120,
      p_window_seconds: 60,
    });
  });

  it('returns 401/403 application/problem+json on /v1/api/* and keeps { error } JSON on /v1/mcp', async () => {
    const app = buildTestApp();

    // 401 on /v1/api/*
    const api401 = await app.request('http://localhost/v1/api/test', {}, TEST_ENV);
    expect(api401.status).toBe(401);
    expect(api401.headers.get('Content-Type')).toContain('application/problem+json');
    const api401Body = (await api401.json()) as any;
    expect(api401Body.code).toBe('UNAUTHORIZED');
    expect(api401Body.status).toBe(401);
    expect(api401Body.instance).toBe('/v1/api/test');

    // 401 on /v1/mcp
    const mcp401 = await app.request('http://localhost/v1/mcp', { method: 'POST' }, TEST_ENV);
    expect(mcp401.status).toBe(401);
    expect(mcp401.headers.get('Content-Type')).toContain('application/json');
    expect(mcp401.headers.get('Content-Type')).not.toContain('application/problem+json');
    const mcp401Body = (await mcp401.json()) as any;
    expect(typeof mcp401Body.error).toBe('string');

    // 403 on /v1/api/*
    setupAuthMocks(['read']);
    mockRpc.mockResolvedValue({
      data: [{ allowed: true, current_count: 1, remaining: 119, reset_at: new Date(Date.now() + 60_000).toISOString() }],
      error: null,
    });
    const api403 = await app.request(
      'http://localhost/v1/api/publish-only',
      { headers: { Authorization: `Bearer ${RAW_TOKEN}` } },
      TEST_ENV
    );
    expect(api403.status).toBe(403);
    expect(api403.headers.get('Content-Type')).toContain('application/problem+json');
    const api403Body = (await api403.json()) as any;
    expect(api403Body.code).toBe('FORBIDDEN');
    expect(api403Body.status).toBe(403);

    // 403 on /v1/mcp/publish-only
    const mcp403 = await app.request(
      'http://localhost/v1/mcp/publish-only',
      { method: 'POST', headers: { Authorization: `Bearer ${RAW_TOKEN}` } },
      TEST_ENV
    );
    expect(mcp403.status).toBe(403);
    expect(mcp403.headers.get('Content-Type')).toContain('application/json');
    expect(mcp403.headers.get('Content-Type')).not.toContain('application/problem+json');
    const mcp403Body = (await mcp403.json()) as any;
    expect(typeof mcp403Body.error).toBe('string');
  });

  it('passes gracefully when supabaseAdmin.rpc is missing', async () => {
    mock.restore();
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation((() => ({ from: mockFrom })) as any);
    spyOn(dbModule, 'createSupabaseUser').mockImplementation((() => ({ from: mockFrom })) as any);
    setupAuthMocks(['read']);

    const app = buildTestApp();
    const res = await app.request(
      'http://localhost/v1/api/test',
      { headers: { Authorization: `Bearer ${RAW_TOKEN}` } },
      TEST_ENV
    );

    expect(res.status).toBe(200);
  });
});
